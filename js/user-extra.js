import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, query, where, limit, getDocs, getDoc, doc, updateDoc, setDoc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
const $ = (id) => document.getElementById(id);
const say = (t, ok) => { $("msg").textContent = t; $("msg").className = "msg " + (ok ? "ok" : "err"); scrollTo(0, 0); };
const mk = (tag, txt, cls) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };
const day = (t) => (t?.seconds ? new Date(t.seconds * 1000).toLocaleDateString() : "");
const sep = (w) => { w.style.cssText = "padding:10px 0;border-bottom:1px solid var(--line)"; return w; };
const clean = (v, n) => String(v ?? "").replace(/[<>]/g, "").trim().slice(0, n);
const need = (c, m) => { if (!c) throw new Error(m); };
const friendly = (e, hint) => (e?.code === "permission-denied" ? hint : e?.message || "Something went wrong.");
let S = { prices: { monthly: 299, quarterly: 499, yearly: 999 }, minWithdrawal: 1000, maxWithdrawal: 2000 };

// Free (Spark) mode: no Cloud Functions. These writes go straight to Firestore and are checked by firestore.rules.
async function act(fn, ok, hint, after) {
  try { await fn(); say(ok, true); after ? after() : load(); } catch (e) { say(friendly(e, hint)); }
}

async function submitVideo(c, cid, resubmit, rawUrl) {
  const uid = auth.currentUser.uid, url = clean(rawUrl, 300);
  need(/^https:\/\/[^\s]+\.[^\s]+$/.test(url), "Enter a valid https link");
  need(auth.currentUser.emailVerified, "Verify your email first.");
  need(!S.maintenance, "Platform is under maintenance");
  need(!c.deadline || c.deadline.toMillis() > Date.now(), "Campaign has ended");
  await auth.currentUser.getIdToken(true); // refresh so the "email verified" flag is current
  const ref = doc(db, "campaignSubmissions", cid + "_" + uid);
  if (resubmit) await updateDoc(ref, { videoUrl: url, status: "pending", feedback: "", createdAt: serverTimestamp() });
  else await setDoc(ref, { campaignId: cid, campaignTitle: c.title, userId: uid, videoUrl: url, reward: c.reward, status: "pending", feedback: "", createdAt: serverTimestamp() });
}

async function requestMembership(plan, rawRef) {
  const uid = auth.currentUser.uid, pref = clean(rawRef, 80);
  need(["monthly", "quarterly", "yearly"].includes(plan), "Choose a plan");
  need(pref.length >= 4, "Enter your payment reference");
  need(!S.maintenance, "Platform is under maintenance");
  const mref = doc(collection(db, "memberships")), b = writeBatch(db);
  b.set(mref, { userId: uid, plan, paymentRef: pref, status: "pending", paymentVerified: false, createdAt: serverTimestamp() });
  b.set(doc(db, "membershipLocks", uid), { membershipId: mref.id, createdAt: serverTimestamp() }); // blocks a 2nd open request
  await b.commit();
}

async function requestWithdrawal({ amount, method, holderName, accountId, confirm }) {
  const uid = auth.currentUser.uid, amt = amount === "" ? NaN : Number(amount), name = clean(holderName, 60), acc = clean(accountId, 60);
  need(Number.isInteger(amt), "Amount must be a whole number");
  need(method === "esewa", "Khalti and Bank are not available now. Please use eSewa.");
  need(name && acc, "Fill all fields"); need(confirm === true, "Please confirm your details");
  need(!S.maintenance, "Platform is under maintenance");
  need(amt >= S.minWithdrawal && amt <= S.maxWithdrawal, `Amount must be NPR ${S.minWithdrawal} to ${S.maxWithdrawal}`);
  const me = (await getDoc(doc(db, "users", uid))).data(); need(me.availableBalance >= amt, "Insufficient balance");
  const wref = doc(collection(db, "withdrawals")), b = writeBatch(db);
  b.set(wref, { userId: uid, amount: amt, method, holderName: name, accountId: acc, status: "pending", createdAt: serverTimestamp() });
  b.set(doc(db, "withdrawalLocks", uid), { withdrawalId: wref.id, createdAt: serverTimestamp() }); // one open request at a time
  await b.commit();
}

// Old accounts have no referral-code lookup entry yet: create it once.
async function ensureCode(u) {
  try {
    const us = (await getDoc(doc(db, "users", u.uid))).data(), code = us?.referralCode; if (!code) return;
    const r = doc(db, "referralCodes", code);
    if (!(await getDoc(r)).exists()) await setDoc(r, { uid: u.uid, createdAt: serverTimestamp() });
  } catch (e) {}
}
// A verified new user who joined with a referral code files one pending referral for admin review.
async function claimReferral(u) {
  try {
    await u.getIdToken(true);
    const code = (await getDoc(doc(db, "users", u.uid))).data()?.referredByCode; if (!code) return;
    const rc = await getDoc(doc(db, "referralCodes", code)); if (!rc.exists() || rc.data().uid === u.uid) return;
    await setDoc(doc(db, "referrals", u.uid), { referrerUid: rc.data().uid, referredUid: u.uid, referredEmail: u.email, code, status: "pending", createdAt: serverTimestamp() });
  } catch (e) {} // already filed, or not eligible: nothing to do
}

async function load() {
  const uid = auth.currentUser.uid;
  const ss = await getDoc(doc(db, "platformSettings", "main"));
  if (ss.exists()) { const d = ss.data(); S = { ...S, ...d, prices: { ...S.prices, ...(d.prices || {}) } }; }
  const ia = $("invAmt"); if (ia) ia.textContent = S.referralCommission ?? 50;
  document.querySelectorAll("[data-notice]").forEach((el) => {
    const txt = clean(S.notices?.[el.dataset.notice], 200); el.textContent = ""; el.classList.toggle("hide", !txt); if (!txt) return;
    const ic = mk("span", "📢", "nx-ic"), tr = mk("div", null, "nx-track"), tx = mk("span", txt, "nx-text");
    tx.style.animationDuration = Math.max(10, Math.round(txt.length * 0.22)) + "s"; tr.append(tx); el.append(ic, tr);
  });
  $("ann").textContent = S.announcement || ""; $("ann").classList.toggle("hide", !S.announcement);
  const Q = (c, f, v) => getDocs(query(collection(db, c), where(f, "==", v)));
  const [cs, subs, mems, ns, us] = await Promise.all([Q("campaigns", "status", "published"), Q("campaignSubmissions", "userId", uid), Q("memberships", "userId", uid),
    getDocs(query(collection(db, "notifications"), where("userId", "in", [uid, "all"]), limit(30))), getDoc(doc(db, "users", uid))]);

  const mine = {}; subs.docs.forEach((d) => (mine[d.data().campaignId] = d.data()));
  const cb = $("camps"); cb.textContent = ""; if (cs.empty) cb.append(mk("span", "No active campaigns right now.", "mut"));
  cs.docs.forEach((d) => {
    const c = d.data(), m = mine[d.id], w = sep(mk("div"));
    w.append(mk("b", c.title + " · NPR " + c.reward), mk("p", c.description, "mut small"), mk("p", c.instructions, "small"),
      mk("p", (c.type === "app" ? [c.deadline ? "Deadline " + day(c.deadline) : ""] : [c.aspectRatio, c.durationSec ? c.durationSec + "s" : "", c.hashtags, c.platforms, c.deadline ? "Deadline " + day(c.deadline) : ""]).filter(Boolean).join(" · "), "mut small"));
    const link = (txt, href, cls) => { const a = mk("a", txt, cls); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
    if (c.type === "app" && /^https:\/\//.test(c.appUrl || "")) { const a = link("⬇ Download the app", c.appUrl, "btn"); a.style.cssText = "display:block;text-align:center;margin:8px 0"; w.append(a); }
    if (/^https:\/\//.test(c.promoVideoUrl || "")) { const v = link("▶ Watch the video", c.promoVideoUrl, "small"); v.style.cssText = "display:block;margin:6px 0"; w.append(v); }
    if (m && m.status !== "rejected") w.append(mk("p", "Your submission: " + m.status + (m.feedback ? " — " + m.feedback : ""), "small"));
    else {
      if (m) w.append(mk("p", "Rejected: " + m.feedback + ". You may resubmit.", "small"));
      const i = mk("input"); const app = c.type === "app"; i.placeholder = app ? "Screenshot link showing the app installed (https://…)" : "Public video URL (https://…)"; const b = mk("button", app ? "Submit proof" : "Submit video", "btn");
      b.onclick = () => act(() => submitVideo(c, d.id, !!m, i.value), "Submitted for review.", "Could not submit. Check that your email is verified and the campaign is still open."); w.append(i, b);
    }
    cb.append(w);
  });

  const mb = $("memb"); mb.textContent = ""; const u = us.data();
  const exp = u.membershipExpiresAt?.seconds && u.membershipExpiresAt.seconds * 1000 <= Date.now(), live = u.blueTick && !exp;
  mb.append(mk("p", u.membershipStatus === "active" && u.membershipExpiresAt ? (exp ? "Expired on " : "Active until ") + day(u.membershipExpiresAt) : "Status: " + u.membershipStatus, "small"));
  mb.append(mk("p", "Blue Tick is a paid premium badge. It does not verify your identity. Pay via eSewa/Khalti as instructed by admin, then enter the payment reference. Admin activates it after confirming payment.", "mut small"));
  const sel = mk("select"); [["monthly", "Monthly (1 month)"], ["quarterly", "Quarterly (3 months)"], ["yearly", "Yearly (1 year)"]].forEach(([k, l]) => { const o = mk("option", l + " — NPR " + S.prices[k]); o.value = k; sel.append(o); });
  const pr = mk("input"); pr.placeholder = "Payment reference / transaction ID"; const rb = mk("button", live ? "Request renewal" : "Request membership", "btn");
  rb.onclick = () => act(() => requestMembership(sel.value, pr.value), "Request sent. Admin will verify payment.", "Could not send. You may already have a pending request.");
  const qr = mk("img"); qr.src = "esewa-qr.png"; qr.alt = "eSewa QR"; qr.style.cssText = "max-width:240px;width:100%;border-radius:12px;display:block;margin:8px 0";
  qr.onerror = () => qr.remove();
  mb.append(mk("p", "Scan with eSewa, pay the exact plan amount, then enter the transaction ID below.", "small"), qr, sel, pr, rb);
  mems.docs.map((d) => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)).slice(0, 5)
    .forEach((m) => mb.append(sep(mk("div", m.plan + " · NPR " + (m.price ?? S.prices[m.plan]) + " · " + m.status + (m.reason ? " — " + m.reason : ""), "small"))));

  const nb = $("nts"); if (!ns.empty) nb.textContent = "";
  ns.docs.sort((a, b) => (b.data().createdAt?.seconds || 0) - (a.data().createdAt?.seconds || 0)).forEach((d) => {
    const n = d.data(), w = sep(mk("div")); w.append(mk(n.read === false ? "b" : "span", n.title + " "), mk("span", n.body, "mut small"));
    if (n.read === false && n.userId === uid) w.onclick = () => updateDoc(d.ref, { read: true }).then(() => (w.firstChild.style.fontWeight = "normal")); nb.append(w);
  });
}
$("wb").onclick = () => act(() => requestWithdrawal({ amount: $("wa").value, method: $("wm").value, holderName: $("wn").value, accountId: $("wi").value, confirm: $("wc").checked }),
  "Withdrawal requested. Admin will review it.", "Could not request withdrawal. Check the amount and balance, and that you have no open request.", () => setTimeout(() => location.reload(), 1200));
onAuthStateChanged(auth, async (u) => { if (!u) return; await ensureCode(u); load().catch((e) => say(e.message));
  if (u.emailVerified && !sessionStorage.cr) { sessionStorage.cr = 1; claimReferral(u); } });


// ---------- Deals tab (cheap products with affiliate links; loaded only when opened, to save Firestore reads) ----------
let DEALS = null, dealCat = "All";
const money = (n) => "Rs. " + Number(n || 0).toLocaleString();
function drawDeals() {
  const box = $("deals"), q = ($("dealQ").value || "").toLowerCase().trim(); box.textContent = "";
  const cats = ["All", ...new Set(DEALS.map((p) => p.category).filter(Boolean))], cb = $("dealCats"); cb.textContent = "";
  cats.forEach((c) => { const b = mk("button", c, c === dealCat ? "on" : ""); b.onclick = () => { dealCat = c; drawDeals(); }; cb.append(b); });
  const list = DEALS.filter((p) => (dealCat === "All" || p.category === dealCat) && (!q || p.title.toLowerCase().includes(q)));
  if (!list.length) return box.append(mk("span", "No products found.", "mut"));
  list.forEach((p) => {
    const row = mk("div"); row.style.cssText = "display:flex;gap:12px;padding:12px 0;border-bottom:1px solid var(--line)";
    if (/^https:\/\//.test(p.imageUrl || "")) { const im = mk("img"); im.src = p.imageUrl; im.alt = ""; im.loading = "lazy"; im.referrerPolicy = "no-referrer"; im.style.cssText = "width:96px;height:96px;object-fit:cover;border-radius:14px;flex:none;background:#f1f1f4"; im.onerror = () => im.remove(); row.append(im); }
    const t = mk("div"); t.style.cssText = "flex:1;min-width:0";
    const name = mk("b", p.title); name.style.cssText = "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:14px;line-height:1.3";
    t.append(name, mk("div", money(p.price) + (p.discountPct ? "  -" + p.discountPct + "%" : ""), "small"));
    const meta = [p.rating ? "★ " + p.rating : "", p.sold ? p.sold + " sold" : ""].filter(Boolean).join(" | "); if (meta) t.append(mk("div", meta, "mut small"));
    if (/^https:\/\//.test(p.link || "")) { const a = mk("a", "Buy on " + (p.store || "Daraz"), "pill"); a.href = p.link; a.target = "_blank"; a.rel = "noopener noreferrer sponsored"; a.style.cssText = "margin-top:8px;color:#fff"; t.append(a); }
    row.append(t); box.append(row);
  });
}
async function loadDeals() {
  if (DEALS) return;
  try {
    const s = await getDocs(query(collection(db, "products"), where("status", "==", "published"), limit(60)));
    DEALS = s.docs.map((d) => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    if (!DEALS.length) { $("deals").textContent = ""; $("deals").append(mk("span", "No products yet.", "mut")); return; }
    $("dealQ").oninput = drawDeals; drawDeals();
  } catch (e) { DEALS = null; $("deals").textContent = "Could not load products."; }
}
document.querySelectorAll('[data-go="deals"]').forEach((b) => b.addEventListener("click", loadDeals));
