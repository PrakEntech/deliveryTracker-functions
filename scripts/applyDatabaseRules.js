const functions = require('firebase-functions');
const admin = require('firebase-admin');

if (!admin.apps.length) {
  admin.initializeApp();
  console.log('Firebase Admin initialized using default service account');
}

async function applyRules(rulesObj) {
  if (!rulesObj || typeof rulesObj !== 'object') {
    throw new Error('rulesObj must be an object');
  }

  if (admin.database && typeof admin.database().setRules === 'function') {
    return admin.database().setRules(rulesObj);
  }

  throw new Error('admin.database().setRules() not available in this environment.');
}

exports.applyDatabaseRules = functions.pubsub
  .topic('firebase-alerts-topic')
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