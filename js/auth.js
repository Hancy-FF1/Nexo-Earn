import { auth, db } from "./firebase.js";
import { markLogin, clearLogin } from "./session.js";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
  sendPasswordResetEmail, sendEmailVerification, updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const clean = (s, n) => String(s || "").replace(/[<>]/g, "").trim().slice(0, n);

// Phase 1 referral code: derived from the UID. Phase 4 moves generation and
// uniqueness checks to a trusted backend function.
const codeFromUid = (uid) => "NX" + uid.slice(0, 6).toUpperCase();

// Step 1 (Register): only create the login + send the verification email.
// The profile (users doc + referral code) is NOT created until the email is verified.
export async function registerUser({ name, email, password, refCode }) {
  name = clean(name, 60);
  if (name.length < 2) throw new Error("Please enter your full name.");
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const u = cred.user;
  await updateProfile(u, { displayName: name });
  try { localStorage.setItem("nx_pending_" + u.uid, JSON.stringify({ refCode: clean(refCode, 20).toUpperCase() })); } catch (e) {}
  await sendEmailVerification(u);
  await signOut(auth);
}

// Step 2 (first login after verifying): create the profile now.
async function createProfileIfMissing(u) {
  const ref = doc(db, "users", u.uid);
  if ((await getDoc(ref)).exists()) return;
  let refCode = "";
  try { refCode = (JSON.parse(localStorage.getItem("nx_pending_" + u.uid) || "{}").refCode) || ""; } catch (e) {}
  const code = codeFromUid(u.uid), name = clean(u.displayName, 60) || "User";
  const b = writeBatch(db);
  b.set(ref, {
    uid: u.uid, email: u.email, displayName: name.length < 2 ? name + " " + name : name, phone: "",
    referralCode: code,
    referredByCode: refCode || null,
    accountStatus: "active", membershipStatus: "none", blueTick: false,
    availableBalance: 0, pendingBalance: 0, totalEarned: 0,
    createdAt: serverTimestamp()
  });
  b.set(doc(db, "referralCodes", code), { uid: u.uid, createdAt: serverTimestamp() });
  await b.commit();
  try { localStorage.removeItem("nx_pending_" + u.uid); } catch (e) {}
}

export async function loginUser(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const u = cred.user;
  await u.reload();
  const snap = await getDoc(doc(db, "users", u.uid));
  if (snap.exists() && snap.data().role === "admin") { markLogin(); return cred; } // admins skip the check
  if (!u.emailVerified) {
    await signOut(auth);
    const err = new Error("Please verify your email first. Open the link we sent (check spam too), then login again.");
    err.code = "app/email-not-verified"; throw err;
  }
  await u.getIdToken(true); // refresh token so the rules see email_verified = true
  await createProfileIfMissing(u);
  markLogin();
  return cred;
}
export async function resendVerificationByLogin(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  if (!cred.user.emailVerified) await sendEmailVerification(cred.user);
  await signOut(auth);
}
export const logoutUser = () => { clearLogin(); return signOut(auth); };
export const resetPassword = (email) => sendPasswordResetEmail(auth, email.trim());
export const resendVerification = () => sendEmailVerification(auth.currentUser);

export function friendlyError(e) {
  const m = {
    "auth/email-already-in-use": "This email is already registered.",
    "auth/invalid-email": "Invalid email address.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/invalid-credential": "Wrong email or password.",
    "auth/user-not-found": "No account found with this email.",
    "auth/too-many-requests": "Too many attempts. Try again later.",
    "auth/network-request-failed": "Network error. Check your internet."
  };
  return m[e.code] || e.message || "Something went wrong.";
}
