// Admin-Bereich. Die Zugriffsrechte prüft Firestore (firestore.rules), nicht diese Seite.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { getFirestore, collection, collectionGroup, doc, getDocs, query, orderBy, limit, updateDoc, deleteDoc,
  writeBatch, serverTimestamp, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { RIGHTS, loadAccount, hasRights } from "./account.js";
import { TYPES, clean } from "./entries.js";

const app = initializeApp(window.RETTMAX_FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = (id) => document.getElementById(id);

const reasons = {
  zufahrt: "Zufahrt falsch", fachrichtung: "Fachrichtung falsch oder fehlt", dublette: "Doppelter Eintrag",
  geschlossen: "Einrichtung geschlossen", missbrauch: "Missbrauch", sonstiges: "Sonstiges"
};
const urgent = ["zufahrt", "fachrichtung"];
const fieldNames = { type: "Art", name: "Name", address: "Adresse", city: "PLZ und Ort", district: "Stadtteil",
  phone: "Telefon", note: "Hinweis", source: "Quelle", altNames: "Andere Namen", entrances: "Zufahrten" };

let me = null;                 // eigenes Konto
let users = new Map();         // uid → Konto
let reports = [], facilities = [], changes = [];
let tab = "reports";
const sub = { reports: "open", entries: "submitted", changes: "pending", users: "all" };
let search = "";

const tabs = {
  reports: { label: "Meldungen", allowed: () => me.rights.handleReports, filters: { open: "Offen", done: "Erledigt" } },
  entries: { label: "Einträge", allowed: () => me.rights.approveEntries || me.rights.deleteEntries,
    filters: { submitted: "Neu", approved: "Veröffentlicht", archived: "Archiv" } },
  changes: { label: "Änderungen", allowed: () => me.rights.approveChanges,
    filters: { pending: "Offen", history: "Verlauf" } },
  users: { label: "Nutzer", allowed: () => true, filters: { all: "Alle", admins: "Admins", locked: "Gesperrt" } }
};

function show(message) {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
function fail(error) {
  console.error(error);
  window.notify?.("⚠️ Fehler im Admin-Bereich", error.code ?? error.message);
  show("Das hat nicht geklappt (" + (error.code ?? error.message) + ").");
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text; // Nutzertexte nie als HTML einfügen.
  return node;
}
function link(text, href, external = false) {
  const node = element("a", "link-btn", text);
  node.href = href;
  if (external) { node.target = "_blank"; node.rel = "noopener"; }
  return node;
}

// Knopf, der eine Aktion ausführt. Mit "confirm" muss zweimal getippt werden.
function action(label, style, run, confirm = "") {
  const button = element("button", "btn " + style, label);
  button.type = "button";
  let armed = !confirm;
  button.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      button.textContent = confirm;
      return;
    }
    button.disabled = true;
    try {
      await run();
      show("");
      render();
    } catch (error) {
      button.disabled = false;
      fail(error);
    }
  });
  return button;
}
function actions(...buttons) {
  const row = element("div", "actions");
  row.append(...buttons.filter(Boolean));
  return row;
}

const nameOf = (uid) => users.get(uid)?.username ?? "ohne Benutzername";
const facilityOf = (id) => facilities.find((f) => f.id === id);
const when = (stamp) => stamp?.toDate?.().toLocaleString("de-DE") ?? "–";
const matches = (...texts) => !search || texts.join(" ").toLowerCase().includes(search);

/* ---------- Konten ---------- */
async function saveUser(uid, data) {
  await updateDoc(doc(db, "users", uid), data);
  Object.assign(users.get(uid), data);
  const what = "locked" in data ? (data.locked ? "gesperrt" + (data.lockReason ? `: ${data.lockReason}` : "") : "entsperrt")
    : "trusted" in data ? `vertrauenswürdig: ${data.trusted ? "ja" : "nein"}`
    : "Rechte: " + (Object.keys(data.rights).filter((right) => data.rights[right]).join(", ") || "keine");
  window.notify?.("🛡️ Konto geändert", `**Konto:** ${nameOf(uid)}`, what);
}
const canLock = (uid) => me.rights.lockUsers && uid !== auth.currentUser.uid && users.has(uid) && !hasRights(users.get(uid));

function lockButton(uid, reasonInput) {
  const locked = users.get(uid).locked;
  return action(locked ? "Entsperren" : "Nutzer sperren", "copy", () => saveUser(uid, locked
    ? { locked: false, lockedAt: null, lockedBy: "", lockReason: "" }
    : { locked: true, lockedAt: serverTimestamp(), lockedBy: auth.currentUser.uid, lockReason: reasonInput?.value.trim() ?? "" }),
  locked ? "" : "Wirklich sperren?");
}

function rightsBox(uid, account) {
  const box = element("details", "more");
  box.append(element("summary", "", "Rechte"));
  for (const [key, label] of Object.entries({ ...RIGHTS, trusted: "Vertrauenswürdiger Autor" })) {
    const row = element("label", "right-row");
    const input = element("input", "");
    input.type = "checkbox";
    input.checked = key === "trusted" ? account.trusted : account.rights[key];
    input.addEventListener("change", async () => {
      input.disabled = true;
      try {
        await saveUser(uid, key === "trusted"
          ? { trusted: input.checked }
          : { rights: { ...users.get(uid).rights, [key]: input.checked } });
        show("");
      } catch (error) {
        input.checked = !input.checked;
        fail(error);
      }
      input.disabled = false;
    });
    row.append(input, label);
    box.append(row);
  }
  return box;
}

function activityBox(uid) {
  const box = element("details", "more");
  box.append(element("summary", "", "Aktivität"));
  const lines = [
    ...facilities.filter((f) => f.authorUid === uid).map((f) => "Eintrag: " + f.name + " (" + tabs.entries.filters[f.status] + ")"),
    ...facilities.filter((f) => f.editedBy === uid).map((f) => "Direkt bearbeitet: " + f.name),
    ...changes.filter((c) => c.authorUid === uid).map((c) => "Änderung an " + (facilityOf(c.facilityId)?.name ?? c.facilityId)
      + ": " + Object.keys(c.patch).map((k) => fieldNames[k] ?? k).join(", ") + (c.reason ? " – " + c.reason : "")),
    ...reports.filter((r) => r.authorUid === uid).map((r) => "Meldung: " + (reasons[r.reason] ?? r.reason) + " – " + r.facilityName)
  ];
  box.append(...(lines.length ? lines : ["Noch nichts."]).map((line) => element("p", "addr", line)));
  return box;
}

function userCards() {
  const list = [...users].filter(([, a]) => a.rights
    && (sub.users === "all" || (sub.users === "admins" ? hasRights(a) : a.locked))
    && matches(a.username, a.email));
  return list.map(([uid, account]) => {
    const card = element("article", "card");
    card.append(
      element("div", "area", account.locked ? "Gesperrt" : hasRights(account) ? "Admin" : "Aktiv"),
      element("h3", "", account.username),
      element("p", "addr", account.email + " · dabei seit " + when(account.createdAt)),
      element("p", "addr", "Zuletzt da: " + when(account.lastLoginAt) + " · Konto " + uid)
    );
    if (account.locked) card.append(element("p", "addr", "Gesperrt am " + when(account.lockedAt) + " von "
      + nameOf(account.lockedBy) + (account.lockReason ? " · Grund: " + account.lockReason : "")));
    card.append(activityBox(uid));
    if (me.rights.addAdmins && uid !== auth.currentUser.uid) card.append(rightsBox(uid, account));
    if (canLock(uid)) {
      let reason = null;
      if (!account.locked) {
        reason = element("input", "search");
        reason.placeholder = "Grund der Sperre (optional)";
        reason.maxLength = 200;
        card.append(reason);
      }
      card.append(actions(lockButton(uid, reason)));
    }
    return card;
  });
}

/* ---------- Meldungen ---------- */
function reportCards() {
  const list = reports.filter((r) => r.status === sub.reports && matches(r.facilityName, nameOf(r.authorUid), r.text));
  if (sub.reports === "open") list.sort((a, b) => urgent.includes(b.reason) - urgent.includes(a.reason));
  return list.map((report) => {
    const card = element("article", "card");
    card.append(
      element("div", "area", reasons[report.reason] ?? report.reason),
      element("h3", "", report.facilityName || report.facilityId),
      element("p", "addr", report.text || "Ohne weitere Angaben."),
      element("p", "addr", when(report.createdAt) + " · von " + nameOf(report.authorUid)
        + (users.get(report.authorUid)?.locked ? " (gesperrt)" : ""))
    );
    if (facilityOf(report.facilityId)) card.append(link("Eintrag bearbeiten", "eintrag.html?id=" + encodeURIComponent(report.facilityId)));
    const next = sub.reports === "open" ? "done" : "open";
    card.append(actions(
      action(next === "done" ? "Erledigt" : "Wieder öffnen", next === "done" ? "route" : "copy", async () => {
        await updateDoc(doc(db, "reports", report.id), { status: next });
        report.status = next;
        window.notify?.(next === "done" ? "✅ Meldung erledigt" : "🚩 Meldung wieder geöffnet", `**Eintrag:** ${report.facilityName}`);
      }),
      canLock(report.authorUid) ? lockButton(report.authorUid) : null
    ));
    return card;
  });
}

/* ---------- Einträge ---------- */
// Gleiche Einteilung wie auf der Übersicht (categoryOf in index.html).
function tabOf(entry) {
  if (entry.type === "dialyse") return "Dialyse";
  if (entry.type === "wache") return "Wachen";
  const emergency = entry.type === "krankenhaus" && (/psychiatrische notfall/i.test(entry.note)
    || (clean(entry.id, entry)?.entrances ?? []).some((e) => /notaufnahme|\bzna\b/i.test(e.label)));
  return emergency ? "ZNA" : "Weitere";
}

async function setStatus(entry, status) {
  const batch = writeBatch(db);
  batch.update(doc(db, "facilities", entry.id), status === "approved"
    ? { status, verifiedAt: serverTimestamp() }
    : { status });
  if (entry.status === "submitted" && status === "approved") {
    batch.update(doc(db, "users", entry.authorUid), { entries: arrayUnion(entry.id) });
  }
  await batch.commit();
  entry.status = status;
  window.notify?.("🛡️ Eintragsstatus geändert", `**Eintrag:** ${entry.name}`, `**Status:** ${status}`);
}

async function remove(entry) {
  await deleteDoc(doc(db, "facilities", entry.id));
  if (users.get(entry.authorUid)?.entries?.includes(entry.id)) {
    await updateDoc(doc(db, "users", entry.authorUid), { entries: arrayRemove(entry.id) });
  }
  facilities = facilities.filter((f) => f !== entry);
  window.notify?.("🗑️ Eintrag gelöscht", `**Eintrag:** ${entry.name}`);
}

// Übernimmt die Ziele aus data/koeln.json, damit sie hier bearbeitet werden können.
async function importFile() {
  const data = await (await fetch("data/koeln.json?v=3")).json();
  const missing = data.facilities.filter((f) => !facilityOf(f.id));
  const batch = writeBatch(db);
  for (const { id, ...f } of missing) {
    const unchecked = f.entrances.some((e) => e.hint === "Koordinaten ungeprüft");
    batch.set(doc(db, "facilities", id), {
      type: f.type, name: f.name, altNames: f.altNames ?? [], address: f.address, city: f.city,
      district: f.district ?? "", phone: f.phone ?? "", note: f.note ?? "", source: f.source ?? "",
      entrances: f.entrances, status: unchecked ? "archived" : "approved", authorUid: auth.currentUser.uid,
      createdAt: serverTimestamp(), rev: 0, lastChangeId: "", underReview: false
    });
  }
  await batch.commit();
  window.notify?.("🛡️ Kölner Ziele importiert", `${missing.length} Einträge`);
  await load();
}

function entryCards() {
  const cards = facilities
    .filter((f) => f.status === sub.entries && matches(f.name, f.address, f.district, nameOf(f.authorUid)))
    .sort((a, b) => a.name.localeCompare(b.name, "de"))
    .map((entry) => {
      const card = element("article", "card");
      card.append(
        element("div", "area", (TYPES[entry.type] ?? entry.type) + " · Reiter " + tabOf(entry)),
        element("h3", "", entry.name),
        element("p", "addr", [entry.address, entry.district, entry.phone].filter(Boolean).join(" · ")),
        element("p", "addr", "Hinweis: " + (entry.note || "–") + " · Quelle: " + (entry.source || "–")),
        element("p", "addr", "von " + nameOf(entry.authorUid)
          + (entry.editedBy ? " · zuletzt bearbeitet von " + nameOf(entry.editedBy) + ", " + when(entry.editedAt)
            + (entry.editReason ? " · Grund: " + entry.editReason : "") : ""))
      );
      const points = element("details", "more");
      points.append(element("summary", "", "Zufahrten (" + (clean(entry.id, entry)?.entrances.length ?? 0) + ")"));
      for (const e of clean(entry.id, entry)?.entrances ?? []) {
        points.append(link(e.label + " auf der Karte prüfen", `https://www.google.com/maps/search/?api=1&query=${e.lat},${e.lon}`, true),
          element("p", "addr", [e.hint, e.specialties.join(", ")].filter(Boolean).join(" · ")));
      }
      points.open = entry.status === "submitted";
      card.append(points, link("Bearbeiten", "eintrag.html?id=" + encodeURIComponent(entry.id)));
      const can = me.rights.approveEntries;
      card.append(actions(
        can && entry.status === "submitted" ? action("Freigeben", "route", () => setStatus(entry, "approved")) : null,
        can && entry.status === "submitted" ? action("Ablehnen", "copy", () => setStatus(entry, "archived")) : null,
        can && entry.status === "approved" ? action("Archivieren", "copy", () => setStatus(entry, "archived"), "Wirklich ausblenden?") : null,
        can && entry.status === "archived" ? action("Veröffentlichen", "route", () => setStatus(entry, "approved")) : null,
        me.rights.deleteEntries ? action("Löschen", "copy", () => remove(entry), "Endgültig löschen?") : null
      ));
      return card;
    });
  return cards;
}

/* ---------- Änderungen ---------- */
// Nur die Unterschiede eines Vorschlags: entfernt rot, neu grün, geändert gelb.
function diffLine(kind, text) {
  const words = { removed: "Entfernt", added: "Neu", changed: "Geändert" };
  return element("p", "diff diff-" + kind, words[kind] + " · " + text);
}
function valueDiff(label, before, after) {
  const [from, to] = [String(before ?? "").trim(), String(after ?? "").trim()];
  if (from === to) return null;
  if (!from) return diffLine("added", label + ": " + to);
  if (!to) return diffLine("removed", label + ": " + from);
  return diffLine("changed", label + ": " + from + " → " + to);
}
const mapLink = (text, e) => link(text, `https://www.google.com/maps/search/?api=1&query=${e.lat},${e.lon}`, true);
const distance = (a, b) => Math.round(Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * Math.PI / 180)) * 111320);
const entranceText = (e) => [e.label, e.hint, (e.specialties ?? []).join(", ")].filter(Boolean).join(" · ");

function entranceDiff(before = [], after = []) {
  const nodes = [];
  const old = new Map(before.map((e) => [e.id, e]));
  for (const e of after) {
    const prev = old.get(e.id);
    old.delete(e.id);
    if (!prev) {
      nodes.push(diffLine("added", "Zufahrt: " + entranceText(e)), mapLink(e.label + " auf der Karte prüfen", e));
      continue;
    }
    const name = "Zufahrt „" + e.label + "“";
    nodes.push(valueDiff("Bezeichnung", prev.label, e.label), valueDiff(name + ", Hinweis", prev.hint, e.hint));
    if (prev.lat !== e.lat || prev.lon !== e.lon) {
      nodes.push(diffLine("changed", name + ": Punkt um " + distance(prev, e) + " m verschoben"),
        mapLink("Alten Punkt ansehen", prev), mapLink("Neuen Punkt ansehen", e));
    }
    const [had, has] = [prev.specialties ?? [], e.specialties ?? []];
    const gone = had.filter((x) => !has.includes(x));
    const added = has.filter((x) => !had.includes(x));
    if (gone.length) nodes.push(diffLine("removed", name + ", Fachrichtungen: " + gone.join(", ")));
    if (added.length) nodes.push(diffLine("added", name + ", Fachrichtungen: " + added.join(", ")));
  }
  for (const e of old.values()) nodes.push(diffLine("removed", "Zufahrt: " + entranceText(e)));
  return nodes.filter(Boolean);
}

function changeDiff(change) {
  return Object.keys(change.patch).flatMap((key) => {
    const [before, after] = [change.previous[key], change.patch[key]];
    if (key === "entrances") return entranceDiff(before, after);
    const show = (v) => (key === "type" ? TYPES[v] ?? v : v);
    return valueDiff(fieldNames[key] ?? key, show(before), show(after)) ?? [];
  });
}

async function decide(change, approve) {
  const entry = facilityOf(change.facilityId);
  const batch = writeBatch(db);
  const ref = doc(db, "facilities", change.facilityId);
  if (approve) batch.update(ref, { ...change.patch, lastChangeId: change.id, rev: entry.rev + 1 });
  const result = { status: approve ? "approved" : "rejected", decidedBy: auth.currentUser.uid, decidedAt: serverTimestamp() };
  batch.update(doc(db, "facilities", change.facilityId, "changes", change.id), result);
  await batch.commit();
  if (approve) Object.assign(entry, change.patch, { rev: entry.rev + 1 });
  change.status = result.status;
  window.notify?.(approve ? "✅ Änderung übernommen" : "❌ Änderung abgelehnt", `**Eintrag:** ${entry?.name ?? change.facilityId}`,
    `**Vorschlag von:** ${nameOf(change.authorUid)}`);
}

function changeCards() {
  const history = sub.changes === "history";
  const states = { pending: "Offen", applied: "Sofort übernommen", approved: "Freigegeben", rejected: "Abgelehnt" };
  return changes.filter((c) => (c.status !== "pending") === history
    && matches(facilityOf(c.facilityId)?.name, nameOf(c.authorUid), c.reason)).map((change) => {
    const entry = facilityOf(change.facilityId);
    const card = element("article", "card");
    card.append(
      element("div", "area", "Vorschlag von " + nameOf(change.authorUid) + " · " + when(change.createdAt)),
      element("h3", "", entry?.name ?? change.facilityId),
      element("p", "addr", "Grund: " + (change.reason || "–")),
      element("p", "addr", "Quelle: " + (change.source || "–"))
    );
    card.append(...changeDiff(change));
    if (history) {
      card.append(element("p", "addr", (states[change.status] ?? change.status)
        + (change.decidedBy ? " von " + nameOf(change.decidedBy) + ", " + when(change.decidedAt) : "")));
      return card;
    }
    const own = change.authorUid === auth.currentUser.uid;
    const stale = !entry || entry.status !== "approved" || change.baseRev !== entry.rev;
    if (own) card.append(element("p", "addr", "Deinen eigenen Vorschlag muss jemand anderes freigeben."));
    if (stale) card.append(element("p", "addr", "Veraltet: Der Eintrag wurde inzwischen geändert. Bitte ablehnen."));
    card.append(actions(
      !own && !stale ? action("Übernehmen", "route", () => decide(change, true)) : null,
      !own ? action("Ablehnen", "copy", () => decide(change, false)) : null
    ));
    return card;
  });
}

/* ---------- Aufbau ---------- */
function counts() {
  return {
    reports: reports.filter((r) => r.status === "open").length,
    entries: facilities.filter((f) => f.status === "submitted").length,
    changes: changes.filter((c) => c.status === "pending").length,
    users: 0
  };
}

function chip(label, active, onClick) {
  const button = element("button", "chip" + (active ? " active" : ""), label);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

function render() {
  const open = counts();
  $("tabs").replaceChildren(...Object.entries(tabs).filter(([, t]) => t.allowed()).map(([key, t]) => {
    const button = element("button", "tab" + (key === tab ? " active" : ""), t.label + (open[key] ? " " + open[key] : ""));
    button.type = "button";
    button.dataset.tab = key;
    button.addEventListener("click", () => { tab = key; render(); });
    return button;
  }));
  $("filters").replaceChildren(
    ...Object.entries(tabs[tab].filters).map(([key, label]) => chip(label, sub[tab] === key, () => { sub[tab] = key; render(); })),
    chip("Neu laden", false, () => load().catch(fail))
  );
  if (tab === "entries" && me.rights.approveEntries && !facilityOf("uniklinik-koeln")) {
    $("filters").append(action("Kölner Ziele importieren", "route", importFile, "Wirklich importieren?"));
  }
  renderList();
}

function renderList() {
  const cards = { reports: reportCards, entries: entryCards, changes: changeCards, users: userCards }[tab]();
  $("list").replaceChildren(...(cards.length ? cards : [element("p", "addr", "Hier ist gerade nichts.")]));
}

async function load() {
  const all = async (source) => (await getDocs(source)).docs;
  const data = (docs) => docs.map((d) => ({ id: d.id, ...d.data() }));
  const [accounts, entries, reportDocs, changeDocs] = await Promise.all([
    all(query(collection(db, "users"), orderBy("username"), limit(500))), // lässt users/_namen aus
    all(collection(db, "facilities")),
    me.rights.handleReports ? all(query(collection(db, "reports"), orderBy("createdAt", "desc"), limit(300))) : [],
    me.rights.approveChanges ? all(collectionGroup(db, "changes")) : []
  ]);
  users = new Map(accounts.map((d) => [d.id, d.data()]));
  facilities = data(entries);
  reports = data(reportDocs);
  changes = changeDocs.map((d) => ({ id: d.id, facilityId: d.ref.parent.parent.id, ...d.data() }))
    .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  render();
}

$("adminSearch").addEventListener("input", () => {
  search = $("adminSearch").value.trim().toLowerCase();
  renderList();
});

onAuthStateChanged(auth, async (user) => {
  $("panel").hidden = true;
  $("login").hidden = Boolean(user);
  if (!user) return show("Bitte melde dich mit deinem Admin-Konto an.");
  try {
    if (!user.emailVerified) {
      await user.reload();
      if (!user.emailVerified) return show("Bitte bestätige zuerst deine E-Mail-Adresse.");
    }
    await user.getIdToken(true);
    me = await loadAccount(db, user);
    if (!me) return show("Wähle zuerst auf der Kontoseite deinen Benutzernamen.");
    if (me.locked || !hasRights(me)) return show("Dieses Konto hat keine Admin-Rechte.");
    tab = Object.keys(tabs).find((key) => tabs[key].allowed());
    show("");
    $("panel").hidden = false;
    await load();
  } catch (error) {
    fail(error);
  }
});
