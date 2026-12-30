// "Melden" an jedem Eintrag: schreibt eine Meldung nach Firestore (Sammlung "reports").
import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { getFirestore, collection, addDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";

import { loadAccount } from "./account.js";

const app = getApps().length ? getApp() : initializeApp(window.RETTMAX_FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = (id) => document.getElementById(id);
let user = null;
let facility = null;
onAuthStateChanged(auth, (u) => { user = u; });

function setStatus(message, kind = "") {
  $("reportStatus").textContent = message;
  $("reportStatus").className = "auth-status " + kind;
}

// Liefert, warum nicht gemeldet werden kann ("" = alles in Ordnung).
async function findProblem() {
  await auth.authStateReady(); // direkt nach dem Seitenaufruf ist die Anmeldung noch nicht geladen
  // Nach dem Klick auf den Bestätigungslink muss der Status neu geladen werden.
  if (user && !user.emailVerified) {
    await user.reload();
    if (user.emailVerified) await user.getIdToken(true);
  }
  if (!user?.emailVerified) return "Zum Melden brauchst du ein Konto mit bestätigter E-Mail-Adresse.";
  const account = await loadAccount(db, user);
  if (!account) return "Wähle zuerst deinen Benutzernamen.";
  return account.locked ? "Dein Konto ist gesperrt." : "";
}

let request = 0;
$("grid").addEventListener("click", async (event) => {
  const button = event.target.closest(".report-btn");
  if (!button) return;
  facility = { id: button.dataset.id, name: button.dataset.name };
  // Das Fenster erscheint sofort; auf dem Handy kann die Prüfung einige Sekunden dauern.
  const current = ++request;
  $("reportTarget").textContent = facility.name;
  $("reportForm").hidden = true;
  $("reportLogin").hidden = true;
  setStatus("Konto wird geprüft …");
  if (!$("reportModal").open) $("reportModal").showModal();
  let problem;
  try {
    problem = await findProblem();
  } catch (error) {
    console.error(error);
    problem = "Dein Konto konnte nicht geladen werden (" + (error.code ?? error.message) + ").";
  }
  if (current !== request) return; // inzwischen geschlossen oder neu geöffnet
  $("reportProblem").textContent = problem;
  $("reportForm").hidden = Boolean(problem);
  $("reportLogin").hidden = !problem;
  setStatus("");
});

// Erst die Tastatur schließen, dann das Fenster.
$("reportClose").addEventListener("click", () => { document.activeElement?.blur(); $("reportModal").close(); });
$("reportModal").addEventListener("close", () => { request++; window.scrollTo(0, 0); });
// iOS lässt die Seite nach dem Schließen der Tastatur verschoben stehen; Tipper landen dann daneben.
$("reportModal").addEventListener("focusout", () => setTimeout(() => {
  if (!$("reportModal").contains(document.activeElement) || document.activeElement.tagName === "BUTTON") window.scrollTo(0, 0);
}, 50));

$("reportForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  document.activeElement?.blur(); // Tastatur weg, damit die Bestätigung bedienbar ist
  $("reportSend").disabled = true;
  try {
    // Ein älteres Anmelde-Token kennt die bestätigte E-Mail noch nicht.
    await user.getIdToken(true);
    await addDoc(collection(db, "reports"), {
      facilityId: facility.id,
      facilityName: facility.name,
      reason: $("reportReason").value,
      text: $("reportText").value.trim(),
      authorUid: user.uid,
      status: "open",
      createdAt: serverTimestamp()
    });
    window.notify?.("🚩 Neue Meldung", `**Eintrag:** ${facility.name}`,
      `**Grund:** ${$("reportReason").selectedOptions[0].text}`, $("reportText").value.trim());
    event.target.reset();
    event.target.hidden = true;
    setStatus("Danke! Die Meldung ist bei den Admins angekommen.", "success");
  } catch (error) {
    console.error(error);
    window.notify?.("⚠️ Fehler beim Melden", `${facility.name}: ${error.code ?? error.message}`);
    setStatus("Die Meldung konnte nicht gesendet werden (" + (error.code ?? error.message) + ").", "error");
  } finally {
    $("reportSend").disabled = false;
  }
});
