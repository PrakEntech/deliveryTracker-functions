const functions = require("firebase-functions");
const admin = require("firebase-admin");
const { Storage } = require("@google-cloud/storage");

admin.initializeApp();

const storage = new Storage();
const bucketName = "deliverytracker-blazeplan.firebasestorage.app";
const bucket = storage.bucket(bucketName);

exports.generateSignedUploadUrl = functions.database
  .ref("/data/scans/{scanID}/{ID}/requestToUpload")
  .onWrite(async (change, context) => {
    const newValue = change.after.val();

    if (newValue === null || newValue === undefined) return null;
    if (![1, 2, 3].includes(Number(newValue))) return null;

    const scanID = context.params.ID;
    const parentID = context.params.scanID;

    try {
      const fileRemoteName = `${parentID}/${scanID}`;
      const file = admin.storage().bucket().file(fileRemoteName);
      const expiresWrite = new Date(Date.now() + 5 * 60 * 1000);
      const [signedUploadUrl] = await file.getSignedUrl({
        version: "v4",
        action: "write",
        expires: expiresWrite,
        contentType: "image/jpeg",
      });

      const dbPath = `/data/scans/${parentID}/${scanID}`;
      await admin.database().ref(dbPath).update({
        signedUrlToUploadImage: signedUploadUrl,
      });

      console.log("Generated upload URL:", {
        storagePath: fileRemoteName,
        uploadExp: expiresWrite.toISOString(),
      });

      return null;

    } catch (err) {
      console.error("Error generating upload URL:", err);

      await admin
        .database()
        .ref(`/data/scans/${parentID}/${scanID}/signedUrlError`)
        .set(String(err));

      return null;
    }
  });
