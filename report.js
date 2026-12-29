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

$("grid").addEventListener("click", async (event) => {
  const button = event.target.closest(".report-btn");
  if (!button) return;
  facility = { id: button.dataset.id, name: button.dataset.name };
  // Nach dem Klick auf den Bestätigungslink muss der Status neu geladen werden.
  if (user && !user.emailVerified) {
    await user.reload();
    if (user.emailVerified) await user.getIdToken(true);
  }
  let problem = user?.emailVerified ? "" : "Zum Melden brauchst du ein Konto mit bestätigter E-Mail-Adresse.";
  if (!problem) {
    try {
      const account = await loadAccount(db, user);
      if (!account) problem = "Wähle zuerst deinen Benutzernamen.";
      else if (account.locked) problem = "Dein Konto ist gesperrt.";
    } catch (error) {
      console.error(error);
      problem = "Dein Konto konnte nicht geladen werden (" + (error.code ?? error.message) + ").";
    }
  }
  const allowed = !problem;
  $("reportProblem").textContent = problem;
  $("reportTarget").textContent = facility.name;
  $("reportForm").hidden = !allowed;
  $("reportLogin").hidden = allowed;
  setStatus("");
  $("reportModal").style.display = "flex";
});

$("reportClose").addEventListener("click", () => { $("reportModal").style.display = "none"; });

$("reportForm").addEventListener("submit", async (event) => {
  event.preventDefault();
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
    event.target.reset();
    event.target.hidden = true;
    setStatus("Danke! Die Meldung ist bei den Admins angekommen.", "success");
  } catch (error) {
    console.error(error);
    setStatus("Die Meldung konnte nicht gesendet werden (" + (error.code ?? error.message) + ").", "error");
  } finally {
    $("reportSend").disabled = false;
  }
});
