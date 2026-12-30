// Setzt den Discord-Webhook in discord.js ein. Die Adresse wird nie ausgegeben.
import { readFileSync, writeFileSync } from "node:fs";

const url = (process.env.DISCORD_WEBHOOK ?? "").trim().replace(/^["']+|["']+$/g, "");
if (!url) {
  console.log("::warning::Das Secret DISCORD_WEBHOOK fehlt, es werden keine Discord-Nachrichten gesendet.");
} else if (!/^https:\/\/((ptb|canary)\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url)) {
  console.log("::warning::DISCORD_WEBHOOK sieht nicht nach einer Webhook-Adresse aus, nicht eingesetzt.");
} else {
  writeFileSync("discord.js",
    readFileSync("discord.js", "utf8").replace("__DISCORD_WEBHOOK__", Buffer.from(url).toString("base64")));
  console.log("Discord-Webhook eingesetzt.");
  // Nur abfragen, ob es den Webhook noch gibt. Das verschickt keine Nachricht.
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    await response.text();
    console.log(response.ok ? "Discord kennt den Webhook: HTTP 200"
      : `::warning::Discord lehnt den Webhook ab: HTTP ${response.status}. Gelöscht oder falsch kopiert?`);
  } catch (error) {
    console.log("::warning::Webhook nicht prüfbar: " + error.message);
  }
}
