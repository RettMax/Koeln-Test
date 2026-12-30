// Setzt den MapTiler-Schlüssel in map-config.js ein und prüft ihn mit einer Testkachel.
// Der Schlüssel selbst wird nie ausgegeben.
import { readFileSync, writeFileSync } from "node:fs";

const secret = (process.env.MAPTILER_KEY ?? "").trim();
if (!secret) {
  console.log("::warning::Das Secret MAPTILER_KEY fehlt, die Seite zeigt die Ersatzkarte.");
  process.exit(0);
}
// Verträgt auch eine eingefügte Adresse (…?key=XYZ#…) oder Anführungszeichen.
const key = secret.match(/key=([^&#\s"']+)/)?.[1] ?? secret.replace(/^["']+|["']+$/g, "");
console.log(`Secret: ${secret.length} Zeichen, verwendeter Schlüssel: ${key.length} Zeichen, `
  + `nur Buchstaben und Ziffern: ${/^[A-Za-z0-9]+$/.test(key)}, bereinigt: ${key !== secret}`);
writeFileSync("map-config.js", readFileSync("map-config.js", "utf8").replace("__MAPTILER_KEY__", () => key));

// Je eine Testkachel so, wie sie die Adressen der Seite anfragen würden.
for (const origin of ["https://rettmax.github.io", "https://rettmax.de", "https://www.rettmax.de"]) {
  try {
    const response = await fetch(`https://api.maptiler.com/tiles/satellite-v2/10/531/342.jpg?key=${encodeURIComponent(key)}`,
      { headers: { Origin: origin, Referer: origin + "/" }, signal: AbortSignal.timeout(15000) });
    const type = response.headers.get("content-type") ?? "";
    // Antwort immer ganz lesen, sonst bleibt die Verbindung offen und das Skript endet nicht.
    const body = await response.text();
    const detail = type.startsWith("image/") ? "" : " – " + body.split(key).join("***").slice(0, 200);
    console.log(`${response.ok ? "" : "::warning::"}Testkachel für ${origin}: HTTP ${response.status} ${type}${detail}`);
  } catch (error) {
    console.log("::warning::Testkachel nicht abrufbar: " + error.message);
  }
}
