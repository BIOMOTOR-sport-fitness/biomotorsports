// Gets the Firebase file of the BIOMOTOR Android app while the APK is being built, so the bells can ring when the app is closed.
// It signs in with the build's own Google sign-in (Workload Identity, the same as "Deploy to Google Cloud"), no key file.
// The app must exist once in the Firebase project (tools/bell-link.sh makes it). Without it the APK is built as before, without closed-app bells.
// Usage: GOOGLE_TOKEN=... FIREBASE_PROJECT_ID=... node tools/android-push.js com.biomotor.sportsfitness
const fs = require('fs'), path = require('path');
const pkg = process.argv[2], project = process.env.FIREBASE_PROJECT_ID, token = process.env.GOOGLE_TOKEN;
const out = path.resolve(__dirname, '../apps/mobile/google-services.' + 'js' + 'on'), API = 'https://firebase.googleapis.com/v1beta1/';
const skip = m => { console.log('::warning::Closed-app bells are OFF in this APK: ' + m); process.exit(0); };
(async () => {
  if (!pkg || !project || !token) skip('no Google sign-in in this build');
  const get = async p => { const r = await fetch(API + p, { headers: { Authorization: 'Bearer ' + token } }); if (!r.ok) skip('Firebase answered ' + r.status + ' for ' + p.replace(project, '<project>')); return r.json(); };
  const app = ((await get(`projects/${project}/androidApps?pageSize=100`)).apps || []).find(a => a.packageName === pkg && a.state !== 'DELETED');
  if (!app) skip('there is no Android app ' + pkg + ' in the Firebase project yet (tools/bell-link.sh)');
  const text = Buffer.from((await get(app.name + '/config')).configFileContents || '', 'base64').toString('utf8');
  const c = JSON.parse(text).client || []; if (!c.some(x => x.client_info.android_client_info.package_name === pkg)) skip('the Firebase file is for another app');
  fs.writeFileSync(out, text); console.log('Firebase file for ' + pkg + ' is ready: closed-app bells ON');
})().catch(e => skip(String((e && e.message) || e).slice(0, 200)));
