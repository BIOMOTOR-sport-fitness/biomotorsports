// Adds BIOMOTOR's own native parts to the Android project made by "npx cap add android":
//  - MainActivity (screenshot block FLAG_SECURE + keep running in the background while a device is connected)
//  - KeepAliveService + KeepAlivePlugin (foreground service with a notification, like music / fitness apps;
//    camera + microphone type while a BIOMOTOR Live Session runs, so the call goes on in the background)
//  - SpeechPlugin (the phone's voice and speech recognition for the Autism speech pages)
//  - the Android permissions and the service entry in AndroidManifest.xml
//  - the bells while the app is closed: icon, color and the three sounds (js/bell-tones.js), and the Firebase file when there is one
//  - CAMERA (+ microphone) permission: without it Android blocks getUserMedia inside the app
//    (Live VBT Track, 3D Motion Lab, Video Jump Test)
// Usage (from the repo root): node tools/android-native.js apps/mobile/android
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const android = path.resolve(process.argv[2] || 'apps/mobile/android');
const pkgDir = path.join(android, 'app/src/main/java/com/biomotor/sportsfitness');
if (!fs.existsSync(pkgDir)) { console.error('Android package folder not found: ' + pkgDir); process.exit(1); }
const src = path.join(root, 'apps/mobile/native-android');
fs.readdirSync(src).filter(f => f.endsWith('.java')).forEach(f => { fs.copyFileSync(path.join(src, f), path.join(pkgDir, f)); console.log('copied', f); });
const mf = path.join(android, 'app/src/main/AndroidManifest.xml');
let x = fs.readFileSync(mf, 'utf8');
const perms = ['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE', 'android.permission.FOREGROUND_SERVICE_CAMERA', 'android.permission.FOREGROUND_SERVICE_MICROPHONE', 'android.permission.CHANGE_NETWORK_STATE', 'android.permission.POST_NOTIFICATIONS', 'android.permission.WAKE_LOCK', 'android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS'];
perms.forEach(p => { if (!x.includes('"' + p + '"')) x = x.replace(/(\s*)<application/, `$1<uses-permission android:name="${p}" />$1<application`); });
// camera is used but not required, so the app still installs on devices without one
['android.hardware.camera', 'android.hardware.camera.autofocus'].forEach(f => { if (!x.includes('"' + f + '"')) x = x.replace(/(\s*)<application/, `$1<uses-feature android:name="${f}" android:required="false" />$1<application`); });
if (!x.includes('KeepAliveService')) x = x.replace(/<\/application>/, '    <service android:name="com.biomotor.sportsfitness.KeepAliveService" android:exported="false" android:foregroundServiceType="connectedDevice|camera|microphone" />\n    </application>');
// voice and listener of the phone (SpeechPlugin): Android 11+ shows them to an app only when it asks for them here
if (!x.includes('android.intent.action.TTS_SERVICE')) x = x.replace(/<\/manifest>/, '    <queries>\n        <intent><action android:name="android.intent.action.TTS_SERVICE" /></intent>\n        <intent><action android:name="android.speech.RecognitionService" /></intent>\n    </queries>\n</manifest>');
// bells while the app is closed (Firebase messages, js/bells.js)
const meta = { 'com.google.firebase.messaging.default_notification_icon': '@drawable/ic_stat_bell', 'com.google.firebase.messaging.default_notification_color': '@color/bm_bell' };
Object.keys(meta).forEach(k => { if (!x.includes(k)) x = x.replace(/<\/application>/, `    <meta-data android:name="${k}" android:resource="${meta[k]}" />\n    </application>`); });
// the approval bell every minute (BellService) takes the place of the push plugin's own receiver, and passes everything else on to it
if (!x.includes('xmlns:tools=')) x = x.replace(/<manifest /, '<manifest xmlns:tools="http://schemas.android.com/tools" ');
if (!x.includes('.BellService')) x = x.replace(/<\/application>/, `    <service android:name="com.capacitorjs.plugins.pushnotifications.MessagingService" tools:node="remove" />
        <service android:name="com.biomotor.sportsfitness.BellService" android:exported="false">
            <intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter>
        </service>
    </application>`);
fs.writeFileSync(mf, x);
// BellService is compiled with the app, so the app needs the same Firebase library as the push plugin
const fb = (fs.readFileSync(path.join(android, '../node_modules/@capacitor/push-notifications/android/build.gradle'), 'utf8').match(/firebaseMessagingVersion\s*:\s*'([\d.]+)'/) || [])[1], ag = path.join(android, 'app/build.gradle');
if (!fb) { console.error('Firebase library version not found in the push plugin'); process.exit(1); }
let g = fs.readFileSync(ag, 'utf8'); if (!g.includes('firebase-messaging')) { g = g.replace(/\ndependencies \{/, `\ndependencies {\n    implementation "com.google.firebase:firebase-messaging:${fb}"`); fs.writeFileSync(ag, g); }
const res = path.join(android, 'app/src/main/res'), gs = 'google-services.' + 'js' + 'on', made = path.join(root, 'apps/mobile', gs);
fs.cpSync(path.join(root, 'apps/mobile/android-res'), res, { recursive: true });
require('child_process').execFileSync(process.execPath, [path.join(root, 'tools/bell-sounds.js'), path.join(res, 'raw')], { stdio: 'inherit' });
if (fs.existsSync(made)) fs.copyFileSync(made, path.join(android, 'app', gs));
console.log('Bells while the app is closed: ' + (fs.existsSync(made) ? 'ON' : 'OFF (no Firebase file)'));
const ok = perms.every(p => x.includes(p)) && x.includes('android.hardware.camera') && x.includes('KeepAliveService') && x.includes('TTS_SERVICE') && x.includes('ic_stat_bell') && x.includes('.BellService') && g.includes('firebase-messaging') && ['athlete', 'coach', 'backup'].every(k => fs.existsSync(path.join(res, 'raw/bell_' + k + '.wav'))) && fs.existsSync(path.join(pkgDir, 'SpeechPlugin.java')) && fs.readFileSync(path.join(pkgDir, 'MainActivity.java'), 'utf8').includes('FLAG_SECURE');
console.log(ok ? 'BIOMOTOR native parts added (screenshot block + background devices + camera)' : 'Something is missing'); if (!ok) process.exit(1);
