// Admin-Bereich. Die Zugriffsrechte prüft Firestore (firestore.rules), nicht diese Seite.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, query, orderBy, limit, updateDoc, serverTimestamp, where, writeBatch, arrayUnion } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";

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
let reports = [];
let users = new Map(); // uid → Konto
let me = null;         // eigenes Konto
let entries = [];      // eingereichte Einträge
let filter = "open";

function show(message) {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text; // Nutzertexte nie als HTML einfügen.
  return node;
}

const nameOf = (uid) => users.get(uid)?.username ?? "ohne Benutzername";

async function saveUser(uid, changes) {
  await updateDoc(doc(db, "users", uid), changes);
  Object.assign(users.get(uid), changes);
  show("");
}

// Zweimal tippen, damit niemand aus Versehen gesperrt wird.
function lockButton(uid, reasonInput) {
  const locked = users.get(uid).locked;
  const button = element("button", "btn copy", locked ? "Entsperren" : "Nutzer sperren");
  let armed = false;
  button.addEventListener("click", async () => {
    if (!locked && !armed) {
      armed = true;
      button.textContent = "Wirklich sperren?";
      return;
    }
    button.disabled = true;
    try {
      await saveUser(uid, locked
        ? { locked: false, lockedAt: null, lockedBy: "", lockReason: "" }
        : { locked: true, lockedAt: serverTimestamp(), lockedBy: auth.currentUser.uid, lockReason: reasonInput?.value.trim() ?? "" });
      render();
    } catch (error) {
      console.error(error);
      button.disabled = false;
      show("Das hat nicht geklappt. Konten mit Admin-Rechten können nicht gesperrt werden.");
    }
  });
  return button;
}

const canLock = (uid) => me.rights.lockUsers && uid !== auth.currentUser.uid && users.has(uid) && !hasRights(users.get(uid));

// Häkchen für die Rechte eines Kontos, nur mit "addAdmins" und nie beim eigenen.
function rightsBox(uid, account) {
  const box = element("details", "more");
  box.append(element("summary", "", "Rechte"));
  const boxes = { ...RIGHTS, trusted: "Vertrauenswürdiger Autor" };
  for (const [key, label] of Object.entries(boxes)) {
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
      } catch (error) {
        console.error(error);
        input.checked = !input.checked;
        show("Das Recht konnte nicht gespeichert werden.");
      }
      input.disabled = false;
    });
    row.append(input, label);
    box.append(row);
  }
  return box;
}

function renderUsers() {
  if (!users.size) $("reports").append(element("p", "addr", "Noch keine Nutzer mit Benutzernamen."));
  for (const [uid, account] of users) {
    if (!account.rights) continue; // Altkonto, wird beim nächsten Besuch ergänzt
    const card = element("article", "card");
    const count = reports.filter((r) => r.authorUid === uid).length;
    card.append(
      element("div", "area", account.locked ? "Gesperrt" : hasRights(account) ? "Admin" : "Aktiv"),
      element("h3", "", account.username),
      element("p", "addr", account.email + " · Einträge: " + account.entries.length
        + (me.rights.handleReports ? " · Meldungen: " + count : "")),
      element("p", "addr", "Zuletzt da: " + (account.lastLoginAt?.toDate().toLocaleString("de-DE") ?? "–") + " · Konto " + uid)
    );
    if (account.locked && account.lockReason) card.append(element("p", "addr", "Grund: " + account.lockReason));
    if (me.rights.addAdmins && uid !== auth.currentUser.uid) card.append(rightsBox(uid, account));
    if (canLock(uid)) {
      let reason = null;
      if (!account.locked) {
        reason = element("input", "search");
        reason.placeholder = "Grund der Sperre (optional)";
        reason.maxLength = 200;
        card.append(reason);
      }
      const actions = element("div", "actions");
      actions.append(lockButton(uid, reason));
      card.append(actions);
    }
    $("reports").append(card);
  }
}

async function decide(entry, approve, button) {
  button.disabled = true;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "facilities", entry.id), approve
      ? { status: "approved", verifiedAt: serverTimestamp() }
      : { status: "archived" });
    if (approve) batch.update(doc(db, "users", entry.authorUid), { entries: arrayUnion(entry.id) });
    await batch.commit();
    entries = entries.filter((e) => e !== entry);
    if (approve) users.get(entry.authorUid)?.entries?.push(entry.id);
    show("");
    render();
  } catch (error) {
    console.error(error);
    button.disabled = false;
    show("Das hat nicht geklappt. Hat der Autor schon ein vollständiges Konto?");
  }
}

// Gleiche Einteilung wie auf der Übersicht (categoryOf in index.html).
function tabOf(entry) {
  if (entry.type === "dialyse") return "Dialyse";
  if (entry.type === "wache") return "Wachen";
  const emergency = entry.type === "krankenhaus" && (/psychiatrische notfall/i.test(entry.note)
    || (clean(entry.id, entry)?.entrances ?? []).some((e) => /notaufnahme|\bzna\b/i.test(e.label)));
  return emergency ? "ZNA" : "Weitere (keine Zufahrt heißt Notaufnahme oder ZNA)";
}

function renderEntries() {
  if (!entries.length) $("reports").append(element("p", "addr", "Keine Einträge warten auf Freigabe."));
  for (const entry of entries) {
    const card = element("article", "card");
    card.append(
      element("div", "area", TYPES[entry.type] ?? entry.type),
      element("h3", "", entry.name),
      element("p", "addr", [entry.address, entry.city, entry.district, entry.phone].filter(Boolean).join(" · ")),
      element("p", "addr", "Hinweis: " + (entry.note || "–") + " · Quelle: " + (entry.source || "–")),
      element("p", "addr", "von " + nameOf(entry.authorUid)),
      element("p", "addr", "Erscheint unter: " + tabOf(entry))
    );
    for (const entrance of clean(entry.id, entry)?.entrances ?? []) {
      const link = element("a", "link-btn", entrance.label + " auf der Karte prüfen");
      link.href = `https://www.google.com/maps/search/?api=1&query=${entrance.lat},${entrance.lon}`;
      link.target = "_blank";
      link.rel = "noopener";
      card.append(link, element("p", "addr", [entrance.hint, entrance.specialties.join(", ")].filter(Boolean).join(" · ")));
    }
    const actions = element("div", "actions");
    const yes = element("button", "btn route", "Freigeben");
    const no = element("button", "btn copy", "Ablehnen");
    yes.addEventListener("click", () => decide(entry, true, yes));
    no.addEventListener("click", () => decide(entry, false, no));
    actions.append(yes, no);
    card.append(actions);
    $("reports").append(card);
  }
}

function render() {
  if (filter === "entries") {
    $("reports").replaceChildren();
    return renderEntries();
  }
  if (filter === "users") {
    $("reports").replaceChildren();
    return renderUsers();
  }
  const items = reports.filter((r) => r.status === filter);
  if (filter === "open") items.sort((a, b) => urgent.includes(b.reason) - urgent.includes(a.reason));
  $("reports").replaceChildren();
  if (!items.length) $("reports").append(element("p", "addr", filter === "open" ? "Keine offenen Meldungen." : "Noch nichts erledigt."));
  for (const report of items) {
    const card = element("article", "card");
    card.append(
      element("div", "area", reasons[report.reason] ?? report.reason),
      element("h3", "", report.facilityName || report.facilityId),
      element("p", "addr", report.text || "Ohne weitere Angaben."),
      element("p", "addr", (report.createdAt?.toDate().toLocaleString("de-DE") ?? "") + " · von " + nameOf(report.authorUid) + (users.get(report.authorUid)?.locked ? " (gesperrt)" : ""))
    );
    const button = element("button", "btn " + (filter === "open" ? "route" : "copy"), filter === "open" ? "Erledigt" : "Wieder öffnen");
    button.addEventListener("click", async () => {
      button.disabled = true;
      const status = filter === "open" ? "done" : "open";
      try {
        await updateDoc(doc(db, "reports", report.id), { status });
        report.status = status;
        render();
      } catch (error) {
        console.error(error);
        button.disabled = false;
        show("Die Änderung konnte nicht gespeichert werden.");
      }
    });
    const actions = element("div", "actions");
    actions.append(button);
    if (canLock(report.authorUid)) actions.append(lockButton(report.authorUid));
    card.append(actions);
    $("reports").append(card);
  }
}

async function load() {
  reports = [];
  if (me.rights.handleReports) {
    const snapshot = await getDocs(query(collection(db, "reports"), orderBy("createdAt", "desc"), limit(200)));
    reports = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  entries = [];
  if (me.rights.approveEntries) {
    const snapshot = await getDocs(query(collection(db, "facilities"), where("status", "==", "submitted")));
    entries = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  // orderBy("username") lässt die Namensliste users/_namen automatisch aus.
  const accounts = await getDocs(query(collection(db, "users"), orderBy("username"), limit(500)));
  users = new Map(accounts.docs.map((d) => [d.id, d.data()]));
  render();
}

document.querySelectorAll(".tab[data-status]").forEach((tab) => tab.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
  tab.classList.add("active");
  filter = tab.dataset.status;
  render();
}));
$("reload").addEventListener("click", () => load().catch(fail));

function fail(error) {
  console.error(error);
  show("Laden fehlgeschlagen. Sind die Firestore-Regeln schon veröffentlicht?");
}

onAuthStateChanged(auth, async (user) => {
  $("panel").hidden = true;
  $("login").hidden = Boolean(user);
  reports = [];
  if (!user) return show("Bitte melde dich mit deinem Admin-Konto an.");
  if (!user.emailVerified) {
    await user.reload();
    if (!user.emailVerified) return show("Bitte bestätige zuerst deine E-Mail-Adresse.");
    await user.getIdToken(true);
  }
  try {
    me = await loadAccount(db, user);
    if (!me) return show("Wähle zuerst auf der Kontoseite deinen Benutzernamen.");
    if (me.locked || !hasRights(me)) return show("Dieses Konto hat keine Admin-Rechte.");
    show("");
    document.querySelectorAll('.tab[data-status="open"], .tab[data-status="done"]')
      .forEach((tab) => tab.hidden = !me.rights.handleReports);
    document.querySelector('.tab[data-status="entries"]').hidden = !me.rights.approveEntries;
    filter = me.rights.handleReports ? "open" : me.rights.approveEntries ? "entries" : "users";
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.status === filter));
    $("panel").hidden = false;
    await load();
  } catch (error) {
    fail(error);
  }
});
