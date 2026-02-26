const functions = require("firebase-functions");
const admin = require("firebase-admin");
const { Storage } = require("@google-cloud/storage");

admin.initializeApp({
  databaseURL: "https://deliverytracker-alpha-blazeplan.firebaseio.com",
});

const db = admin.database();
const ALPHA_BUCKET_NAME = "deliverytracker-alpha-blazeplan";
const storage = new Storage(); 
const bucket = storage.bucket(ALPHA_BUCKET_NAME);

exports.generateSignedUploadUrlAlpha = functions.database
  .instance("deliverytracker-alpha-blazeplan")
  .ref("/data/scans/{userID}/{scanID}/requestToUpload")
  .onWrite(async (change, context) => {
    const newValue = change.after.val();

    if (newValue === null || newValue === undefined) return null;
    if (![1, 2, 3].includes(Number(newValue))) return null;

    const userID = context.params.userID;
    const scanID = context.params.scanID;

    try {
      const fileRemoteName = `${userID}/${scanID}.jpg`;
      const file = bucket.file(fileRemoteName);
      const expiresWrite = new Date(Date.now() + 5 * 60 * 1000);
      const [signedUploadUrl] = await file.getSignedUrl({
        version: "v4",
        action: "write",
        expires: expiresWrite,
        contentType: "image/jpeg",
        cname: null,
        virtualHostedStyle: false
      });
      console.log("Generated Signed URL:", signedUploadUrl);
      if (!signedUploadUrl.includes(ALPHA_BUCKET_NAME)) {
          console.warn(`WARNING: The generated URL does not contain the alpha bucket name: ${ALPHA_BUCKET_NAME}`);
      }

      const dbPath = `/data/scans/${userID}/${scanID}`;
      await db.ref(dbPath).update({
        signedUrlToUploadImage: signedUploadUrl,
      });

      return null;

    } catch (err) {
      console.error("Error generating Alpha upload URL:", err);
      await db
        .ref(`/data/scans/${userID}/${scanID}/signedUrlError`)
        .set(String(err));
      return null;
    }
  });