import { auth, db } from "./firebase.js";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
  sendPasswordResetEmail, sendEmailVerification, updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const clean = (s, n) => String(s || "").replace(/[<>]/g, "").trim().slice(0, n);

// Phase 1 referral code: derived from the UID. Phase 4 moves generation and
// uniqueness checks to a trusted backend function.
const codeFromUid = (uid) => "NX" + uid.slice(0, 6).toUpperCase();

export async function registerUser({ name, email, password, refCode }) {
  name = clean(name, 60);
  if (name.length < 2) throw new Error("Please enter your full name.");
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const u = cred.user;
  await updateProfile(u, { displayName: name });
  const code = codeFromUid(u.uid);
  // One batch: profile + referral-code lookup entry (rules check both together).
  const b = writeBatch(db);
  b.set(doc(db, "users", u.uid), {
    uid: u.uid, email: u.email, displayName: name, phone: "",
    referralCode: code,
    referredByCode: clean(refCode, 20).toUpperCase() || null,
    accountStatus: "active", membershipStatus: "none", blueTick: false,
    availableBalance: 0, pendingBalance: 0, totalEarned: 0,
    createdAt: serverTimestamp()
  });
  b.set(doc(db, "referralCodes", code), { uid: u.uid, createdAt: serverTimestamp() });
  await b.commit();
  await sendEmailVerification(u);
  return u;
}
export const loginUser = (email, password) => signInWithEmailAndPassword(auth, email.trim(), password);
export const logoutUser = () => signOut(auth);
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
