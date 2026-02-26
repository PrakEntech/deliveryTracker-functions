const functions = require("firebase-functions");
const admin = require("firebase-admin");
const { v4: uuidv4 } = require("uuid");

// Initialize Admin SDK once
if (!admin.apps.length) {
    admin.initializeApp();
}

// Explicit bucket reference
const bucket = admin
    .storage()
    .bucket("deliverytracker-blazeplan.firebasestorage.app");

/* ───────────────────────── HELPERS ───────────────────────── */

async function generateReadUrl(bucketName, objectPath) {
    const file = bucket.file(objectPath);

    let metadata = {};
    try {
        const [meta] = await file.getMetadata();
        metadata = meta || {};
    } catch (_) { }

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

    const encodedPath = encodeURIComponent(objectPath);
    return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${token}`;
}

/* ───────────────────────── MAIN FUNCTION ───────────────────────── */

exports.archiveImageOnVerification = functions.database
    .ref("/data/scans/{userId}/{scanId}/status")
    .onWrite(async (change, context) => {
        const newStatus = change.after.val();
        const oldStatus = change.before.val();

        const { userId, scanId } = context.params;

        // Exit conditions
        if (
            !change.after.exists() ||
            newStatus !== "verified" ||
            oldStatus === "verified"
        ) {
            return null;
        }

        /**
         * Storage layout:
         * BEFORE: {userId}/{scanId}
         * AFTER : archive/{userId}/{scanId}
         */
        const sourcePath = `${userId}/${scanId}`;
        const archivePath = `archive/${userId}/${scanId}`;

        try {
            const file = bucket.file(sourcePath);
            const [exists] = await file.exists();

            if (!exists) {
                console.warn(
                    `File not found at ${sourcePath}. RTDB scanId must exactly match filename.`
                );
                return null;
            }

            // Move file (copy + delete internally)
            await file.move(archivePath);
            console.log(`Archive successful: ${sourcePath} → ${archivePath}`);

            // Generate NEW read URL for archived object
            const newReadUrl = await generateReadUrl(
                bucket.name,
                archivePath
            );

            // 🔑 Update SAME scan record (not /archive)
            await admin
                .database()
                .ref(`/data/scans/${userId}/${scanId}`)
                .update({
                    urlToReadImage: newReadUrl,
                });

            console.log(
                `RTDB updated with archived image URL for scan ${scanId}`
            );
        } catch (error) {
            console.error("Archive + URL update failed:", error);
        }

        return null;
    });
