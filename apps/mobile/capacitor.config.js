// BIOMOTOR Android app settings (Capacitor)
// The app opens the live platform (app.biomotorsports.com), so every platform update reaches the app at once – no new APK
// needed for new pages. Native parts (Bluetooth for the Device Nexus, file sharing) are built into the APK.
// No internet: the copy of the platform inside the app opens instead (errorPath).
// Bells while the app is closed (js/bells.js) need the Firebase file google-services (made by tools/android-push.js while building).
// Only an app that has it says "BIOMOTOR-Push/1"; the platform never starts Firebase in an app without it.
const push = require('fs').existsSync(require('path').join(__dirname, 'google-services.' + 'js' + 'on'));
module.exports = {
  appId: 'com.biomotor.sportsfitness',
  appName: 'BIOMOTOR',
  webDir: 'www',
  // Marks the protected app (screenshots blocked). The website lets Android users in only with this marker.
  // BIOMOTOR-Call/1: the background call service starts safely on Android 14+ (js/live-training.js)
  // BIOMOTOR-Bell/2: this app shows the approval bell itself (BellService), so it can ring every minute
  appendUserAgent: 'BIOMOTOR-App/2 BIOMOTOR-Call/1' + (push ? ' BIOMOTOR-Push/1 BIOMOTOR-Bell/2' : ''),
  server: { url: 'https://app.biomotorsports.com', androidScheme: 'https', errorPath: 'index.html' },
  android: { backgroundColor: '#ffffff' }
};
