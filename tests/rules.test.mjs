import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, getDocs, query, orderBy, where, collectionGroup, serverTimestamp as now } from "firebase/firestore";

let env;
const rights = (value) => Object.fromEntries(["addAdmins", "lockUsers", "deleteEntries", "approveEntries",
  "approveChanges", "handleReports"].map((r) => [r, value]));
const account = (uid, extra = {}) => ({ username: "name_" + uid, email: uid + "@test.de", createdAt: new Date(0),
  lastLoginAt: new Date(0), locked: false, lockedAt: null, lockedBy: "", lockReason: "", trusted: false,
  entries: [], rights: rights(false), ...extra });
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
    await setDoc(doc(d, "users/admin"), account("admin", { rights: rights(true) }));
    await setDoc(doc(d, "users/autor"), account("autor", { trusted: true }));
    for (const uid of ["u1", "u2"]) await setDoc(doc(d, "users/" + uid), account(uid));
    await setDoc(doc(d, "facilities/a"), stored());
  });
});

// Anlegen samt Wochenzähler, so wie die Website schreibt.
function create(uid, id, counter = {}) {
  const d = db(uid);
  const b = writeBatch(d);
  b.set(doc(d, "facilities/" + id), submit(uid));
  b.update(doc(d, "users/" + uid), { weekStart: now(), weekCount: 1, lastSubmission: id, ...counter });
  return b.commit();
}
const submit = (uid, extra = {}) => ({ ...stored({ status: "submitted", authorUid: uid }), createdAt: now(), ...extra });
function propose(d, uid, cid, patch, previous, status = "pending") {
  return setDoc(doc(d, "facilities/a/changes", cid),
    { patch, previous, status, authorUid: uid, createdAt: now(), baseRev: 0, reason: "Testgrund", source: "Testquelle" });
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
    { patch, previous, status: "applied", authorUid: uid, createdAt: now(), baseRev: 0, reason: "Testgrund", source: "Testquelle" });
  return b.commit();
}

test("Anlegen: nur bestätigt und nur als eingereicht", async () => {
  await assertSucceeds(create("u1", "n"));
  await assertFails(setDoc(doc(db("u2", false), "facilities/m"), submit("u2")));
  await assertFails(setDoc(doc(db("u1"), "facilities/o"), submit("u1", { status: "approved" })));
});
test("Eingereichtes ist für Gäste unsichtbar, Admin gibt frei", async () => {
  await create("u1", "n");
  const guest = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(guest, "facilities/n")));
  await assertSucceeds(getDoc(doc(guest, "facilities/a")));
  await assertFails(updateDoc(doc(db("u1"), "facilities/n"), { status: "approved" }));
  const publish = { status: "approved", verifiedAt: now() };
  await assertFails(updateDoc(doc(db("admin"), "facilities/n"), publish));
  const admin = db("admin");
  const batch = writeBatch(admin);
  batch.update(doc(admin, "facilities/n"), publish);
  batch.update(doc(admin, "users/u1"), { entries: ["n"] });
  await assertSucceeds(batch.commit());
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
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), "users/autor"), { trusted: false }));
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
test("Löschen: Autor nur vor der Freigabe, Admin mit deleteEntries immer", async () => {
  await assertFails(deleteDoc(doc(db("autor"), "facilities/a")));
  await assertSucceeds(deleteDoc(doc(db("admin"), "facilities/a")));
  await create("u1", "n");
  await assertFails(deleteDoc(doc(db("u2"), "facilities/n")));
  await assertSucceeds(deleteDoc(doc(db("u1"), "facilities/n")));
});
test("Melden und Prüfhinweis; niemand macht sich zum Admin", async () => {
  const report = { facilityId: "a", facilityName: "Testklinik", reason: "zufahrt", text: "", authorUid: "u1", status: "open", createdAt: now() };
  await assertSucceeds(setDoc(doc(db("u1"), "reports/r"), report));
  await assertFails(getDoc(doc(db("u1"), "reports/r")));
  await assertSucceeds(updateDoc(doc(db("u1"), "facilities/a"), { underReview: true }));
  await assertFails(updateDoc(doc(db("u1"), "facilities/a"), { underReview: false }));
  await assertFails(updateDoc(doc(db("u1"), "users/u1"), { rights: rights(true) }));
  await assertFails(updateDoc(doc(db("u1"), "users/u1"), { trusted: true }));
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

const register = (d, uid, username, extra = {}) => {
  const b = writeBatch(d);
  b.set(doc(d, "users/" + uid), account(uid, { username, createdAt: now(), lastLoginAt: now(), ...extra }));
  b.set(doc(d, "users/_namen"), { [username.toLowerCase()]: uid }, { merge: true });
  return b.commit();
};
const report = (uid) => ({ facilityId: "a", facilityName: "Testklinik", reason: "zufahrt", text: "",
  authorUid: uid, status: "open", createdAt: now() });
const seed = (path, data) => env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), path), data));

test("Registrieren: Name eindeutig, keine Rechte für sich selbst", async () => {
  await assertFails(register(db("neu"), "neu", "a b"));
  await assertFails(register(db("neu"), "neu", "Max", { rights: rights(true) }));
  await assertFails(register(db("neu"), "neu", "Max", { locked: true }));
  await assertFails(setDoc(doc(db("neu"), "users/_namen"), { max: "neu" }));
  await assertSucceeds(register(db("neu", false), "neu", "Max.M"));
  await assertFails(register(db("zwei"), "zwei", "MAX.M"));
  await assertSucceeds(register(db("zwei"), "zwei", "Erika"));
  await assertFails(setDoc(doc(db("zwei"), "users/_namen"), { zweitname: "zwei" }, { merge: true }));
  await assertFails(updateDoc(doc(db("neu"), "users/neu"), { username: "Neu" }));
  await assertSucceeds(updateDoc(doc(db("neu"), "users/neu"), { lastLoginAt: now() }));
  await assertFails(getDoc(doc(db("u1"), "users/neu")));
  await assertFails(getDoc(doc(db("u1"), "users/_namen")));
  await assertSucceeds(getDocs(query(collection(db("admin"), "users"), orderBy("username"))));
});
test("Alte Konten werden ergänzt, ein altes Admin-Dokument gibt alle Rechte", async () => {
  await seed("users/alt", { username: "Alt", createdAt: new Date(0) });
  await seed("admins/alt", {});
  await assertFails(register(db("alt"), "alt", "Alt", { createdAt: new Date(0) }));
  await assertSucceeds(register(db("alt"), "alt", "Alt", { createdAt: new Date(0), rights: rights(true) }));
});
test("Ohne Konto kein Schreiben", async () => {
  await assertFails(setDoc(doc(db("ohne"), "reports/o"), report("ohne")));
  await assertFails(setDoc(doc(db("ohne"), "facilities/o"), submit("ohne")));
});
test("Sperren: nur mit lockUsers, Admins sind nicht sperrbar", async () => {
  const lock = (by) => ({ locked: true, lockedBy: by, lockedAt: now(), lockReason: "Spam" });
  await assertFails(updateDoc(doc(db("u1"), "users/u2"), lock("u1")));
  await seed("users/chef", account("chef", { rights: rights(true) }));
  await assertFails(updateDoc(doc(db("admin"), "users/chef"), lock("admin")));
  await assertSucceeds(updateDoc(doc(db("admin"), "users/u1"), lock("admin")));
  await assertFails(setDoc(doc(db("u1"), "reports/b"), report("u1")));
  await assertFails(setDoc(doc(db("u1"), "facilities/b"), submit("u1")));
  await assertFails(safe(db("u1"), "u1", { phone: "1" }, { phone: "" }));
  await assertFails(updateDoc(doc(db("u1"), "users/u1"), { locked: false }));
  await assertSucceeds(updateDoc(doc(db("admin"), "users/u1"), { locked: false, lockedBy: "", lockedAt: null, lockReason: "" }));
  await assertSucceeds(setDoc(doc(db("u1"), "reports/b"), report("u1")));
});
test("Rechte: nur mit addAdmins, einzeln wirksam", async () => {
  const only = { ...rights(false), handleReports: true };
  await assertFails(updateDoc(doc(db("u1"), "users/u2"), { rights: only }));
  await assertFails(updateDoc(doc(db("admin"), "users/admin"), { rights: rights(false) }));
  await assertFails(updateDoc(doc(db("admin"), "users/u1"), { rights: { ...only, extra: true } }));
  await assertSucceeds(updateDoc(doc(db("admin"), "users/u1"), { rights: only }));
  await assertSucceeds(getDocs(query(collection(db("u1"), "reports"), orderBy("createdAt"))));
  await assertFails(updateDoc(doc(db("u1"), "users/u2"), { locked: true, lockedBy: "u1", lockedAt: now(), lockReason: "" }));
  await assertFails(deleteDoc(doc(db("u1"), "facilities/a")));
});
test("Wochenlimit: höchstens 5 neue Einträge", async () => {
  await assertFails(setDoc(doc(db("u1"), "facilities/x"), submit("u1")));
  await assertSucceeds(create("u1", "e1"));
  const start = (await getDoc(doc(db("u1"), "users/u1"))).data().weekStart;
  await assertFails(create("u1", "e2"));
  for (let n = 2; n <= 5; n++) await assertSucceeds(create("u1", "e" + n, { weekStart: start, weekCount: n }));
  await assertFails(create("u1", "e6", { weekStart: start, weekCount: 6 }));
  await assertFails(updateDoc(doc(db("u1"), "users/u1"), { weekCount: 0 }));
  await assertSucceeds(setDoc(doc(db("admin"), "facilities/frei"), submit("admin")));
});
test("Eigene Einträge und Freigabeliste lesen", async () => {
  await create("u1", "n");
  const by = (d, field, value) => getDocs(query(collection(d, "facilities"), where(field, "==", value)));
  await assertSucceeds(by(db("u1"), "authorUid", "u1"));
  await assertSucceeds(by(db("admin"), "status", "submitted"));
  await assertFails(by(db("u2"), "status", "submitted"));
  await assertSucceeds(by(env.unauthenticatedContext().firestore(), "status", "approved"));
});
test("Admin bearbeitet direkt, andere nicht", async () => {
  const edit = (uid, extra = {}) => updateDoc(doc(db(uid), "facilities/a"),
    { name: "Neuer Name", entrances: moved, rev: 1, editedBy: uid, editedAt: now(), editReason: "Testgrund", ...extra });
  await assertFails(edit("u1"));
  await assertFails(edit("admin", { authorUid: "admin" }));
  await assertFails(edit("admin", { rev: 5 }));
  await assertFails(edit("admin", { editReason: "" }));
  await assertSucceeds(edit("admin"));
});
test("Import: 26 Einträge in einem Schreibvorgang, nur mit approveEntries", async () => {
  const run = (uid) => {
    const d = db(uid);
    const b = writeBatch(d);
    for (let i = 0; i < 26; i++) {
      b.set(doc(d, "facilities/imp" + i), { ...stored({ authorUid: uid, status: i ? "approved" : "archived" }), createdAt: now() });
    }
    return b.commit();
  };
  await assertFails(run("u1"));
  await assertSucceeds(run("admin"));
});
test("Offene Änderungen aller Einträge nur mit approveChanges", async () => {
  await assertSucceeds(propose(db("u1"), "u1", "c1", { address: "Neu" }, { address: "Weg 1" }));
  await assertSucceeds(getDocs(collectionGroup(db("admin"), "changes")));
  await assertFails(getDocs(collectionGroup(db("u1"), "changes")));
  await assertSucceeds(getDocs(collection(db("admin"), "facilities")));
});
test("Vorschlag ohne Grund wird abgelehnt", async () => {
  const change = (cid, extra) => setDoc(doc(db("u1"), "facilities/a/changes", cid),
    { patch: { address: "Neu" }, previous: { address: "Weg 1" }, status: "pending", authorUid: "u1", createdAt: now(), baseRev: 0, ...extra });
  await assertFails(change("ohne", {}));
  await assertFails(change("kurz", { reason: "x", source: "Testquelle" }));
  await assertFails(change("ohnequelle", { reason: "Umgezogen" }));
  await assertSucceeds(change("mit", { reason: "Umgezogen", source: "selbst" }));
});

// Der echte Speicher-Code der Website (entries.js) gegen die Regeln, mit den echten Kölner Zielen.
test("Normale Nutzer können jedes importierte Ziel bearbeiten", async () => {
  const file = new URL("./.entries.generated.mjs", import.meta.url);
  writeFileSync(file, readFileSync("entries.js", "utf8").replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-firestore\.js/, "firebase/firestore"));
  const { saveEdit } = await import(file.href);
  const { facilities } = JSON.parse(readFileSync("data/koeln.json", "utf8"));
  await env.withSecurityRulesDisabled(async (c) => {
    for (const { id, ...f } of facilities) {
      await setDoc(doc(c.firestore(), "facilities", id), {
        type: f.type, name: f.name, altNames: f.altNames ?? [], address: f.address, city: f.city,
        district: f.district ?? "", phone: f.phone ?? "", note: f.note ?? "", source: f.source ?? "",
        entrances: f.entrances, status: "approved", authorUid: "admin", createdAt: new Date(), rev: 0, lastChangeId: "", underReview: false
      });
    }
  });
  const failed = [];
  const d = db("u1");
  for (const { id } of facilities) {
    const before = (await getDoc(doc(d, "facilities", id))).data();
    // So baut eintrag.js den neuen Stand aus dem Formular.
    const form = {
      type: before.type, name: before.name, address: before.address, city: before.city, district: before.district,
      phone: before.phone, note: before.note, source: "selbst angefahren",
      entrances: before.entrances.map((e) => ({ ...e, hint: e.hint ?? "", specialties: e.specialties ?? [] }))
    };
    const edits = {
      Telefon: { ...form, phone: "0221 1" },
      Name: { ...form, name: form.name + " neu" },
      Zufahrt: { ...form, entrances: form.entrances.map((e) => ({ ...e, lat: e.lat + 0.001 })) },
      beides: { ...form, note: "Neu", address: "Neue Str. 1" }
    };
    for (const [kind, after] of Object.entries(edits)) {
      const current = (await getDoc(doc(d, "facilities", id))).data();
      try {
        await saveEdit(d, { uid: "u1" }, account("u1"), id, current, { ...after, phone: kind === "Telefon" ? after.phone : current.phone, note: kind === "beides" ? after.note : current.note }, "Testgrund");
      } catch (error) {
        failed.push(`${id} ${kind}: ${error.code} ${error.message}`.slice(0, 250));
      }
    }
  }
  assert.deepEqual(failed, []);
});
