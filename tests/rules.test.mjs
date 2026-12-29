import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, getDocs, query, orderBy, serverTimestamp as now } from "firebase/firestore";

let env;
const base = {
  type: "krankenhaus", name: "Testklinik", altNames: [], address: "Weg 1", city: "Köln",
  district: "", phone: "", note: "", source: "",
  entrances: [{ id: "zna", label: "ZNA", lat: 50.9, lon: 6.9, hint: "", specialties: [] }]
};
const stored = (extra = {}) =>
  ({ ...base, status: "approved", authorUid: "autor", rev: 0, lastChangeId: "", underReview: false, ...extra });
const moved = [{ ...base.entrances[0], lat: 51.0 }];
const db = (uid, verified = true) =>
  env.authenticatedContext(uid, { email: uid + "@test.de", email_verified: verified }).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-rettmax",
    firestore: { rules: readFileSync("firestore.rules", "utf8") }
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const d = c.firestore();
    await setDoc(doc(d, "admins/admin"), {});
    await setDoc(doc(d, "trusted/autor"), {});
    await setDoc(doc(d, "facilities/a"), stored());
  });
});

const submit = (uid, extra = {}) => ({ ...stored({ status: "submitted", authorUid: uid }), createdAt: now(), ...extra });
function propose(d, uid, cid, patch, previous, status = "pending") {
  return setDoc(doc(d, "facilities/a/changes", cid),
    { patch, previous, status, authorUid: uid, createdAt: now(), baseRev: 0 });
}
function approve(d, uid, cid, patch) {
  const b = writeBatch(d);
  b.update(doc(d, "facilities/a"), { ...patch, lastChangeId: cid, rev: 1 });
  b.update(doc(d, "facilities/a/changes", cid), { status: "approved", decidedBy: uid, decidedAt: now() });
  return b.commit();
}
function safe(d, uid, patch, previous) {
  const b = writeBatch(d);
  b.update(doc(d, "facilities/a"), { ...patch, lastChangeId: "s1" });
  b.set(doc(d, "facilities/a/changes/s1"),
    { patch, previous, status: "applied", authorUid: uid, createdAt: now(), baseRev: 0 });
  return b.commit();
}

test("Anlegen: nur bestätigt und nur als eingereicht", async () => {
  await assertSucceeds(setDoc(doc(db("u1"), "facilities/n"), submit("u1")));
  await assertFails(setDoc(doc(db("u2", false), "facilities/m"), submit("u2")));
  await assertFails(setDoc(doc(db("u1"), "facilities/o"), submit("u1", { status: "approved" })));
});
test("Eingereichtes ist für Gäste unsichtbar, Admin gibt frei", async () => {
  await setDoc(doc(db("u1"), "facilities/n"), submit("u1"));
  const guest = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(guest, "facilities/n")));
  await assertSucceeds(getDoc(doc(guest, "facilities/a")));
  await assertFails(updateDoc(doc(db("u1"), "facilities/n"), { status: "approved" }));
  await assertSucceeds(updateDoc(doc(db("admin"), "facilities/n"), { status: "approved", verifiedAt: now() }));
});
test("Harmlose Änderung sofort, aber nur mit Verlauf", async () => {
  await assertFails(updateDoc(doc(db("u1"), "facilities/a"), { phone: "1" }));
  await assertSucceeds(safe(db("u1"), "u1", { phone: "1" }, { phone: "" }));
});
test("Verlauf darf den alten Stand nicht fälschen", async () => {
  await assertFails(safe(db("u1"), "u1", { phone: "1" }, { phone: "999" }));
});
test("Riskantes nicht direkt und nicht als harmlos", async () => {
  await assertFails(updateDoc(doc(db("u1"), "facilities/a"), { entrances: moved }));
  await assertFails(safe(db("u1"), "u1", { entrances: moved }, { entrances: base.entrances }));
});
test("Bestätigter Autor gibt fremde Änderung frei", async () => {
  await assertSucceeds(propose(db("u1"), "u1", "c1", { entrances: moved }, { entrances: base.entrances }));
  await assertFails(approve(db("u2"), "u2", "c1", { entrances: moved }));
  await assertSucceeds(approve(db("autor"), "autor", "c1", { entrances: moved }));
});
test("Niemand gibt die eigene Änderung frei", async () => {
  for (const uid of ["autor", "admin"]) {
    await propose(db(uid), uid, "c-" + uid, { address: "Neu" }, { address: "Weg 1" });
    await assertFails(approve(db(uid), uid, "c-" + uid, { address: "Neu" }));
  }
});
test("Unbestätigter Autor darf nicht freigeben", async () => {
  await env.withSecurityRulesDisabled((c) => deleteDoc(doc(c.firestore(), "trusted/autor")));
  await propose(db("u1"), "u1", "c1", { address: "Neu" }, { address: "Weg 1" });
  await assertFails(approve(db("autor"), "autor", "c1", { address: "Neu" }));
});
test("Freigabe kann keine anderen Werte einschmuggeln", async () => {
  await propose(db("u1"), "u1", "c1", { address: "Neu" }, { address: "Weg 1" });
  await assertFails(approve(db("admin"), "admin", "c1", { address: "Anders" }));
  await assertFails(approve(db("admin"), "admin", "c1", { address: "Neu", entrances: moved }));
});
test("Veralteter Vorschlag überschreibt nichts", async () => {
  await propose(db("u1"), "u1", "c1", { address: "Eins" }, { address: "Weg 1" });
  await propose(db("u2"), "u2", "c2", { address: "Zwei" }, { address: "Weg 1" });
  await approve(db("admin"), "admin", "c1", { address: "Eins" });
  await assertFails(approve(db("admin"), "admin", "c2", { address: "Zwei" }));
});
test("Löschen nur vor der Freigabe", async () => {
  await assertFails(deleteDoc(doc(db("autor"), "facilities/a")));
  await assertFails(deleteDoc(doc(db("admin"), "facilities/a")));
  await setDoc(doc(db("u1"), "facilities/n"), submit("u1"));
  await assertFails(deleteDoc(doc(db("u2"), "facilities/n")));
  await assertSucceeds(deleteDoc(doc(db("u1"), "facilities/n")));
});
test("Melden und Prüfhinweis; niemand macht sich zum Admin", async () => {
  const report = { facilityId: "a", facilityName: "Testklinik", reason: "zufahrt", text: "", authorUid: "u1", status: "open", createdAt: now() };
  await assertSucceeds(setDoc(doc(db("u1"), "reports/r"), report));
  await assertFails(getDoc(doc(db("u1"), "reports/r")));
  await assertSucceeds(updateDoc(doc(db("u1"), "facilities/a"), { underReview: true }));
  await assertFails(updateDoc(doc(db("u1"), "facilities/a"), { underReview: false }));
  await assertFails(setDoc(doc(db("u1"), "admins/u1"), {}));
  await assertFails(setDoc(doc(db("u1"), "trusted/u1"), {}));
});
test("Meldungen: nur Admins lesen und erledigen", async () => {
  const report = { facilityId: "noch-nicht-importiert", facilityName: "X", reason: "sonstiges", text: "",
    authorUid: "u1", status: "open", createdAt: now() };
  await assertFails(setDoc(doc(db("u2", false), "reports/x"), { ...report, authorUid: "u2" }));
  await assertSucceeds(setDoc(doc(db("u1"), "reports/x"), report));
  const list = (d) => getDocs(query(collection(d, "reports"), orderBy("createdAt", "desc")));
  await assertFails(list(db("u1")));
  await assertSucceeds(list(db("admin")));
  await assertFails(updateDoc(doc(db("u1"), "reports/x"), { status: "done" }));
  await assertSucceeds(updateDoc(doc(db("admin"), "reports/x"), { status: "done" }));
});
