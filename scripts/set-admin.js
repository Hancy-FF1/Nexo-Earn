// Run in Google Cloud Shell (no key file needed):
//   npm i firebase-admin && node scripts/set-admin.js you@email.com YOUR_PROJECT_ID
// Add a 3rd argument "remove" to revoke admin.
const admin = require("firebase-admin");
const [, , email, projectId, action] = process.argv;
if (!email || !projectId) { console.log("Usage: node set-admin.js EMAIL PROJECT_ID [remove]"); process.exit(1); }
admin.initializeApp({ projectId });
(async () => {
  const u = await admin.auth().getUserByEmail(email);
  await admin.auth().setCustomUserClaims(u.uid, { admin: action !== "remove" });
  console.log((action === "remove" ? "Admin removed: " : "Admin granted: ") + u.uid + ". The user must log out and log in again.");
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
