import { auth, db } from "./firebase.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// How many days a login stays valid. After this, the user must login again.
export const LOGIN_DAYS = 7;
const KEY = "nx_login_at";
const hideLoader = () => window.NXLoader && window.NXLoader.hide();

export const markLogin = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} };
export const clearLogin = () => { try { localStorage.removeItem(KEY); } catch (e) {} };

// Returns true (and signs the user out) if the login is older than LOGIN_DAYS.
// A user who is logged in but has no timestamp yet (older login) gets one now.
export async function expireIfOld() {
  let t = 0;
  try { t = +localStorage.getItem(KEY) || 0; } catch (e) {}
  if (!t) { markLogin(); return false; }
  if (Date.now() - t > LOGIN_DAYS * 86400000) { clearLogin(); await signOut(auth); return true; }
  return false;
}

// Public pages (home, login): if the user is already logged in, go straight to their dashboard.
// Only looks at the FIRST auth state, so it never interferes with a login happening on the page.
export function redirectIfLoggedIn() {
  const off = onAuthStateChanged(auth, async (u) => {
    off();
    try {
      if (u && !(await expireIfOld())) {
        let role = "user";
        try { const p = await getDoc(doc(db, "users", u.uid)); if (p.exists() && p.data().role === "admin") role = "admin"; } catch (e) {}
        location.replace(role === "admin" ? "admin.html" : "dashboard.html");
        return;
      }
    } catch (e) {}
    hideLoader();
  });
}
