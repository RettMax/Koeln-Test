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

for (const path of ["tiles/satellite-v2/10/531/342.jpg", "maps/hybrid/10/531/342.jpg"]) {
  try {
    const response = await fetch(`https://api.maptiler.com/${path}?key=${encodeURIComponent(key)}`,
      { headers: { Origin: "https://rettmax-5bc4d.web.app", Referer: "https://rettmax-5bc4d.web.app/" } });
    const type = response.headers.get("content-type") ?? "";
    const detail = type.startsWith("image/") ? "" : " – " + (await response.text()).split(key).join("***").slice(0, 200);
    console.log(`${response.ok ? "" : "::warning::"}Testkachel ${path}: HTTP ${response.status} ${type}${detail}`);
  } catch (error) {
    console.log("::warning::Testkachel nicht abrufbar: " + error.message);
  }
}
