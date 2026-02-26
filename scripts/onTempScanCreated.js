const functions = require("firebase-functions/v1");
require("dotenv").config();
const admin = require("firebase-admin");
const axios = require("axios");

admin.initializeApp();

const MapAPIKey = process.env.MAPS_KEY;
const GEOCODE_RETRIES = 3;
const GEOCODE_TIMEOUT = 7000;

function sleep(ms) {
    return new Promise((res) => setTimeout(res, ms));
}

/* ---------------- GEO HELPERS ---------------- */

async function fetchGeocodeWithRetries(lat, lng, attempts = GEOCODE_RETRIES) {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${MapAPIKey}`;
    let lastErr = null;

    for (let i = 0; i < attempts; i++) {
        try {
            return await axios.get(url, { timeout: GEOCODE_TIMEOUT });
        } catch (err) {
            lastErr = err;
            const status = err.response?.status;
            if (status && status >= 400 && status < 500 && status !== 429) break;
            await sleep(400 * Math.pow(2, i));
        }
    }
    throw lastErr;
}

function extractStreetAddressFromGeocode(data) {
    if (!data?.results) return null;

    for (const r of data.results) {
        let street = false;
        let route = false;
        for (const c of r.address_components || []) {
            if (c.types?.includes("street_number")) street = true;
            if (c.types?.includes("route")) route = true;
        }
        if (street && route && r.formatted_address) {
            return r.formatted_address;
        }
    }
    return data.results?.[0]?.formatted_address || null;
}

/* ---------------- TRACKING ID ---------------- */

function extractTrackingID(trackableUrl) {
    if (!trackableUrl) return null;
    const match = trackableUrl.match(/\/r\/([a-f0-9]+)/i);
    return match ? match[1] : null;
}

/* ---------------- MAIN FUNCTION ---------------- */

exports.onTempScanCreated = functions.database
    .ref("/data/temp/{userID}/{scanID}/tempData")
    .onCreate(async (snap, context) => {

        const { userID, scanID } = context.params;
        if (snap.val() !== false) return null;

        const db = admin.database();

        const userTempRef = db.ref(`/data/temp/${userID}`);
        const tempScanRef = userTempRef.child(scanID);
        const scansUserRef = db.ref(`/data/scans/${userID}`);
        const scanRef = scansUserRef.child(scanID);

        console.log(`Processing temp scan user=${userID} scan=${scanID}`);

        try {

            /* -------- CLEAN OLD TEMP -------- */

            const allTempSnap = await userTempRef.once("value");
            const deletes = {};
            allTempSnap.forEach(child => {
                if (child.key !== scanID) deletes[child.key] = null;
            });
            if (Object.keys(deletes).length) await userTempRef.update(deletes);

            const tempSnap = await tempScanRef.once("value");
            if (!tempSnap.exists()) return null;

            const payload = tempSnap.val();
            const { tempData, ...scanData } = payload;

            const trackableUrl = scanData.qrcodeData;
            const trackingID = extractTrackingID(trackableUrl);

            /* =====================================================
               STEP 1 — GLOBAL QR DUPLICATE CHECK
               ===================================================== */

            const allScansSnap = await db.ref("/data/scans").once("value");

            let redundant = false;

            allScansSnap.forEach(userSnap => {
                userSnap.forEach(scanSnap => {
                    if (scanSnap.child("qrcodeData").val() === trackableUrl) {
                        redundant = true;
                    }
                });
            });

            if (redundant) {
                await tempScanRef.update({
                    redundant: true,
                    redundantLoc: false,
                    tempData: null,
                    updateTimestamp: admin.database.ServerValue.TIMESTAMP,
                });
                return null;
            }

            /* =====================================================
               STEP 2 — RESOLVE LOCATION
               ===================================================== */

            const coords = payload.coordinates;
            if (!coords) throw new Error("Missing coordinates");

            const geoResp = await fetchGeocodeWithRetries(coords.x, coords.y);
            const address = extractStreetAddressFromGeocode(geoResp.data);
            if (!address) throw new Error("Address not resolved");

            /* =====================================================
               FINAL DECISION - WRITE IF QR IS UNIQUE
               Location validation moved to Phase 2 (USPS)
               ===================================================== */

            if (redundant === false) {

                await scanRef.set({
                    ...scanData,
                    googleMapAddress: address,
                    uspsValidationPending: true,
                    createTimestamp: admin.database.ServerValue.TIMESTAMP,
                });

                await tempScanRef.update({
                    redundant: false,
                    redundantLoc: false,
                    tempData: null,
                    updateTimestamp: admin.database.ServerValue.TIMESTAMP,
                });

                console.log("Scan promoted successfully - pending USPS validation");
                return null;
            }

            /* ---------- REJECT CASE (QR Redundant) ---------- */

            await tempScanRef.update({
                redundant: true,
                redundantLoc: false,
                tempData: null,
                updateTimestamp: admin.database.ServerValue.TIMESTAMP,
            });

            console.log("Scan rejected - QR code already exists");
            return null;

        } catch (err) {

            console.error("Fatal error:", err);

            try {
                await scanRef.remove();
                await tempScanRef.update({
                    redundant: true,
                    error: err.message || String(err),
                    tempData: null,
                    errorTimestamp: admin.database.ServerValue.TIMESTAMP,
                });
            } catch (_) { }

            return null;
        }
    });
