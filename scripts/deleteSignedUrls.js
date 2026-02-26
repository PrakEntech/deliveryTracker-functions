const functions = require("firebase-functions");
const admin = require("firebase-admin");
const { Storage } = require("@google-cloud/storage");
const axios = require("axios");
const yaml = require("js-yaml");
const { v4: uuidv4 } = require("uuid");

if (!admin.apps.length) admin.initializeApp();

const storage = new Storage();

// ---- helpers ----
function extractMauticInfo(trackableUrl) {
  try {
    const url = new URL(trackableUrl);
    const domain = `${url.protocol}//${url.host}`;
    const params = url.searchParams;

    let contactId =
      params.get("contactId") ||
      params.get("lead");

    if (!contactId && params.get("ct")) {
      const decoded = Buffer.from(params.get("ct"), "base64").toString("utf8");
      const match = decoded.match(/s:4:"lead";s:\d+:"(\d+)"/);
      if (match) {
        contactId = match[1];
      }
    }

    if (!contactId) {
      throw new Error("Mautic contact ID not found");
    }

    return { domain, contactId };
  } catch (err) {
    throw new Error(`Invalid trackable URL: ${err.message}`);
  }
}

// ---- main function ----
exports.deleteSignedUrls = functions.storage.object().onFinalize(async (object) => {
  try {
    if (!object || !object.name) return null;

    const objectName = object.name;
    const bucketName = object.bucket;

    const parts = objectName.split("/").filter(Boolean);
    if (parts.length < 2) return null;

    if (parts[0] === "archive") return null;

    const userID = decodeURIComponent(parts[0]);
    const scanID = decodeURIComponent(parts[1]);
    const dbBasePath = `/data/scans/${userID}/${scanID}`;

    const bucket = storage.bucket(bucketName);
    const file = bucket.file(objectName);

    // ---- ensure download token ----
    let metadata = {};
    try {
      const [meta] = await file.getMetadata();
      metadata = meta || {};
    } catch (_) {}

    let token =
      metadata?.metadata?.firebaseStorageDownloadTokens ||
      metadata?.firebaseStorageDownloadTokens;

    if (!token) {
      token = uuidv4();
      await file.setMetadata({
        metadata: {
          ...(metadata.metadata || {}),
          firebaseStorageDownloadTokens: token,
        },
      });
    }

    const encodedPath = encodeURIComponent(objectName);
    const imageUrl = `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${token}`;

    // ---- update RTDB ----
    await admin.database().ref(dbBasePath).update({
      signedUrlToUploadImage: null,
      urlToReadImage: imageUrl,
    });

    // ---- fetch qrcodeData ----
    const snapshot = await admin
      .database()
      .ref(`${dbBasePath}/qrcodeData`)
      .once("value");

    const trackableUrl = snapshot.val();
    if (!trackableUrl) return null;

    const { domain, contactId } = extractMauticInfo(trackableUrl);

    const mauticUsername = process.env.MAUTIC_USERNAME;
    const mauticPassword = process.env.MAUTIC_PASSWORD;

    if (!mauticUsername || !mauticPassword) {
      throw new Error("Missing Mautic credentials");
    }

    // ---- PREPARE REQUEST CONFIGURATION ----
    const authConfig = {
      username: mauticUsername,
      password: mauticPassword,
    };

    const requestHeaders = {
      Accept: "application/json",
    };

    const endpoint = `${domain}/api/notes/new`;

    // ---- CREATE SEPARATE NOTES ----
    
    // Note 1: userID
    const noteUserID = yaml.dump({ userID }, { flowLevel: -1 });
    const paramsUserID = new URLSearchParams({
      text: noteUserID,
      type: "general",
      lead: contactId,
    }).toString();

    // Note 2: imageUrl
    const noteImageURL = yaml.dump({ imageUrl }, { flowLevel: -1 });
    const paramsImageURL = new URLSearchParams({
      text: noteImageURL,
      type: "general",
      lead: contactId,
    }).toString();

    // ---- SEND REQUESTS (IN PARALLEL) ----
    await Promise.all([
      axios.post(endpoint, paramsUserID, {
        auth: authConfig,
        headers: requestHeaders,
        transformRequest: [(data) => data],
      }),
      axios.post(endpoint, paramsImageURL, {
        auth: authConfig,
        headers: requestHeaders,
        transformRequest: [(data) => data],
      }),
    ]);

    return null;
  } catch (err) {
    console.error("deleteSignedUrls failed:", err);
    throw err;
  }
});