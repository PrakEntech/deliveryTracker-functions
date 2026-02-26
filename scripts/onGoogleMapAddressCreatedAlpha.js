const functions2 = require("firebase-functions/v1");
require("dotenv").config();
const admin = require("firebase-admin");
if (!admin.apps.length) {
  admin.initializeApp({
    databaseURL: "https://deliverytracker-alpha-blazeplan.firebaseio.com",
  });
}
const db = admin.database();
const axios = require("axios");
const yaml = require("js-yaml");

function atob(encoded) {
  return Buffer.from(encoded, "base64").toString("utf-8");
}

const MAUTIC_AUTH = {
  username: process.env.MAUTIC_USERNAME,
  password: process.env.MAUTIC_PASSWORD,
};

function parseMauticContactFromQr(qrUrl) {
  if (!qrUrl || typeof qrUrl !== "string") return null;
  const match = qrUrl.match(/https?:\/\/([\w.-]+)\/r\/\w+\?ct=([^&]+)/);

  if (!match) return null;

  const mauticServer = match[1];
  const encodedCt = match[2];

  try {
    const decoded = atob(decodeURIComponent(encodedCt));
    const contactMatch = decoded.match(/s:4:\"lead\";s:\d+:\"(\d+)\"/);
    const contactId = contactMatch ? contactMatch[1] : null;
    return { mauticServer, contactId, decoded };
  } catch (err) {
    console.error("Error decoding ct param:", err && err.message ? err.message : err);
    return null;
  }
}

async function updateMauticContact(mauticServer, contactId, address, yamlData) {
  if (!mauticServer || !contactId) {
    throw new Error("mauticServer and contactId are required");
  }

  const baseUrl = `https://${mauticServer}`;
  const auth = MAUTIC_AUTH;
  const contactUrl = `${baseUrl}/api/contacts/${contactId}`;

  try {
    await axios.get(contactUrl, { auth });
  } catch (err) {
    const detail = err.response?.data || err.message || String(err);
    throw new Error(`Failed to fetch contact ${contactId}: ${JSON.stringify(detail)}`);
  }

  const editUrl = `${baseUrl}/api/contacts/${contactId}/edit`;
  try {
    await axios.patch(
      editUrl,
      {
        address1: address,
      },
      { auth }
    );
  } catch (err) {
    const detail = err.response?.data || err.message || String(err);
    throw new Error(`Failed to update contact ${contactId}: ${JSON.stringify(detail)}`);
  }

  // Optional: attach YAML snapshot as a note
  if (yamlData) {
    const notesUrl = `${baseUrl}/api/notes/new`;
    try {
      await axios.post(
        notesUrl,
        {
          lead: contactId,
          type: "general",
          text: `Delivery Data:\n\n${yamlData}`,
        },
        { auth }
      );
    } catch (noteErr) {
      console.warn(
        `Warning: failed to add Mautic note for ${contactId}:`,
        noteErr.response?.data || noteErr.message || noteErr
      );
    }
  }

  return { updated: true };
}

async function waitForField(recordRef, fieldName, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 5000);
  const intervalMs = Number(options.intervalMs || 400);
  const start = Date.now();
  const deadline = start + timeoutMs;

  try {
    const snap = await recordRef.child(fieldName).once("value");
    const val = snap.val();
    if (val && typeof val === "string" && val.trim().length) return val;
  } catch (err) {
    console.warn("waitForField: initial read failed:", err && err.message ? err.message : err);
  }

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    try {
      const snap = await recordRef.child(fieldName).once("value");
      const val = snap.val();
      if (val && typeof val === "string" && val.trim().length) return val;
    } catch (err) {
      console.warn("waitForField: read during poll failed:", err && err.message ? err.message : err);
    }
  }
  return null;
}

// CHANGED: Trigger onWrite instead of onCreate to handle re-confirmations
exports.onGoogleMapAddressCreatedAlpha = functions2.database
  .instance("deliverytracker-alpha-blazeplan") // 👈 Points to Alpha DB
  .ref("/data/scans/{scanID}/{ID}/addedToMautic")
  .onWrite(async (change, context) => {
    const { scanID, ID: entryID } = context.params;

    // 1. If data was deleted, do nothing
    if (!change.after.exists()) return null;

    const addedToMauticValue = change.after.val();

    // 2. CRITICAL GUARD: Only run if addedToMautic is strictly false.
    // The frontend sets it to false when the user clicks "Confirm Address".
    // When this function finishes, it sets it to true. We must ignore 'true' to prevent loops.
    if (addedToMauticValue !== false) {
      return null;
    }

    const parentPath = `/data/scans/${scanID}/${entryID}`;
    const recordRef = db.ref(parentPath);

    console.log(
      `onGoogleMapAddressCreated triggered (Sync Requested): scanID=${scanID} entryID=${entryID}`
    );

    try {
      const snap = await recordRef.once("value");
      const record = snap.val();

      if (!record) {
        console.warn("Parent record missing; nothing to do.");
        // We set it to true (or keep it false?) 
        // If record is gone, we can't update it, but let's try to stop the loop if the node exists.
        // In this case, if parent is null, we can't do much.
        return null;
      }

      let editedAddress = record.editedAddress;
      if (!(editedAddress && typeof editedAddress === "string" && editedAddress.trim().length)) {
        // Wait briefly in case the editedAddress write is lagging slightly behind the flag write
        const waited = await waitForField(recordRef, "editedAddress", { timeoutMs: 2000, intervalMs: 400 });
        editedAddress = waited;
      }

      const googleMapAddress = record.googleMapAddress;
      
      // Prioritize Edited Address, then Google Map Address
      const chosenAddress =
        editedAddress && typeof editedAddress === "string" && editedAddress.trim().length
          ? editedAddress.trim()
          : googleMapAddress && typeof googleMapAddress === "string" && googleMapAddress.trim().length
          ? googleMapAddress.trim()
          : null;

      if (!chosenAddress) {
        console.warn("No valid address available to push.");
        // We set addedToMautic = true (or remove it?) to stop retries, 
        // OR we leave it false so user sees it failed? 
        // Logic: if we can't push, we shouldn't mark it as 'true' (synced).
        // But to stop the function from firing endlessly we usually don't need to do anything 
        // because we only fire on change.
        return null;
      }

      const qrUrl = record.qrcodeData;
      if (!qrUrl) {
        console.warn("qrcodeData missing; cannot resolve mautic contact.");
        return null;
      }

      const parsed = parseMauticContactFromQr(qrUrl);
      if (!parsed || !parsed.contactId) {
        console.warn("No Mautic contact ID found in qrcodeData.");
        return null;
      }

      const { mauticServer, contactId } = parsed;
      console.log(`Pushing address: "${chosenAddress}" to Contact ${contactId} on ${mauticServer}`);

      let yamlData = null;
      try {
        yamlData = yaml.dump(record);
      } catch (yamlErr) {
        yamlData = `Could not serialize record: ${yamlErr.message}`;
      }

      try {
        const res = await updateMauticContact(mauticServer, contactId, chosenAddress, yamlData);

        // 3. SUCCESS or SKIPPED: Mark addedToMautic = true
        if (res.updated) {
          console.log(`Success: Mautic contact ${contactId} updated.`);
        } else {
          console.log(`Skipped: Mautic contact ${contactId} not updated. Reason: ${res.reason}`);
        }

        await recordRef.update({
          addedToMautic: true,
          updateTimestamp: admin.database.ServerValue.TIMESTAMP,
        });

      } catch (mauticErr) {
        console.error("Error updating Mautic:", mauticErr.message || mauticErr);
        // Leave addedToMautic as false so the user can try again (or logic elsewhere handles it)
        // Optionally write an error field to the DB
      }

      return null;

    } catch (err) {
      console.error("Unexpected error in function:", err.message || err);
      return null;
    }
  });