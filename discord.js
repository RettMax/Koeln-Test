// Debug- und Admin-Nachrichten an Discord. Die Adresse setzt .github/discord-webhook.mjs erst beim
// Veröffentlichen ein (Secret DISCORD_WEBHOOK). Ohne sie passiert nichts.
import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";

const ENCODED = "__DISCORD_WEBHOOK__";
const url = ENCODED.startsWith("__") ? "" : atob(ENCODED);

if (url && window.RETTMAX_FIREBASE_CONFIG) {
  const app = getApps().length ? getApp() : initializeApp(window.RETTMAX_FIREBASE_CONFIG);
  const auth = getAuth(app);
  const db = getFirestore(app);

  // Nur lesen: loadAccount könnte hier mitten in einer Registrierung ein Konto anlegen.
  const names = new Map();
  const usernameOf = async (user) => {
    if (!names.has(user.uid)) {
      try {
        const name = (await getDoc(doc(db, "users", user.uid))).data()?.username;
        if (name) names.set(user.uid, name);
      } catch (error) {
        console.warn(error);
      }
    }
    return names.get(user.uid) ?? user.displayName ?? "ohne Benutzername";
  };
  onAuthStateChanged(auth, (user) => { if (user) usernameOf(user); });

  window.notify = async (title, ...lines) => {
    await auth.authStateReady();
    const user = auth.currentUser;
    const who = user ? await usernameOf(user) : "nicht angemeldet";
    const content = [`**${title}**`, ...lines.filter(Boolean), `**Nutzer:** ${who}`].join("\n").slice(0, 1900);
    // Liefert, ob die Nachricht angekommen ist (für das Feedback-Formular).
    try {
      const response = await fetch(url, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        // Keine Erwähnungen: Texte von Nutzern sollen niemanden anpingen können.
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
      });
      if (!response.ok) console.warn("Discord lehnt ab: HTTP " + response.status);
      return response.ok;
    } catch (error) {
      console.warn("Discord nicht erreichbar", error);
      return false;
    }
  };
}
