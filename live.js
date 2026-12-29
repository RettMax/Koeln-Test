// Freigegebene Einträge aus Firestore zu den Zielen der Übersicht hinzufügen.
import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getFirestore, collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { clean } from "./entries.js";

const app = getApps().length ? getApp() : initializeApp(window.RETTMAX_FIREBASE_CONFIG);
getDocs(query(collection(getFirestore(app), "facilities"), where("status", "==", "approved")))
  .then((snapshot) => window.addFacilities(snapshot.docs.map((d) => clean(d.id, d.data())).filter(Boolean)))
  .catch(console.error);
