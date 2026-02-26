#!/bin/bash
set -e

pushd "$WORKSPACE/functions" > /dev/null

cat <<EOF > .env
MAUTIC_PASSWORD="${MAUTIC_PASSWORD}"
MAUTIC_USERNAME="${MAUTIC_USERNAME}"
MAPS_KEY="${MAPS_KEY}"
USPS_ID="${USPS_ID}"
EOF

cat <<EOF > .env.default
MAUTIC_PASSWORD="${MAUTIC_PASSWORD}"
MAUTIC_USERNAME="${MAUTIC_USERNAME}"
MAPS_KEY="${MAPS_KEY}"
USPS_ID="${USPS_ID}"
EOF

echo "✅ .env and .env.default created in $WORKSPACE/functions"
popd > /dev/null