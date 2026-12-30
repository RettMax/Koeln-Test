// Eigene Einträge anlegen. Sichtbar werden sie erst nach Freigabe im Admin-Bereich.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, deleteDoc, query, where } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { loadAccount } from "./account.js";
import { TYPES, WEEKLY_LIMIT, clean, submitEntry, saveEdit } from "./entries.js";

const app = initializeApp(window.RETTMAX_FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = (id) => document.getElementById(id);
const make = (tag, className = "", text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text; // Nutzertexte nie als HTML einfügen.
  return node;
};

let account = null;
const editId = new URLSearchParams(location.search).get("id"); // Bearbeiten statt neu anlegen
let original = null;
let known = [];          // vorhandene Ziele für die Dubletten-Prüfung
let specialties = [];
let aliases = {};
let entrances = [];
let active = 0;
let map = null;
let markers = null;

function notice(message) {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
function status(message, kind = "") {
  $("status").textContent = message;
  $("status").className = "auth-status " + kind;
}

// Felder je Zielart. "Weiteres Ziel" nutzt die Krankenhaus-Felder.
const hospital = {
  name: ["Name der Einrichtung", "z. B. St. Marien-Hospital"], phone: "Telefon", note: ["Hinweis", ""],
  specialties: true, hint: "z. B. an der Schranke klingeln",
  intro: " Ein Krankenhaus erscheint nur unter „ZNA“, wenn eine Zufahrt „Notaufnahme“ oder „ZNA“ im Namen hat."
};
const FORMS = {
  krankenhaus: hospital,
  weitere: { ...hospital, intro: "" },
  wache: {
    name: ["Name der Wache", "z. B. Feuer- und Rettungswache 4 Ehrenfeld"], phone: "Telefon der Wache",
    note: ["Träger", "z. B. Berufsfeuerwehr, DRK, Johanniter"], specialties: false, hint: "z. B. Tor links, Klingel", intro: ""
  },
  dialyse: {
    name: ["Name des Dialysezentrums", "z. B. KfH-Nierenzentrum Köln-Merheim"], phone: "Telefon",
    note: ["Träger, Öffnungszeiten, Hinweise", "z. B. KfH, Mo–Sa 7–19 Uhr"], specialties: false,
    hint: "z. B. Liegendeingang auf der Rückseite", intro: ""
  }
};
const formFor = () => FORMS[$("type").value] ?? hospital;
const isDefaultLabel = (label) => /^(Zentrale Notaufnahme|Zufahrt( \d+)?)$/.test(label);
const defaultLabel = () => ($("type").value === "krankenhaus" && !entrances.length ? "Zentrale Notaufnahme" : "Zufahrt " + (entrances.length + 1));

function applyType() {
  const form = formFor();
  const label = (id) => document.querySelector(`label[for=${id}]`);
  label("name").textContent = form.name[0];
  $("name").placeholder = form.name[1];
  label("phone").textContent = form.phone;
  label("note").textContent = form.note[0];
  $("note").placeholder = form.note[1];
  $("entranceIntro").textContent = form.intro;
}
const newEntrance = () => ({ label: defaultLabel(), lat: null, lon: null, hint: "", specialties: [] });

function drawPoints() {
  if (!map) return;
  markers.clearLayers();
  entrances.forEach((e, i) => {
    if (e.lat === null) return;
    L.marker([e.lat, e.lon], { icon: L.divIcon({ className: "pin " + (i === active ? "pin-selected" : "pin-other"), iconSize: [26, 26] }) }).addTo(markers);
  });
}

function setPoint(lat, lon) {
  Object.assign(entrances[active], { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) });
  renderEntrances();
  checkDuplicates();
}

function field(labelText, value, onInput, max) {
  const label = make("label", "", labelText);
  const input = make("input");
  input.value = value;
  input.maxLength = max;
  input.addEventListener("input", () => onInput(input.value));
  label.append(input);
  return label;
}

// Liest "50.93753, 6.96027", "50,93753; 6,96027", "50.9° N 6.9° E" oder einen Kartenlink mit solchen Werten.
function parseCoordinates(text) {
  const clean = text.replace(/%2C/gi, ",").replace(/°\s*[NEO]?/gi, " ");
  if (/['"′″]/.test(clean)) return null; // Grad-Minuten-Sekunden nicht falsch deuten
  const found = clean.match(/(-?\d{1,2}\.\d+)[\s,;]+(-?\d{1,3}\.\d+)/)
    ?? clean.match(/(-?\d{1,2},\d+)\s*[;,\s]\s*(-?\d{1,3},\d+)/);
  if (!found) return null;
  const [lat, lon] = [found[1], found[2]].map((v) => Number(v.replace(",", ".")));
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

// Knopf neben der Koordinatenanzeige, der ein Eingabefeld für eigene Koordinaten öffnet.
function coordinateInput(i) {
  const open = make("button", "chip", "Einfügen");
  open.setAttribute("aria-label", "Eigene Koordinaten einfügen");
  open.title = "Eigene Koordinaten einfügen";
  open.type = "button";
  const panel = make("div", "coord-panel");
  panel.hidden = true;
  const input = make("input");
  input.placeholder = "z. B. 50.93753, 6.96027";
  input.setAttribute("aria-label", "Koordinaten: Breite, Länge");
  input.autocomplete = "off";
  const apply = make("button", "chip", "Übernehmen");
  apply.type = "button";
  const error = make("p", "coord-error");
  error.setAttribute("role", "alert");
  const use = () => {
    const point = parseCoordinates(input.value);
    if (!point) {
      error.textContent = "Nicht erkannt. Bitte als Breite, Länge in Dezimalgrad eingeben.";
      return;
    }
    active = i;
    setPoint(point.lat, point.lon);
    map.setView([point.lat, point.lon], 17);
  };
  open.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) input.focus();
  });
  apply.addEventListener("click", use);
  // Enter soll nicht den ganzen Eintrag absenden.
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); use(); } });
  panel.append(input, apply, error);
  return { open, panel };
}

function renderEntrances() {
  const form = formFor();
  $("entrances").replaceChildren(...entrances.map((entrance, i) => {
    const box = make("div", "entrance-box" + (i === active ? " active" : ""));
    const pick = make("button", "link-btn", (i === active ? "● " : "○ ") +
      (entrance.lat === null ? "Punkt fehlt – auf die Karte tippen" : `Punkt: ${entrance.lat}, ${entrance.lon}`));
    pick.type = "button";
    pick.addEventListener("click", () => { active = i; renderEntrances(); });
    const more = make("details", "more");
    more.open = Boolean(entrance.open);
    more.addEventListener("toggle", () => { entrance.open = more.open; });
    const summary = make("summary", "", `Fachrichtungen (${entrance.specialties.length})`);
    more.append(summary);
    const filter = make("input");
    filter.placeholder = "Filtern, z. B. Gefäß";
    filter.addEventListener("input", () => {
      const q = filter.value.trim().toLowerCase();
      more.querySelectorAll(".right-row").forEach((row) => { row.hidden = !row.dataset.terms.includes(q); });
    });
    filter.addEventListener("keydown", (event) => { if (event.key === "Enter") event.preventDefault(); });
    more.append(filter);
    for (const name of specialties) {
      const row = make("label", "right-row");
      const input = make("input");
      input.type = "checkbox";
      input.checked = entrance.specialties.includes(name);
      input.addEventListener("change", () => {
        entrance.specialties = input.checked ? [...entrance.specialties, name] : entrance.specialties.filter((s) => s !== name);
        summary.textContent = `Fachrichtungen (${entrance.specialties.length})`;
      });
      row.dataset.terms = [name, ...(aliases[name] ?? [])].join(" ").toLowerCase();
      row.append(input, name);
      more.append(row);
    }
    const hint = field("Hinweis zur Anfahrt (optional)", entrance.hint, (v) => { entrance.hint = v; }, 120);
    hint.querySelector("input").placeholder = form.hint;
    const coords = coordinateInput(i);
    const pointRow = make("div", "coord-row");
    pointRow.append(pick, coords.open);
    box.append(
      field("Bezeichnung", entrance.label, (v) => { entrance.label = v; }, 60),
      pointRow,
      coords.panel,
      hint
    );
    if (form.specialties) box.append(more);
    if (entrances.length > 1) {
      const remove = make("button", "link-btn", "Zufahrt entfernen");
      remove.type = "button";
      remove.addEventListener("click", () => {
        entrances.splice(i, 1);
        active = 0;
        renderEntrances();
      });
      box.append(remove);
    }
    return box;
  }));
  drawPoints();
}

const simple = (v) => v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/koln|[^a-z0-9]/g, "");
const metres = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * Math.PI / 180)) * 111320;

function findDuplicates() {
  const name = simple($("name").value);
  const points = entrances.filter((e) => e.lat !== null);
  return known.filter((f) => {
    const other = simple(f.name);
    const sameName = name.length >= 5 && other.length >= 5 && (other.includes(name) || name.includes(other));
    const close = f.type === $("type").value && points.some((p) => f.entrances.some((e) => metres(p, e) < 150));
    return sameName || close;
  }).slice(0, 5);
}

function checkDuplicates() {
  const found = editId ? [] : findDuplicates(); // beim Bearbeiten fände der Eintrag sich selbst
  $("duplicates").hidden = !found.length;
  $("duplicateList").replaceChildren(...found.map((f) => make("li", "", f.name + " – " + f.address)));
  return found.length;
}

async function loadMine(user) {
  const snapshot = await getDocs(query(collection(db, "facilities"), where("authorUid", "==", user.uid)));
  const labels = { submitted: "Wartet auf Freigabe", approved: "Veröffentlicht", archived: "Abgelehnt oder archiviert" };
  $("mine").hidden = snapshot.empty;
  $("mineList").replaceChildren(...snapshot.docs.map((d) => {
    const entry = d.data();
    const card = make("article", "card");
    card.append(make("div", "area", labels[entry.status] ?? entry.status), make("h3", "", entry.name), make("p", "addr", entry.address + ", " + entry.city));
    if (entry.status === "submitted") {
      const button = make("button", "btn copy", "Zurückziehen");
      button.type = "button";
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await deleteDoc(doc(db, "facilities", d.id));
          await loadMine(user);
        } catch (error) {
          console.error(error);
          button.disabled = false;
        }
      });
      card.append(button);
    }
    return card;
  }));
}

async function loadKnown() {
  const [local, live] = await Promise.all([
    fetch("data/koeln.json?v=3").then((r) => r.json()),
    getDocs(query(collection(db, "facilities"), where("status", "==", "approved")))
  ]);
  specialties = local.specialties;
  aliases = local.aliases ?? {};
  known = [...local.facilities, ...live.docs.map((d) => clean(d.id, d.data())).filter(Boolean)];
}

function start() {
  $("type").replaceChildren(...Object.entries(TYPES).map(([value, label]) => {
    const option = make("option", "", label);
    option.value = value;
    return option;
  }));
  entrances = [newEntrance()];
  applyType();
  $("entryForm").hidden = false;
  map = L.map("pickMap").setView([50.9375, 6.9603], 11);
  addBaseMap(map);
  markers = L.layerGroup().addTo(map);
  map.on("click", (event) => setPoint(event.latlng.lat, event.latlng.lng));
  renderEntrances();
}

$("type").addEventListener("change", () => {
  // Automatisch vergebene Bezeichnungen passen sich der neuen Art an.
  if (!editId && entrances.length === 1 && isDefaultLabel(entrances[0].label)) {
    entrances[0].label = $("type").value === "krankenhaus" ? "Zentrale Notaufnahme" : "Zufahrt 1";
  }
  applyType();
  renderEntrances();
  checkDuplicates();
});

$("addEntrance").addEventListener("click", () => {
  if (entrances.length >= 20) return;
  entrances.push(newEntrance());
  active = entrances.length - 1;
  renderEntrances();
});
$("useLocation").addEventListener("click", () => navigator.geolocation.getCurrentPosition(
  (p) => { setPoint(p.coords.latitude, p.coords.longitude); map.setView([p.coords.latitude, p.coords.longitude], 17); },
  () => status("Standort konnte nicht abgerufen werden.", "error"),
  { enableHighAccuracy: true, timeout: 10000 }
));
$("name").addEventListener("input", checkDuplicates);

$("entryForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (entrances.some((e) => e.lat === null || !e.label.trim())) {
    return status("Jede Zufahrt braucht eine Bezeichnung und einen Punkt auf der Karte.", "error");
  }
  if (!editId && checkDuplicates() && !$("notDuplicate").checked) {
    return status("Bitte prüfe die ähnlichen Einträge oben.", "error");
  }
  $("send").disabled = true;
  const value = (id) => $(id).value.trim();
  const missing = editId && ["source", "reason"].find((id) => value(id).length < 3);
  if (missing) {
    $("send").disabled = false;
    $(missing).focus();
    return status("Bitte gib an, woher du das weißt und warum du etwas änderst.", "error");
  }
  if (editId) return save(value);
  try {
    await auth.currentUser.getIdToken(true);
    await submitEntry(db, auth.currentUser, account, {
      type: $("type").value, name: value("name"), altNames: [], address: value("street"), city: value("city"),
      district: value("district"), phone: value("phone"), note: value("note"), source: value("source"),
      entrances: entrances.map((e, i) => ({
        id: "e" + (i + 1), label: e.label.trim(), lat: e.lat, lon: e.lon, hint: e.hint.trim(),
        specialties: formFor().specialties ? e.specialties : []
      }))
    });
    window.notify?.("🆕 Neuer Eintrag wartet auf Freigabe", `**Name:** ${value("name")}`,
      `**Adresse:** ${value("street")}, ${value("city")}`, `**Quelle:** ${value("source")}`);
    event.target.reset();
    applyType();
    entrances = [];
    entrances = [newEntrance()];
    active = 0;
    renderEntrances();
    $("duplicates").hidden = true;
    status("Danke! Der Eintrag ist nach der Freigabe für alle sichtbar.", "success");
    await loadMine(auth.currentUser);
  } catch (error) {
    console.error(error);
    window.notify?.("⚠️ Fehler beim neuen Eintrag", error.code ?? error.message);
    status(error.code === "rettmax/limit"
      ? `Du hast diese Woche schon ${WEEKLY_LIMIT} Einträge eingereicht.`
      : "Der Eintrag konnte nicht gespeichert werden.", "error");
  } finally {
    $("send").disabled = false;
  }
});

async function save(value) {
  const after = {
    type: $("type").value, name: value("name"), address: value("street"), city: value("city"),
    district: value("district"), phone: value("phone"), note: value("note"), source: value("source"),
    // Unbekannte Felder einer Zufahrt (z. B. eigene Adresse) bleiben erhalten.
    entrances: entrances.map((e, i) => ({
      ...e.original, id: e.original?.id ?? "e" + Date.now() + i, label: e.label.trim(), lat: e.lat, lon: e.lon,
      hint: e.hint.trim(), specialties: formFor().specialties ? e.specialties : []
    }))
  };
  try {
    // Ein älteres Anmelde-Token kennt die bestätigte E-Mail noch nicht.
    await auth.currentUser.getIdToken(true);
    const result = await saveEdit(db, auth.currentUser, account, editId, original, after, value("reason"));
    status({
      saved: "Gespeichert.",
      pending: "Danke! Name, Adresse, Art und Zufahrten werden erst nach Freigabe durch einen Admin sichtbar.",
      nothing: "Du hast nichts geändert."
    }[result], result === "nothing" ? "" : "success");
    if (result !== "nothing") {
      window.notify?.(result === "pending" ? "✏️ Änderung wartet auf Freigabe" : "✏️ Eintrag bearbeitet",
        `**Eintrag:** ${after.name}`, `**Grund:** ${value("reason")}`, `**Quelle:** ${value("source")}`);
    }
    if (result !== "nothing") $("reason").value = $("source").value = "";
    const fresh = await getDoc(doc(db, "facilities", editId));
    original = fresh.data();
  } catch (error) {
    console.error(error);
    window.notify?.("⚠️ Fehler beim Bearbeiten", `${after.name}: ${error.code ?? error.message}`);
    status("Die Änderung konnte nicht gespeichert werden (" + (error.code ?? error.message) + ")."
      + (error.code === "permission-denied" ? " Bitte lade die Seite neu und versuche es noch einmal." : ""), "error");
  } finally {
    $("send").disabled = false;
  }
}

async function loadEdit() {
  const snapshot = await getDoc(doc(db, "facilities", editId));
  if (!snapshot.exists()) throw new Error("Eintrag nicht gefunden");
  original = snapshot.data();
  document.querySelector("h1").textContent = "Eintrag bearbeiten";
  $("send").textContent = "Änderung speichern";
  $("reasonBox").hidden = false;
  $("reason").required = true;
  const ids = { type: "type", name: "name", street: "address", city: "city", district: "district", phone: "phone", note: "note" };
  for (const [id, key] of Object.entries(ids)) $(id).value = original[key] ?? "";
  entrances = original.entrances.map((e) => ({
    original: e, label: e.label ?? "", lat: e.lat, lon: e.lon, hint: e.hint ?? "", specialties: [...(e.specialties ?? [])]
  }));
  applyType();
  renderEntrances();
  if (entrances.length) map.setView([entrances[0].lat, entrances[0].lon], 16);
}

onAuthStateChanged(auth, async (user) => {
  if (account) return location.reload(); // Kontowechsel
  $("toAccount").hidden = true;
  const stop = (message) => { notice(message); $("toAccount").hidden = false; };
  if (!user) return stop("Zum Anlegen brauchst du ein Konto.");
  try {
    if (!user.emailVerified) {
      await user.reload();
      if (!user.emailVerified) return stop("Bitte bestätige zuerst deine E-Mail-Adresse.");
      await user.getIdToken(true);
    }
    account = await loadAccount(db, user);
    if (!account) return stop("Wähle zuerst deinen Benutzernamen.");
    if (account.locked) return stop("Dein Konto ist gesperrt.");
    await loadKnown();
    start();
    if (editId) await loadEdit();
    else await loadMine(user);
    notice("");
  } catch (error) {
    console.error(error);
    notice("Laden fehlgeschlagen. Bitte Seite neu laden.");
  }
});
