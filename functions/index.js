// All money logic lives here. Clients can never write balances, ledger, or reviews.
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore(), FV = admin.firestore.FieldValue, TS = () => FV.serverTimestamp();
const DEF = { referralCommission: 50, minWithdrawal: 50, maxWithdrawal: 2000,
  prices: { monthly: 299, quarterly: 499, yearly: 999 }, maintenance: false, announcement: "" };
const MONTHS = { monthly: 1, quarterly: 3, yearly: 12 };
const O = { cors: true };

const need = (c, m = "Invalid request") => { if (!c) throw new HttpsError("invalid-argument", m); };
const authed = (r) => { if (!r.auth) throw new HttpsError("unauthenticated", "Please login."); return r.auth.uid; };
const adminOnly = async (r) => { authed(r); const s = await db.collection("users").doc(r.auth.uid).get(); if (!s.exists || s.data().role !== "admin") throw new HttpsError("permission-denied", "Admin only."); return r.auth.uid; };
const str = (v, n) => String(v ?? "").replace(/[<>]/g, "").trim().slice(0, n);
const num = (v) => (v === "" || v == null ? NaN : Number(v));
async function settings(t) {
  const ref = db.doc("platformSettings/main"), s = t ? await t.get(ref) : await ref.get();
  return { ...DEF, ...(s.exists ? s.data() : {}), prices: { ...DEF.prices, ...((s.exists && s.data().prices) || {}) } };
}
const notify = (t, uid, title, body) => t.set(db.collection("notifications").doc(), { userId: uid, title, body, read: false, createdAt: TS() });
const log = (t, a, action, ref, extra = {}) => t.set(db.collection("adminLogs").doc(), { adminUid: a, action, ref, ...extra, createdAt: TS() });
// Ledger doc IDs are deterministic and created with create(), so a reward can be credited only once and entries are never overwritten.
function credit(t, uid, amount, type, desc, refId, field) {
  t.create(db.doc(`walletTransactions/${type}_${refId}`), { userId: uid, amount, type, description: desc, referenceId: refId, status: "completed", createdAt: TS() });
  t.update(db.doc("users/" + uid), { availableBalance: FV.increment(amount), totalEarned: FV.increment(amount), [field]: FV.increment(amount) });
}
const norm = (e) => { let [l, d] = String(e).toLowerCase().split("@"); l = l.split("+")[0]; if (d === "gmail.com") l = l.replace(/\./g, ""); return l + "@" + d; };

// ---------- Campaigns ----------
exports.adminSaveCampaign = onCall(O, async (r) => {
  const a = await adminOnly(r), d = r.data || {};
  const f = { title: str(d.title, 100), description: str(d.description, 1000), instructions: str(d.instructions, 2000),
    reward: num(d.reward), budget: num(d.budget), maxParticipants: num(d.maxParticipants || 0), durationSec: num(d.durationSec || 0),
    aspectRatio: str(d.aspectRatio, 5), hashtags: str(d.hashtags, 200), platforms: str(d.platforms, 200),
    thumbnailUrl: str(d.thumbnailUrl, 300), exampleLinks: str(d.exampleLinks, 500), status: str(d.status, 12) };
  need(f.title.length >= 3 && f.description && f.instructions, "Title, description and instructions are required");
  need(Number.isInteger(f.reward) && f.reward > 0, "Reward must be a positive whole number");
  need(Number.isInteger(f.budget) && f.budget >= f.reward, "Budget must be at least the reward");
  need(Number.isInteger(f.maxParticipants) && f.maxParticipants >= 0, "Invalid max participants");
  need(["9:16", "16:9", "1:1"].includes(f.aspectRatio), "Invalid aspect ratio");
  need(["draft", "published", "archived"].includes(f.status), "Invalid status");
  need(!f.thumbnailUrl || f.thumbnailUrl.startsWith("https://"), "Thumbnail must be an https URL");
  const dl = d.deadline ? new Date(d.deadline) : null; need(!dl || !isNaN(dl), "Invalid deadline");
  f.deadline = dl ? admin.firestore.Timestamp.fromDate(dl) : null;
  const ref = d.id ? db.doc("campaigns/" + str(d.id, 60)) : db.collection("campaigns").doc();
  await db.runTransaction(async (t) => {
    const s = await t.get(ref); const was = s.exists ? s.data().status : null;
    if (s.exists) t.update(ref, { ...f, updatedAt: TS() });
    else t.set(ref, { ...f, participants: 0, spent: 0, createdAt: TS() });
    if (f.status === "published" && was !== "published") notify(t, "all", "New campaign", f.title + " — reward NPR " + f.reward);
    log(t, a, s.exists ? "campaign_update" : "campaign_create", ref.id);
  });
  return { id: ref.id };
});

exports.submitVideo = onCall(O, async (r) => {
  const uid = authed(r), cid = str(r.data?.campaignId, 60), url = str(r.data?.url, 300);
  need(/^https:\/\/[^\s]+\.[^\s]+$/.test(url), "Enter a valid https video URL");
  if (!r.auth.token.email_verified) throw new HttpsError("failed-precondition", "Verify your email first.");
  need(!(await settings()).maintenance, "Platform is under maintenance");
  await db.runTransaction(async (t) => {
    const cref = db.doc("campaigns/" + cid), sref = db.doc(`campaignSubmissions/${cid}_${uid}`);
    const [c, s] = await Promise.all([t.get(cref), t.get(sref)]);
    need(c.exists && c.data().status === "published", "Campaign not available");
    const cd = c.data(); need(!cd.deadline || cd.deadline.toMillis() > Date.now(), "Campaign has ended");
    if (s.exists && s.data().status !== "rejected") throw new HttpsError("already-exists", "You already submitted to this campaign.");
    if (!s.exists) { need(!cd.maxParticipants || cd.participants < cd.maxParticipants, "Campaign is full"); t.update(cref, { participants: FV.increment(1) }); }
    t.set(sref, { campaignId: cid, campaignTitle: cd.title, userId: uid, videoUrl: url, reward: cd.reward, status: "pending", feedback: "", createdAt: TS() });
    notify(t, uid, "Submission received", cd.title + " is waiting for review.");
  });
  return { ok: true };
});

exports.reviewSubmission = onCall(O, async (r) => {
  const a = await adminOnly(r), id = str(r.data?.id, 140), d = r.data?.decision, reason = str(r.data?.reason, 300);
  need(["review", "approve", "reject"].includes(d), "Invalid decision"); need(d !== "reject" || reason, "Rejection reason required");
  await db.runTransaction(async (t) => {
    const sref = db.doc("campaignSubmissions/" + id), s = await t.get(sref); need(s.exists, "Submission not found");
    const sd = s.data(); need(sd.status !== "approved", "Already approved");
    const cref = db.doc("campaigns/" + sd.campaignId), c = await t.get(cref);
    if (d === "approve") {
      need((c.data().spent || 0) + sd.reward <= c.data().budget, "Campaign budget exhausted");
      credit(t, sd.userId, sd.reward, "campaign", "Reward: " + sd.campaignTitle, id, "campaignEarnings");
      t.update(cref, { spent: FV.increment(sd.reward) });
    }
    t.update(sref, { status: d === "approve" ? "approved" : d === "reject" ? "rejected" : "under_review", feedback: reason, reviewedBy: a, reviewedAt: TS() });
    if (d !== "review") notify(t, sd.userId, d === "approve" ? "Submission approved" : "Submission rejected", d === "approve" ? "NPR " + sd.reward + " added to your wallet." : reason);
    log(t, a, "submission_" + d, id);
  });
  return { ok: true };
});

// ---------- Referrals ----------
exports.claimReferral = onCall(O, async (r) => {
  const uid = authed(r), u = (await db.doc("users/" + uid).get()).data();
  if (!u?.referredByCode) return { ok: false };
  const q = await db.collection("users").where("referralCode", "==", u.referredByCode).limit(1).get();
  if (q.empty || q.docs[0].id === uid) return { ok: false };
  const ref = q.docs[0], flags = [];
  if (norm(ref.data().email) === norm(u.email)) flags.push("same_email");
  try { await db.doc("referrals/" + uid).create({ referrerUid: ref.id, referredUid: uid, referredEmail: u.email, code: u.referredByCode, flags, status: "pending", createdAt: TS() }); }
  catch (e) { if (e.code !== 6) throw e; } // 6 = already exists (one referral per new user)
  return { ok: true };
});

// Qualification rule: referred email verified + account at least 24h old + referrer has an ACTIVE, unexpired Blue Tick + no fraud flags.
exports.reviewReferral = onCall(O, async (r) => {
  const a = await adminOnly(r), id = str(r.data?.id, 60), d = r.data?.decision, reason = str(r.data?.reason, 300);
  need(["approve", "reject"].includes(d), "Invalid decision"); need(d !== "reject" || reason, "Rejection reason required");
  const verified = (await admin.auth().getUser(id)).emailVerified;
  await db.runTransaction(async (t) => {
    const rref = db.doc("referrals/" + id), s = await t.get(rref); need(s.exists, "Referral not found");
    const rd = s.data(); need(rd.status === "pending", "Already reviewed");
    const ru = await t.get(db.doc("users/" + rd.referrerUid));
    if (d === "approve") {
      const S = await settings(t), u = ru.data();
      need(verified, "Referred user has not verified email");
      need(Date.now() - rd.createdAt.toMillis() >= 864e5, "Referral must be at least 24 hours old");
      need(!(rd.flags || []).length, "Fraud flags present. Reject instead.");
      need(u.blueTick && u.membershipExpiresAt && u.membershipExpiresAt.toMillis() > Date.now(), "Referrer has no active Blue Tick");
      credit(t, rd.referrerUid, S.referralCommission, "referral", "Referral commission", id, "referralEarnings");
    }
    t.update(rref, { status: d === "approve" ? "approved" : "rejected", reason, reviewedBy: a, reviewedAt: TS() });
    notify(t, rd.referrerUid, d === "approve" ? "Referral approved" : "Referral rejected", d === "approve" ? "Commission added to your wallet." : reason);
    log(t, a, "referral_" + d, id);
  });
  return { ok: true };
});

// ---------- Blue Tick membership (paid premium badge, NOT identity verification) ----------
exports.requestMembership = onCall(O, async (r) => {
  const uid = authed(r), plan = str(r.data?.plan, 10), pref = str(r.data?.paymentRef, 80);
  need(MONTHS[plan], "Choose a plan"); need(pref.length >= 4, "Enter your payment reference");
  const S = await settings(); need(!S.maintenance, "Platform is under maintenance");
  const open = await db.collection("memberships").where("userId", "==", uid).where("status", "==", "pending").limit(1).get();
  need(open.empty, "You already have a pending request");
  await db.collection("memberships").add({ userId: uid, plan, price: S.prices[plan], paymentRef: pref, status: "pending", paymentVerified: false, createdAt: TS() });
  return { ok: true };
});

exports.reviewMembership = onCall(O, async (r) => {
  const a = await adminOnly(r), id = str(r.data?.id, 60), d = r.data?.decision, reason = str(r.data?.reason, 300);
  need(["approve", "reject", "suspend"].includes(d), "Invalid decision");
  await db.runTransaction(async (t) => {
    const mref = db.doc("memberships/" + id), m = await t.get(mref); need(m.exists, "Not found");
    const md = m.data(), uref = db.doc("users/" + md.userId), u = await t.get(uref);
    if (d === "approve") {
      need(md.status === "pending", "Only pending requests can be activated");
      const cur = u.data().membershipExpiresAt?.toMillis() || 0, start = new Date(Math.max(Date.now(), cur));
      const exp = new Date(start); exp.setMonth(exp.getMonth() + MONTHS[md.plan]); // renewal extends the current expiry
      const ts = admin.firestore.Timestamp.fromDate(exp);
      t.update(mref, { status: "active", paymentVerified: true, verifiedBy: a, expiresAt: ts, reviewedAt: TS() });
      t.update(uref, { blueTick: true, membershipStatus: "active", membershipExpiresAt: ts });
      notify(t, md.userId, "Blue Tick activated", "Your membership is active until " + exp.toDateString());
    } else if (d === "reject") {
      need(md.status === "pending", "Only pending requests can be rejected"); need(reason, "Reason required");
      t.update(mref, { status: "rejected", reason, reviewedAt: TS() }); notify(t, md.userId, "Membership rejected", reason);
    } else {
      need(md.status === "active", "Only active memberships can be suspended");
      t.update(mref, { status: "suspended", reason, reviewedAt: TS() });
      t.update(uref, { blueTick: false, membershipStatus: "suspended" }); notify(t, md.userId, "Membership suspended", reason || "Contact support.");
    }
    log(t, a, "membership_" + d, id);
  });
  return { ok: true };
});

exports.expireMemberships = onSchedule("every 24 hours", async () => {
  const s = await db.collection("users").where("blueTick", "==", true).where("membershipExpiresAt", "<=", admin.firestore.Timestamp.now()).limit(400).get();
  const b = db.batch();
  s.docs.forEach((x) => { b.update(x.ref, { blueTick: false, membershipStatus: "expired" });
    b.set(db.collection("notifications").doc(), { userId: x.id, title: "Membership expired", body: "Renew Blue Tick to use the referral program.", read: false, createdAt: TS() }); });
  await b.commit();
});

// ---------- Withdrawals (manual payout; "paid" only after admin records a real payment reference) ----------
exports.requestWithdrawal = onCall(O, async (r) => {
  const uid = authed(r), amt = num(r.data?.amount), method = str(r.data?.method, 10), name = str(r.data?.holderName, 60), acc = str(r.data?.accountId, 60);
  need(Number.isInteger(amt), "Amount must be a whole number"); need(["esewa", "khalti", "bank"].includes(method), "Choose a payment method");
  need(name && acc, "Fill all fields"); need(r.data?.confirm === true, "Please confirm your details");
  return db.runTransaction(async (t) => {
    const S = await settings(t); need(!S.maintenance, "Platform is under maintenance");
    need(amt >= S.minWithdrawal && amt <= S.maxWithdrawal, `Amount must be NPR ${S.minWithdrawal} to ${S.maxWithdrawal}`);
    const uref = db.doc("users/" + uid), u = (await t.get(uref)).data();
    need(!u.openWithdrawal, "You already have an open withdrawal request"); need(u.availableBalance >= amt, "Insufficient balance");
    const w = db.collection("withdrawals").doc();
    t.update(uref, { availableBalance: FV.increment(-amt), pendingBalance: FV.increment(amt), openWithdrawal: true });
    t.set(w, { userId: uid, amount: amt, method, holderName: name, accountId: acc, status: "pending", createdAt: TS() });
    t.create(db.doc("walletTransactions/withdrawal_hold_" + w.id), { userId: uid, amount: -amt, type: "withdrawal_hold", description: "Funds locked for withdrawal", referenceId: w.id, status: "completed", createdAt: TS() });
    notify(t, uid, "Withdrawal submitted", "NPR " + amt + " is pending review.");
    return { id: w.id };
  });
});

exports.reviewWithdrawal = onCall(O, async (r) => {
  const a = await adminOnly(r), id = str(r.data?.id, 60), act = r.data?.action, reason = str(r.data?.reason, 300), pref = str(r.data?.paymentRef, 100);
  need(["processing", "paid", "rejected"].includes(act), "Invalid action");
  need(act !== "rejected" || reason, "Rejection reason required"); need(act !== "paid" || pref, "Payment reference required before marking paid");
  await db.runTransaction(async (t) => {
    const wref = db.doc("withdrawals/" + id), w = await t.get(wref); need(w.exists, "Not found");
    const wd = w.data(); need(["pending", "processing"].includes(wd.status), "Request is already closed");
    need(!(act === "processing" && wd.status === "processing"), "Already processing");
    const uref = db.doc("users/" + wd.userId);
    if (act === "processing") t.update(wref, { status: "processing", reviewedBy: a, reviewedAt: TS() });
    if (act === "rejected") {
      t.update(uref, { availableBalance: FV.increment(wd.amount), pendingBalance: FV.increment(-wd.amount), openWithdrawal: false });
      t.create(db.doc("walletTransactions/withdrawal_refund_" + id), { userId: wd.userId, amount: wd.amount, type: "withdrawal_refund", description: "Withdrawal rejected: funds restored", referenceId: id, status: "completed", createdAt: TS() });
      t.update(wref, { status: "rejected", reason, reviewedBy: a, reviewedAt: TS() }); notify(t, wd.userId, "Withdrawal rejected", reason);
    }
    if (act === "paid") {
      t.update(uref, { pendingBalance: FV.increment(-wd.amount), openWithdrawal: false });
      t.create(db.doc("walletTransactions/withdrawal_paid_" + id), { userId: wd.userId, amount: 0, type: "withdrawal_paid", description: `Paid NPR ${wd.amount} via ${wd.method}, ref ${pref}`, referenceId: id, status: "completed", createdAt: TS() });
      t.update(wref, { status: "paid", paymentRef: pref, reviewedBy: a, paidAt: TS() }); notify(t, wd.userId, "Withdrawal paid", "NPR " + wd.amount + " sent. Ref: " + pref);
    }
    log(t, a, "withdrawal_" + act, id);
  });
  return { ok: true };
});

// ---------- Settings ----------
exports.adminSaveSettings = onCall(O, async (r) => {
  const a = await adminOnly(r), d = r.data || {};
  const s = { referralCommission: num(d.referralCommission), minWithdrawal: num(d.minWithdrawal), maxWithdrawal: num(d.maxWithdrawal),
    prices: { monthly: num(d.prices?.monthly), quarterly: num(d.prices?.quarterly), yearly: num(d.prices?.yearly) },
    maintenance: d.maintenance === true, announcement: str(d.announcement, 300) };
  for (const v of [s.referralCommission, s.minWithdrawal, s.maxWithdrawal, ...Object.values(s.prices)]) need(Number.isInteger(v) && v >= 1 && v <= 100000, "Amounts must be whole numbers from 1 to 100000");
  need(s.maxWithdrawal >= s.minWithdrawal, "Max withdrawal must be at least the minimum");
  const b = db.batch(); b.set(db.doc("platformSettings/main"), { ...s, updatedAt: TS() }, { merge: true });
  b.set(db.collection("adminLogs").doc(), { adminUid: a, action: "settings_update", ref: "main", createdAt: TS() }); await b.commit();
  return { ok: true };
});
