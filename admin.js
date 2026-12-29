// Admin-Bereich. Die Zugriffsrechte prüft Firestore (firestore.rules), nicht diese Seite.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, query, orderBy, limit, updateDoc, setDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";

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
let users = new Map();   // uid → Profil
let banned = new Set();  // gesperrte uids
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

// Zweimal tippen, damit niemand aus Versehen gesperrt wird.
function banButton(uid) {
  const locked = banned.has(uid);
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
      const ref = doc(db, "banned", uid);
      if (locked) await deleteDoc(ref);
      else await setDoc(ref, { by: auth.currentUser.uid, createdAt: serverTimestamp() });
      locked ? banned.delete(uid) : banned.add(uid);
      show("");
      render();
    } catch (error) {
      console.error(error);
      button.disabled = false;
      show("Das hat nicht geklappt. Admins können nicht gesperrt werden.");
    }
  });
  return button;
}

function renderUsers() {
  if (!users.size) $("reports").append(element("p", "addr", "Noch keine Nutzer mit Benutzernamen."));
  for (const [uid, profile] of users) {
    const card = element("article", "card");
    const count = reports.filter((r) => r.authorUid === uid).length;
    card.append(
      element("div", "area", banned.has(uid) ? "Gesperrt" : "Aktiv"),
      element("h3", "", profile.username),
      element("p", "addr", "Meldungen: " + count + " · Konto " + uid)
    );
    const actions = element("div", "actions");
    if (uid !== auth.currentUser.uid) actions.append(banButton(uid));
    card.append(actions);
    $("reports").append(card);
  }
}

function render() {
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
      element("p", "addr", (report.createdAt?.toDate().toLocaleString("de-DE") ?? "") + " · von " + nameOf(report.authorUid) + (banned.has(report.authorUid) ? " (gesperrt)" : ""))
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
    if (report.authorUid !== auth.currentUser.uid) actions.append(banButton(report.authorUid));
    card.append(actions);
    $("reports").append(card);
  }
}

async function load() {
  const snapshot = await getDocs(query(collection(db, "reports"), orderBy("createdAt", "desc"), limit(200)));
  reports = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
  const [profiles, bans] = await Promise.all([
    getDocs(query(collection(db, "users"), orderBy("username"), limit(500))),
    getDocs(collection(db, "banned"))
  ]);
  users = new Map(profiles.docs.map((d) => [d.id, d.data()]));
  banned = new Set(bans.docs.map((d) => d.id));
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
    const admin = await getDoc(doc(db, "admins", user.uid));
    if (!admin.exists()) return show("Dieses Konto ist kein Admin. Deine Benutzer-ID: " + user.uid);
    show("");
    $("panel").hidden = false;
    await load();
  } catch (error) {
    fail(error);
  }
});
