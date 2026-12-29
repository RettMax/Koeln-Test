// Ein Dokument je Konto in "users" (siehe DATENMODELL.md). Die Rechte prüft firestore.rules.
import { doc, getDoc, updateDoc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";

export const RIGHTS = {
  addAdmins: "Admin-Rechte vergeben",
  lockUsers: "Konten sperren",
  deleteEntries: "Einträge löschen",
  approveEntries: "Neue Einträge freigeben",
  approveChanges: "Riskante Änderungen freigeben",
  handleReports: "Meldungen bearbeiten"
};
export const hasRights = (account) => Object.values(account?.rights ?? {}).includes(true);

// Konto und Namensreservierung werden gemeinsam geschrieben. "old" ist ein Konto aus dem alten Aufbau.
export async function createAccount(db, user, username, old = null) {
  const legacy = async (kind) => (await getDoc(doc(db, kind, user.uid))).exists();
  const [admin, locked, trusted] = await Promise.all(["admins", "banned", "trusted"].map(legacy));
  const batch = writeBatch(db);
  batch.set(doc(db, "users", user.uid), {
    username,
    email: user.email,
    createdAt: old?.createdAt ?? serverTimestamp(),
    lastLoginAt: serverTimestamp(),
    locked, lockedAt: null, lockedBy: "", lockReason: "",
    trusted,
    entries: [],
    rights: Object.fromEntries(Object.keys(RIGHTS).map((right) => [right, admin]))
  });
  batch.set(doc(db, "users", "_namen"), { [username.toLowerCase()]: user.uid }, { merge: true });
  try {
    await batch.commit();
  } catch (error) {
    // Ein vergebener Name ist der übliche Grund für eine Ablehnung.
    throw error.code === "permission-denied" ? { code: "rettmax/name-taken" } : error;
  }
}

// Liefert das eigene Konto oder null, wenn noch kein Benutzername gewählt wurde.
export async function loadAccount(db, user) {
  const ref = doc(db, "users", user.uid);
  let snapshot = await getDoc(ref);
  if (!snapshot.exists()) return null;
  if (!snapshot.data().rights) {
    await createAccount(db, user, snapshot.data().username, snapshot.data());
    snapshot = await getDoc(ref);
  }
  return snapshot.data();
}

export const touchAccount = (db, user) =>
  updateDoc(doc(db, "users", user.uid), { lastLoginAt: serverTimestamp() }).catch(console.error);
