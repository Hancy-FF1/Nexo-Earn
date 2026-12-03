import { auth, db, call } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, query, where, limit, getDocs, getDoc, doc, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
const $ = (id) => document.getElementById(id);
const say = (t, ok) => { $("msg").textContent = t; $("msg").className = "msg " + (ok ? "ok" : "err"); scrollTo(0, 0); };
const mk = (tag, txt, cls) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };
const day = (t) => (t?.seconds ? new Date(t.seconds * 1000).toLocaleDateString() : "");
const sep = (w) => { w.style.cssText = "padding:10px 0;border-bottom:1px solid var(--line)"; return w; };
async function run(fn, data, ok) { try { await call(fn, data); say(ok, true); load(); } catch (e) { say(e.message); } }

async function load() {
  const uid = auth.currentUser.uid;
  const ss = await getDoc(doc(db, "platformSettings", "main"));
  const S = { prices: { monthly: 299, quarterly: 499, yearly: 999 }, ...(ss.exists() ? ss.data() : {}) };
  const ia = $("invAmt"); if (ia) ia.textContent = S.referralCommission ?? 50;
  $("ann").textContent = S.announcement || ""; $("ann").classList.toggle("hide", !S.announcement);
  const Q = (c, f, v) => getDocs(query(collection(db, c), where(f, "==", v)));
  const [cs, subs, mems, ns, us] = await Promise.all([Q("campaigns", "status", "published"), Q("campaignSubmissions", "userId", uid), Q("memberships", "userId", uid),
    getDocs(query(collection(db, "notifications"), where("userId", "in", [uid, "all"]), limit(30))), getDoc(doc(db, "users", uid))]);

  const mine = {}; subs.docs.forEach((d) => (mine[d.data().campaignId] = d.data()));
  const cb = $("camps"); cb.textContent = ""; if (cs.empty) cb.append(mk("span", "No active campaigns right now.", "mut"));
  cs.docs.forEach((d) => {
    const c = d.data(), m = mine[d.id], w = sep(mk("div"));
    w.append(mk("b", c.title + " · NPR " + c.reward), mk("p", c.description, "mut small"), mk("p", c.instructions, "small"),
      mk("p", [c.aspectRatio, c.durationSec ? c.durationSec + "s" : "", c.hashtags, c.platforms, c.deadline ? "Deadline " + day(c.deadline) : ""].filter(Boolean).join(" · "), "mut small"));
    if (m && m.status !== "rejected") w.append(mk("p", "Your submission: " + m.status + (m.feedback ? " — " + m.feedback : ""), "small"));
    else {
      if (m) w.append(mk("p", "Rejected: " + m.feedback + ". You may resubmit.", "small"));
      const i = mk("input"); i.placeholder = "Public video URL (https://…)"; const b = mk("button", "Submit video", "btn");
      b.onclick = () => run("submitVideo", { campaignId: d.id, url: i.value }, "Submitted for review."); w.append(i, b);
    }
    cb.append(w);
  });

  const mb = $("memb"); mb.textContent = ""; const u = us.data();
  mb.append(mk("p", u.membershipStatus === "active" && u.membershipExpiresAt ? "Active until " + day(u.membershipExpiresAt) : "Status: " + u.membershipStatus, "small"));
  mb.append(mk("p", "Blue Tick is a paid premium badge. It does not verify your identity. Pay via eSewa/Khalti as instructed by admin, then enter the payment reference. Admin activates it after confirming payment.", "mut small"));
  const sel = mk("select"); [["monthly", "Monthly (1 month)"], ["quarterly", "Quarterly (3 months)"], ["yearly", "Yearly (1 year)"]].forEach(([k, l]) => { const o = mk("option", l + " — NPR " + S.prices[k]); o.value = k; sel.append(o); });
  const pr = mk("input"); pr.placeholder = "Payment reference / transaction ID"; const rb = mk("button", u.blueTick ? "Request renewal" : "Request membership", "btn");
  rb.onclick = () => run("requestMembership", { plan: sel.value, paymentRef: pr.value }, "Request sent. Admin will verify payment.");
  const qr = mk("img"); qr.src = "esewa-qr.png"; qr.alt = "eSewa QR"; qr.style.cssText = "max-width:240px;width:100%;border-radius:12px;display:block;margin:8px 0";
  qr.onerror = () => qr.remove();
  mb.append(mk("p", "Scan with eSewa, pay the exact plan amount, then enter the transaction ID below.", "small"), qr, sel, pr, rb);
  mems.docs.map((d) => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)).slice(0, 5)
    .forEach((m) => mb.append(sep(mk("div", m.plan + " · NPR " + m.price + " · " + m.status + (m.reason ? " — " + m.reason : ""), "small"))));

  const nb = $("nts"); if (!ns.empty) nb.textContent = "";
  ns.docs.sort((a, b) => (b.data().createdAt?.seconds || 0) - (a.data().createdAt?.seconds || 0)).forEach((d) => {
    const n = d.data(), w = sep(mk("div")); w.append(mk(n.read === false ? "b" : "span", n.title + " "), mk("span", n.body, "mut small"));
    if (n.read === false && n.userId === uid) w.onclick = () => updateDoc(d.ref, { read: true }).then(() => (w.firstChild.style.fontWeight = "normal")); nb.append(w);
  });
}
$("wb").onclick = () => run("requestWithdrawal", { amount: $("wa").value, method: $("wm").value, holderName: $("wn").value, accountId: $("wi").value, confirm: $("wc").checked }, "Withdrawal requested. Funds are locked until reviewed.");
onAuthStateChanged(auth, (u) => { if (!u) return; load().catch((e) => say(e.message));
  if (u.emailVerified && !sessionStorage.cr) { sessionStorage.cr = 1; call("claimReferral").catch(() => {}); } });
