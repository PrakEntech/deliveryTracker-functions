const functions = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp({
    databaseURL: "https://deliverytracker-alpha-blazeplan.firebaseio.com",
  });
const db = admin.database();

async function applyRules(rulesObj) {
  if (!rulesObj || typeof rulesObj !== 'object') {
    throw new Error('rulesObj must be an object');
  }

  if (db && typeof db.setRules === 'function') {
    return db.setRules(rulesObj);
  }

  throw new Error('db.setRules() not available in this environment.');
}

exports.applyDatabaseRulesAlpha = functions.pubsub
  .topic('firebase-alerts-topic-alpha')
  .onPublish(async (message, context) => {
    console.log('📨 Pub/Sub trigger received');

    const rulesToApply = {
      rules: {
        '.read': false,
        '.write': false,
      },
    };

    console.log('🔒 Applying database rules:', JSON.stringify(rulesToApply));

    try {
      await applyRules(rulesToApply);
      console.log('✅ Realtime Database rules updated successfully');
    } catch (err) {
      console.error('❌ Error applying database rules:', err);
      throw err;
    }
  });
