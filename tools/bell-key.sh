#!/usr/bin/env bash
# BIOMOTOR — makes what the Android app needs to ring while it is closed:
#   1. the Android app "BIOMOTOR" in your Firebase project
#   2. one key that can ONLY send notifications to it (role: Firebase Cloud Messaging API Admin; it cannot read or change anything else)
# Run it once in Google Cloud Shell (console.cloud.google.com, your project, the >_ icon):
#   bash <(curl -sL https://raw.githubusercontent.com/BIOMOTOR-sport-fitness/biomotorsports/main/tools/bell-key.sh)
# (another project than the open one: add its Project ID at the end)
# It costs nothing. To take the key back: Google Cloud > IAM > Service accounts > biomotor-bell > Keys > delete.
set -euo pipefail
PROJECT_ID="${1:-${DEVSHELL_PROJECT_ID:-}}"; : "${PROJECT_ID:?Give your Firebase Project ID}"
PKG=com.biomotor.sportsfitness; SA="biomotor-bell@$PROJECT_ID.iam.gserviceaccount.com"
api() { curl -sS -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $PROJECT_ID" -H "Content-Type: application/json" "$@"; }

echo "▶ Project: $PROJECT_ID"
gcloud config set project "$PROJECT_ID" >/dev/null 2>&1
echo "▶ Turning on Firebase messages (free)…"
gcloud services enable fcm.googleapis.com firebase.googleapis.com iam.googleapis.com

echo "▶ The Android app in Firebase…"
APPS="https://firebase.googleapis.com/v1beta1/projects/$PROJECT_ID/androidApps"
has() { api "$APPS?pageSize=100" | grep -q "\"packageName\": *\"$PKG\""; }
if has; then echo "  it is already there"; else
  api -X POST "$APPS" -d "{\"packageName\":\"$PKG\",\"displayName\":\"BIOMOTOR\"}" >/dev/null
  for _ in $(seq 1 20); do sleep 2; if has; then break; fi; done
  has || { echo "  Firebase did not make the app. Open console.firebase.google.com, choose the project, and run this again."; exit 1; }; echo "  made"
fi

echo "▶ The key that can only send notifications…"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || { gcloud iam service-accounts create biomotor-bell --display-name="BIOMOTOR bells (send notifications only)" >/dev/null; sleep 8; }
for i in 1 2 3 4 5; do      # a new account needs a moment before it can get its right
  if gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role=roles/firebasecloudmessaging.admin --condition=None >/dev/null 2>/tmp/bell.err; then break; fi
  if [ "$i" = 5 ]; then cat /tmp/bell.err; exit 1; fi; sleep 8
done
F=$(mktemp); trap 'rm -f "$F"' EXIT
gcloud iam service-accounts keys create "$F" --iam-account="$SA" >/dev/null 2>/tmp/bell.err || { cat /tmp/bell.err; echo "Google did not allow a key. Send this message (it holds no secret) to Claude."; exit 1; }
echo
echo "✅ Done. Copy the long line between the two marks and paste it ONLY here:"
echo "   Supabase > your project > Edge Functions > Secrets"
echo "   Name:  FCM_SERVICE_ACCOUNT"
echo "   Value: the long line"
echo "   This is a secret. Do not put it in a chat, a mail or GitHub."
echo "-------- copy from the next line --------"
base64 -w0 "$F"; echo
echo "-------- up to the line above -----------"
echo "Then type:  clear"
