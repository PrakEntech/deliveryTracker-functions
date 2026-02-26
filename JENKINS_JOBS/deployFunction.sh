#!/bin/bash
set -eu

# -----------------------------
# Required parameters
# -----------------------------
: "${FUNCTION_TO_DEPLOY:?FUNCTION_TO_DEPLOY is required}"
: "${Environment:?Environment is required}"
: "${Firebase_Storage_Bucket_URL:?Firebase_Storage_Bucket_URL is required}"
: "${Firebase_Real_time_DB_URL:?Firebase_Real_time_DB_URL is required}"

# -----------------------------
# Constants
# -----------------------------
SA_KEY="$WORKSPACE/firebase-key.json"
PROJECT_ID="deliverytracker-blazeplan"
GCLOUD_DIR="$WORKSPACE/gcloud-sdk"

BASE_FUNCTION="$FUNCTION_TO_DEPLOY"

# -----------------------------
# Decide function postfix
# -----------------------------
if [ "$Environment" = "Dev17" ]; then
  FUNCTION="$BASE_FUNCTION"
  APPLY_REPLACEMENTS=false
else
  FUNCTION="${BASE_FUNCTION}${Environment}"
  APPLY_REPLACEMENTS=true
fi

echo "Environment: $Environment"
echo "Function to deploy: $FUNCTION"
echo "Apply replacements: $APPLY_REPLACEMENTS"

# -----------------------------
# Install dependencies
# -----------------------------
echo "Loading NVM..."
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"

echo "Installing npm dependencies in functions dir..."
cd "$WORKSPACE/functions"
npm install
cd "$WORKSPACE"
echo "Installing npm dependencies in workspace root..."
npm install

# -----------------------------
# Generate version file (if exists)
# -----------------------------
if [ -f "$WORKSPACE/utilities/versionfile.js" ]; then
  node "$WORKSPACE/utilities/versionfile.js"
fi

VFILE="$WORKSPACE/version.json"
SRC="$WORKSPACE/scripts/$FUNCTION.js"
OUT="$WORKSPACE/functions/index.js"

# -----------------------------
# Prepare index.js
# -----------------------------
if [ -f "$VFILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    printf '//%s\n' "$line"
  done < "$VFILE" > "$OUT"
else
  : > "$OUT"
fi

cat "$SRC" >> "$OUT"

# -----------------------------
# Apply environment-specific replacements
# (SKIPPED for Dev17)
# -----------------------------
if [ "$APPLY_REPLACEMENTS" = true ]; then
  echo "Applying Firebase URL & bucket replacements..."

  # Update admin.initializeApp databaseURL (both patterns)
  sed -i \
    -e "s|databaseURL: \".*\"|databaseURL: \"${Firebase_Real_time_DB_URL}\"|g" \
    "$OUT"

  # Update storage bucket constants
  sed -i \
    -e "s|const ALPHA_BUCKET_NAME = \".*\"|const ALPHA_BUCKET_NAME = \"${Firebase_Storage_Bucket_URL}\"|g" \
    -e "s|const BLUE_BUCKET_NAME = \".*\"|const BLUE_BUCKET_NAME = \"${Firebase_Storage_Bucket_URL}\"|g" \
    -e "s|const PROD_BUCKET_NAME = \".*\"|const PROD_BUCKET_NAME = \"${Firebase_Storage_Bucket_URL}\"|g" \
    "$OUT"

  # Update database instance name
  sed -i \
    -e "s|\.instance(\"[^\"]*\"\)|.instance(\"${Firebase_Real_time_DB_URL}\")|g" \
    "$OUT"
else
  echo "Dev17 environment detected — skipping replacements."
fi

# -----------------------------
# Install gcloud if needed
# -----------------------------
if ! command -v gcloud >/dev/null 2>&1; then
  echo "gcloud not found — installing locally..."
  curl -sSL https://sdk.cloud.google.com > "$WORKSPACE/install_gcloud.sh"
  bash "$WORKSPACE/install_gcloud.sh" --disable-prompts --install-dir="$GCLOUD_DIR"
  export PATH="$GCLOUD_DIR/google-cloud-sdk/bin:$PATH"
  echo "gcloud installed successfully."
else
  echo "gcloud already installed."
fi

# -----------------------------
# Authenticate & deploy
# -----------------------------
export GOOGLE_APPLICATION_CREDENTIALS="$SA_KEY"
export FIREBASE_NONINTERACTIVE=1
unset FIREBASE_TOKEN

echo "Activating service account..."
gcloud auth activate-service-account --key-file="$SA_KEY"

echo "Setting gcloud project..."
gcloud config set project "$PROJECT_ID"

echo "Deploying function: $FUNCTION"

cd "$WORKSPACE/functions"

npx --yes firebase-tools deploy \
  --only "functions:$FUNCTION" \
  --project "$PROJECT_ID" \
  --non-interactive

echo "✅ Deployment completed successfully."
