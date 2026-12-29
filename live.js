// Freigegebene Einträge aus Firestore zu den Zielen der Übersicht hinzufügen.
import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getFirestore, collection, onSnapshot, query, where } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { clean } from "./entries.js";

const app = getApps().length ? getApp() : initializeApp(window.RETTMAX_FIREBASE_CONFIG);
// onSnapshot: neue Freigaben erscheinen auch in bereits geöffneten Seiten.
onSnapshot(
  query(collection(getFirestore(app), "facilities"), where("status", "==", "approved")),
  (snapshot) => window.addFacilities(snapshot.docs.map((d) => clean(d.id, d.data())).filter(Boolean)),
  console.error
);
