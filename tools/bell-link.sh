#!/usr/bin/env bash
# BIOMOTOR — lets the server function "bell" send notifications to the BIOMOTOR Android app, also when the app is closed.
# NO KEY: Google's security policy forbids key files for this project, and none is made here. This tells Google once whom to trust:
#   a note signed by the function "bell" (Google gets only the PUBLIC half of its key pair, below) is worth a pass for one hour, and that
#   pass can do one thing only: send notifications (role: Firebase Cloud Messaging API Admin of the account biomotor-bell).
# Nothing it prints is secret. Safe to run again. It costs nothing. Run it in Google Cloud Shell:
#   bash <(curl -sL https://raw.githubusercontent.com/BIOMOTOR-sport-fitness/biomotorsports/main/tools/bell-link.sh)
# To take it back: Google Cloud > IAM > Workload Identity Federation > "BIOMOTOR bells" > delete.
set -uo pipefail
export CLOUDSDK_CORE_DISABLE_PROMPTS=1 CLOUDSDK_CORE_PROJECT=project-f8a7f2cb-64d8-4988-a9d
P=$CLOUDSDK_CORE_PROJECT; N=395110577435; POOL=biomotor-bell; PROV=supabase; SA="biomotor-bell@$P.iam.gserviceaccount.com"; PKG=com.biomotor.sportsfitness
ISSUER=https://cxlarohjhfzbzwwjrnvy.supabase.co/functions/v1/bell
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT; LOG="$D/log"; JWK="$D/public.json"
# the public half of the function's key pair (bell_server.vapid_pub; every browser with bells gets it too)
cat > "$JWK" <<'J'
{"keys":[{"kty":"EC","crv":"P-256","alg":"ES256","use":"sig","kid":"bell-1","x":"7oknsHkvTWVz9FBqkBPU1FDzu6wI2otQwF7w8uTLSWA","y":"EDMZeGmHs2knvruOime1Ar13WE0K9Vqamf9E7UqQGgs"}]}
J
line="================================================"
stop() { echo " STOPPED"; echo; echo "$line"; echo "  NOT DONE. Nothing is broken."; echo "  Send a photo of this to Claude:"; echo; { grep -m1 -A5 ERROR "$LOG" || tail -n 6 "$LOG"; } | cut -c1-400; echo "$line"; exit 1; }
step() { printf '  %s ...' "$1"; shift; : > "$LOG"; for i in 1 2 3 4 5; do if "$@" > "$LOG" 2>&1; then echo " ok"; return 0; fi; if [ "$i" -lt 5 ]; then sleep "${WAIT:-6}"; fi; done; stop; }      # Google needs a moment before new things count

services() { gcloud services enable fcm.googleapis.com firebase.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com; }
app() { curl -sS -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" "https://firebase.googleapis.com/v1beta1/projects/$P/androidApps?pageSize=100" | grep "\"packageName\": *\"$PKG\"" || { echo "The Android app $PKG is not in Firebase."; return 1; }; }
account() { gcloud iam service-accounts describe "$SA" || gcloud iam service-accounts create biomotor-bell --display-name="BIOMOTOR bells (send notifications only)"; }
right() { gcloud projects add-iam-policy-binding "$P" --member="serviceAccount:$SA" --role=roles/firebasecloudmessaging.admin --condition=None; }
pool() { gcloud iam workload-identity-pools describe "$POOL" --location=global || gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="BIOMOTOR bells"; }
trust() {
  local how=create-oidc; gcloud iam workload-identity-pools providers describe "$PROV" --location=global --workload-identity-pool="$POOL" && how=update-oidc
  gcloud iam workload-identity-pools providers "$how" "$PROV" --location=global --workload-identity-pool="$POOL" --display-name="Function bell" --issuer-uri="$ISSUER" \
    --jwk-json-path="$JWK" --attribute-mapping="google.subject=assertion.sub" --attribute-condition="assertion.sub=='bell'"
}
link() { gcloud iam service-accounts add-iam-policy-binding "$SA" --role=roles/iam.workloadIdentityUser --member="principal://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/$POOL/subject/bell"; }

echo; echo "BIOMOTOR bells: linking Google with your server"; echo "(no key, nothing secret on this screen)"; echo
step "1 of 7  Google services" services
step "2 of 7  Android app" app
step "3 of 7  Sender account" account
step "4 of 7  Right to send notifications" right
step "5 of 7  Trust group" pool
step "6 of 7  Trust for the function bell" trust
step "7 of 7  Link" link
echo; echo "$line"; echo "  ALL DONE."; echo "  Send a photo of this to Claude."; echo "$line"
