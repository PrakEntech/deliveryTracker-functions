const functions = require("firebase-functions/v1");
require("dotenv").config();
const admin = require("firebase-admin");
const USPS = require('usps-webtools');

const authCache = {};
const AUTHORIZATION_FAIL_MSG = 'Authorization failure; Bad uspsId';

/**
 * Validate given address with USPS API wrapper
 */
const getMatchAddressFromUsps = (uspsId, address) => {
    const usps = new USPS({
        server: 'https://secure.shippingapis.com/ShippingAPI.dll',
        userId: uspsId,
        ttl: 10000,
    });

    return new Promise((resolve, reject) => {
        usps.verify({
            street1: address.street1 || address.street,
            street2: address.street2 || '',
            city: address.city,
            state: address.state,
            zip: address.zip,
        }, function (error, closestMatch) {
            if (error) {
                console.log(new Date(), `[Error @ getMatchAddressFromUsps]`, { address }, error);
                reject(error);
            }
            resolve(closestMatch);
        });
    });
};

/**
 * Get normalized address from USPS with error handling
 */
const getNormalizedAddressFromUsps = async (uspsId, address) => {
    try {
        if (authCache[uspsId] != null && authCache[uspsId].isAuthFailed == true) {
            authCache[uspsId].error = authCache[uspsId].error || {
                message: AUTHORIZATION_FAIL_MSG,
                Description: AUTHORIZATION_FAIL_MSG,
                isAuthFailed: authCache[uspsId].isAuthFailed
            };
            return { error: authCache[uspsId].error };
        }
        const usps = await getMatchAddressFromUsps(uspsId, address);
        console.log('Normalized Address from USPS', { inputAddress: address, outputAddress: usps });
        return { usps };
    } catch (err) {
        const { message, name, Description, Number, Source, HelpFile, HelpContext } = err;
        const isAuthFailed = `${message}`.trim().toLowerCase().startsWith('authorization failure');

        const error = {
            message,
            Description: Description || message,
            name,
            Number,
            Source,
            HelpFile,
            HelpContext,
            isAuthFailed
        };
        console.log('[ERROR object]', error);
        authCache[uspsId] = authCache[uspsId] || { isAuthFailed };
        if (isAuthFailed) {
            authCache[uspsId].error = error;
            authCache[uspsId].isAuthFailed = isAuthFailed;
        }
        return { error };
    }
};

/**
 * Parse Google Maps formatted address string
 * Example: "72 Autumnwind Ct, San Ramon, CA 94583, USA"
 */
function parseAddressString(addressString) {
    if (!addressString) return null;

    const parts = addressString.split(',').map(p => p.trim());

    if (parts.length < 3) {
        console.warn('Address string has fewer than 3 parts:', addressString);
        return null;
    }

    const street1 = parts[0];
    const city = parts[1];

    const stateZip = parts[2].split(' ').filter(p => p);
    const state = stateZip[0];
    const zip = stateZip[1];

    return { street1, street2: '', city, state, zip };
}

/**
 * Format USPS response into concatenated string for comparison
 */
function formatUspsAddress(usps) {
    if (!usps) return null;

    const parts = [
        usps.street1, usps.street2, usps.city,
        usps.state, usps.zip, usps.zip4
    ].filter(p => p && p.trim());

    return parts.join(', ').toUpperCase();
}

/**
 * Check if USPS address is valid
 */
function isValidUspsAddress(usps) {
    return usps && usps.dpv_confirmation === 'Y';
}

/**
 * 🔹 Explicit DB initialization for Alpha
 */
if (!admin.apps.length) {
    admin.initializeApp({
        databaseURL: "https://deliverytracker-alpha-blazeplan.firebaseio.com",
    });
}

/**
 * Extract tracking ID from trackable URL
 */
function extractTrackingID(trackableUrl) {
    if (!trackableUrl) return null;
    const match = trackableUrl.match(/\/r\/([a-f0-9]+)/i);
    return match ? match[1] : null;
}

/**
 * Triggered when address is confirmed (addedToMautic is set to false)
 * Validates address using USPS API and checks for duplicates
 */
exports.onAddressConfirmedAlpha = functions.database
    .instance("deliverytracker-alpha-blazeplan")
    .ref("/data/scans/{userID}/{scanID}/addedToMautic")
    .onCreate(async (snap, context) => {

        const { userID, scanID } = context.params;
        const db = admin.database();

        console.log(`USPS validation triggered for user=${userID} scan=${scanID}`);

        try {
            const scanRef = db.ref(`/data/scans/${userID}/${scanID}`);
            const tempRef = db.ref(`/data/temp/${userID}/${scanID}`); // Reference to temp data

            const scanSnap = await scanRef.once("value");

            if (!scanSnap.exists()) {
                console.warn("Scan not found");
                return null;
            }

            // Helper to handle rejection
            const rejectScan = async (errorMsg, additionalFields = {}) => {
                console.warn(`Rejecting scan: ${errorMsg}`);

                // 1. Update temp with error AND redundant: true
                // Setting redundant: true prevents useScanner from thinking this is a successful scan promotion
                await tempRef.update({
                    ...additionalFields,
                    error: errorMsg,
                    uspsValidationError: errorMsg,
                    validationFailed: true,
                    redundant: true, // <--- CRITICAL FIX
                    updateTimestamp: admin.database.ServerValue.TIMESTAMP
                });

                // 2. Remove from scans
                await scanRef.remove();
                return null;
            };

            const scanData = scanSnap.val();

            /* =====================================================
               STEP 1 — GET ADDRESS TO VALIDATE
               ==================================================== */

            const addressToValidate = scanData.editedAddress || scanData.googleMapAddress;

            if (!addressToValidate) {
                // Check if this is a zombie run (Scan recreated accidentally by client race condition after rejection)
                // If temp already has a validation failure, we preserve that error instead of overwriting with "No address..."
                const tempSnap = await tempRef.once("value");
                if (tempSnap.exists() && tempSnap.val().validationFailed) {
                    console.warn("Detected zombie scan with no address and existing failure. Removing scan without overwriting error.");
                    await scanRef.remove();
                    return null;
                }

                return rejectScan("No address available for validation");
            }

            console.log("Validating address:", addressToValidate);

            const coords = scanData.coordinates;
            const lat = coords?.x;
            const lon = coords?.y;

            // Detect if coordinates are in India (bounding box matches confidence-utils.js)
            // India: lat 6.5–38, lon 68–98
            const isIndia = lat != null && lon != null && (lat >= 6.5 && lat <= 38 && lon >= 68 && lon <= 98);

            let uspsAddress;
            let uspsData = null;

            // Since USPS is US-only, if we know we are in India, we skip the USPS check.
            if (isIndia) {
                console.log("Coordinates are in India. Skipping USPS API check.");
                uspsAddress = addressToValidate.trim().toUpperCase();
            } else {
                /* =====================================================
                   STEP 2 — PARSE ADDRESS FOR USPS
                   ==================================================== */

                const parsedAddress = parseAddressString(addressToValidate);

                if (!parsedAddress) {
                    return rejectScan("Address format not recognized");
                }

                console.log("Parsed address:", parsedAddress);

                /* =====================================================
                   STEP 3 — CALL USPS API
                   ==================================================== */

                const uspsId = process.env.USPS_ID;

                if (!uspsId) {
                    return rejectScan("USPS service not configured");
                }

                const result = await getNormalizedAddressFromUsps(uspsId, parsedAddress);

                if (result.error) {
                    return rejectScan(result.error.Description || result.error.message);
                }

                uspsData = result.usps;
                console.log("USPS normalized address:", uspsData);

                /* =====================================================
                   STEP 4 — VALIDATE ADDRESS
                   ==================================================== */

                if (!isValidUspsAddress(uspsData)) {
                    return rejectScan("Address could not be verified by USPS", { uspsObject: uspsData });
                }

                /* =====================================================
                   STEP 5 — FORMAT AND STORE USPS ADDRESS
                   ==================================================== */

                uspsAddress = formatUspsAddress(uspsData);
                console.log("Formatted USPS address:", uspsAddress);
            }

            // Temporarily update scanRef so we don't lose progress if next step fails? 
            // Actually, we construct the update payload and do it at the end to be safe?
            // But we need to check duplicates.
            // Let's just proceed. use key for duplicate check.

            /* =====================================================
               STEP 6 — CHECK FOR DUPLICATES
               ==================================================== */

            const allScansSnap = await db.ref("/data/scans").once("value");

            let duplicateFound = false;
            let hasSameTracking = false;
            let duplicateInfo = null;

            const currentTrackingID = extractTrackingID(scanData.qrcodeData);

            allScansSnap.forEach(userSnap => {
                userSnap.forEach(scanSnap => {
                    // Skip current scan
                    if (scanSnap.key === scanID && userSnap.key === userID) {
                        return;
                    }

                    const existingUspsAddress = scanSnap.child("uspsAddress").val();

                    if (existingUspsAddress === uspsAddress) {
                        duplicateFound = true;
                        duplicateInfo = {
                            userID: userSnap.key,
                            scanID: scanSnap.key
                        };

                        const existingQR = scanSnap.child("qrcodeData").val();
                        const existingTrackingID = extractTrackingID(existingQR);

                        console.log("Duplicate address found:", {
                            currentTracking: currentTrackingID,
                            existingTracking: existingTrackingID
                        });

                        if (currentTrackingID && existingTrackingID === currentTrackingID) {
                            hasSameTracking = true;
                        }
                    }
                });
            });

            /* =====================================================
               STEP 7 — FINAL DECISION
               ==================================================== */

            if (duplicateFound && hasSameTracking) {
                return rejectScan("This address has already been scanned for this campaign", {
                    duplicateAddress: true,
                    duplicateScan: duplicateInfo
                });
            }

            // Success Updates
            const updates = {
                uspsAddress: uspsAddress,
                uspsObject: uspsData,
                uspsValidationPending: false, // Indicates done
            };

            if (duplicateFound && !hasSameTracking) {
                console.log("ALLOWED: Duplicate address but different campaign");
                updates.duplicateAddressDifferentCampaign = true;
            } else {
                console.log("ALLOWED: Unique address");
            }

            await scanRef.update(updates);

            return null;

        } catch (err) {
            console.error("Fatal error in USPS validation:", err);

            try {
                // If fatal error, try to restore to temp with error
                const scanRef = db.ref(`/data/scans/${userID}/${scanID}`);
                const tempRef = db.ref(`/data/temp/${userID}/${scanID}`);

                await tempRef.update({
                    error: err.message || String(err),
                    uspsValidationError: "System error during validation",
                    validationFailed: true,
                    errorTimestamp: admin.database.ServerValue.TIMESTAMP
                });

                await scanRef.remove();
            } catch (_) {
                console.error("Failed to perform error cleanup");
            }

            return null;
        }
    });
