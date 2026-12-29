// Gemeinsames für Einträge: Daten aus Firestore prüfen und neue Einträge speichern.
import { collection, doc, getDoc, writeBatch, serverTimestamp, Timestamp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";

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
  return {
    id, type: text(d.type), name: text(d.name), district: text(d.district), note: text(d.note), phone: text(d.phone),
    address: [text(d.address), text(d.city)].filter(Boolean).join(", "), entrances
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
