// Für den Live-Stand: schreibt auth-config.js aus dem Secret FIREBASE_CONFIG und prüft, dass
// Konfiguration und Dienstkonto zum selben Projekt gehören. Gibt die Projekt-ID an den Workflow.
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

const stop = (message) => { console.log("::error::" + message); process.exit(1); };
const source = process.env.FIREBASE_CONFIG_SECRET ?? "";
if (!source.trim()) stop("Das Secret FIREBASE_CONFIG fehlt oder ist leer.");

// Versteht den kopierten Codeblock aus der Konsole ebenso wie reines JSON.
const config = {};
for (const [, key, value] of source.matchAll(
  /["']?\b(apiKey|authDomain|projectId|storageBucket|messagingSenderId|appId|measurementId|databaseURL)\b["']?\s*:\s*["']([^"']+)["']/g)) {
  config[key] = value;
}
for (const key of ["apiKey", "authDomain", "projectId", "appId"]) {
  if (!config[key]) stop(`In FIREBASE_CONFIG fehlt "${key}".`);
}
if (!/^[a-z0-9-]+$/.test(config.projectId)) stop("Die projectId in FIREBASE_CONFIG sieht falsch aus.");
if (config.projectId === "rettmax-5bc4d") stop("FIREBASE_CONFIG zeigt auf das Testprojekt.");

let account;
try { account = JSON.parse(process.env.SERVICE_ACCOUNT ?? ""); } catch { stop("FIREBASE_SERVICE_ACCOUNT fehlt oder ist kein vollständiges JSON."); }
if (account.project_id !== config.projectId) {
  stop(`Das Dienstkonto gehört zu "${account.project_id}", die Konfiguration zu "${config.projectId}".`);
}

writeFileSync("auth-config.js", "// Beim Veröffentlichen aus dem Secret FIREBASE_CONFIG erzeugt.\n"
  + `window.RETTMAX_FIREBASE_CONFIG = ${JSON.stringify(config, null, 2)};\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `project=${config.projectId}\n`);
console.log("Live-Projekt: " + config.projectId);
