// Adds BIOMOTOR's own native parts to the Android project made by "npx cap add android":
//  - MainActivity (screenshot block FLAG_SECURE + keep running in the background while a device is connected)
//  - KeepAliveService + KeepAlivePlugin (foreground service with a notification, like music / fitness apps)
//  - the Android permissions and the service entry in AndroidManifest.xml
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
const perms = ['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE', 'android.permission.POST_NOTIFICATIONS', 'android.permission.WAKE_LOCK'];
perms.forEach(p => { if (!x.includes('"' + p + '"')) x = x.replace(/(\s*)<application/, `$1<uses-permission android:name="${p}" />$1<application`); });
if (!x.includes('KeepAliveService')) x = x.replace(/<\/application>/, '    <service android:name="com.biomotor.sportsfitness.KeepAliveService" android:exported="false" android:foregroundServiceType="connectedDevice" />\n    </application>');
fs.writeFileSync(mf, x);
const ok = perms.every(p => x.includes(p)) && x.includes('KeepAliveService') && fs.readFileSync(path.join(pkgDir, 'MainActivity.java'), 'utf8').includes('FLAG_SECURE');
console.log(ok ? 'BIOMOTOR native parts added (screenshot block + background devices)' : 'Something is missing'); if (!ok) process.exit(1);
