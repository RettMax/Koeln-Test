// Gemeinsames für Einträge: Daten aus Firestore prüfen und neue Einträge speichern.
import { collection, doc, getDoc, setDoc, updateDoc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";

export const TYPES = { krankenhaus: "Krankenhaus", wache: "Feuer-/Rettungswache", dialyse: "Dialysezentrum", weitere: "Weiteres Ziel" };
export const WEEKLY_LIMIT = 5;
const text = (v) => (typeof v === "string" ? v : "");

// Die Regeln prüfen den Inhalt der Zufahrten nicht: Unbrauchbares hier aussortieren.
export function clean(id, d) {
  const entrances = (Array.isArray(d.entrances) ? d.entrances : [])
    .filter((e) => e && Number.isFinite(e.lat) && Number.isFinite(e.lon))
    .map((e, i) => ({
      id: text(e.id) || "e" + i, label: text(e.label) || "Zufahrt", lat: e.lat, lon: e.lon,
      hint: text(e.hint), address: text(e.address),
      specialties: (Array.isArray(e.specialties) ? e.specialties : []).filter((s) => typeof s === "string")
    }));
  if (!entrances.length) return null;
  const address = text(d.address);
  return {
    id, live: true, type: text(d.type), name: text(d.name), district: text(d.district), note: text(d.note), phone: text(d.phone),
    address: address.includes(text(d.city)) ? address : [address, text(d.city)].filter(Boolean).join(", "), entrances
  };
}

// Eintrag und Wochenzähler werden gemeinsam geschrieben (siehe firestore.rules).
export async function submitEntry(db, user, account, data) {
  const ref = doc(collection(db, "facilities"));
  const batch = writeBatch(db);
  batch.set(ref, {
    ...data, status: "submitted", authorUid: user.uid, createdAt: serverTimestamp(),
    rev: 0, lastChangeId: "", underReview: false
  });
  if (!account.rights.approveEntries) {
    const fresh = (await getDoc(doc(db, "users", user.uid))).data();
    const running = fresh.weekStart && Date.now() - fresh.weekStart.toMillis() < 7 * 864e5;
    if (running && fresh.weekCount >= WEEKLY_LIMIT) throw { code: "rettmax/limit" };
    batch.update(doc(db, "users", user.uid), {
      weekStart: running ? fresh.weekStart : serverTimestamp(),
      weekCount: running ? fresh.weekCount + 1 : 1,
      lastSubmission: ref.id
    });
  }
  await batch.commit();
}

// Vergleich unabhängig von der Reihenfolge der Felder und von fehlenden leeren Werten.
const canonical = (v) => JSON.stringify(v, (key, value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().filter((k) => value[k] !== "").map((k) => [k, value[k]]))
    : value);

export const SAFE_FIELDS = ["phone", "note", "district", "altNames"];
export function changedFields(before, after) {
  return Object.keys(after).filter((key) => canonical(before[key]) !== canonical(after[key]));
}

// Speichert eine Bearbeitung. Admins direkt, sonst: Harmloses sofort, Riskantes als Vorschlag.
export async function saveEdit(db, user, account, id, before, after, reason) {
  // Die Quelle beschreibt die Änderung und zählt allein nicht als Änderung.
  const { source, ...content } = after;
  const changed = changedFields(before, content);
  if (!changed.length) return "nothing";
  const ref = doc(db, "facilities", id);
  const pick = (source, keys) => Object.fromEntries(keys.map((k) => [k, source[k]]));
  if (account.rights.approveChanges) {
    await updateDoc(ref, { ...pick(after, changed), source, rev: before.rev + 1, editedBy: user.uid, editedAt: serverTimestamp(), editReason: reason });
    return "saved";
  }
  const safe = changed.filter((k) => SAFE_FIELDS.includes(k));
  const risky = changed.filter((k) => !SAFE_FIELDS.includes(k));
  const change = (keys, state) => ({
    patch: pick(after, keys), previous: pick(before, keys), status: state,
    authorUid: user.uid, createdAt: serverTimestamp(), baseRev: before.rev, reason, source
  });
  if (safe.length) {
    const changeRef = doc(collection(db, "facilities", id, "changes"));
    const batch = writeBatch(db);
    batch.update(ref, { ...pick(after, safe), lastChangeId: changeRef.id });
    batch.set(changeRef, change(safe, "applied"));
    await batch.commit();
  }
  if (!risky.length) return safe.length ? "saved" : "nothing";
  await setDoc(doc(collection(db, "facilities", id, "changes")), change(risky, "pending"));
  return "pending";
}
