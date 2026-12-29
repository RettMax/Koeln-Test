// Erzeugt data/koeln.json aus den Listen in koeln.html.
// Aufruf: node scripts/migrate-koeln.mjs
import { readFileSync, writeFileSync } from "node:fs";

const html = readFileSync(new URL("../koeln.html", import.meta.url), "utf8");
const grab = (name) =>
  new Function("return " + html.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`))[1])();
const data = grab("data");
const specs = grab("specialtyData");

const types = { ZNA: "krankenhaus", Dialyse: "dialyse", Wachen: "wache", Weitere: "weitere" };
const slug = (s) =>
  s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const specsFor = (name) => {
  const hit = specs.find((s) => s.name === name);
  if (!hit) throw new Error("Keine Fachrichtungen für " + name);
  return [...hit.specialties];
};
const entrance = (label, src, specialties = [], hint = "") =>
  ({ id: slug(label), label, lat: src.lat, lon: src.lon, hint, specialties });
const facility = (type, name, src, entrances, note = "") => ({
  id: slug(name), type, name, altNames: [], address: src.addr, city: "Köln",
  district: src.area ?? "", phone: "", note, source: src.src ?? "", entrances
});

const facilities = [];
for (const d of data) {
  if (d.name.startsWith("Uniklinik –")) continue; // werden Zufahrten der Uniklinik
  if (d.cat === "ZNA") {
    const name = d.name.replace(" – Zentrale Notaufnahme", "");
    facilities.push(facility("krankenhaus", name, d,
      [entrance("Zentrale Notaufnahme", d, specsFor(name))], d.note));
  } else if (d.name === "Alexianer Krankenhaus Köln") {
    facilities.push(facility("krankenhaus", d.name, d,
      [entrance("Haupteingang", d, specsFor(d.name))]));
  } else {
    facilities.push(facility(types[d.cat], d.name, d, [entrance("Zufahrt", d)], d.note));
  }
}

// Uniklinik: eigene Zufahrten je Fachrichtung.
const uni = facilities.find((f) => f.name === "Uniklinik Köln");
const ownEntrances = {
  "Uniklinik – Bettenhaus": ["Kardiologie", "Onkologie"],
  "Uniklinik – Anfahrt 1": ["HNO", "Augenheilkunde"],
  "Uniklinik – Anfahrt 2": ["Psychiatrie", "Neurologie", "Pädiatrie"],
  "Uniklinik – Frauenklinik": ["Gynäkologie"]
};
for (const [name, list] of Object.entries(ownEntrances)) {
  const d = data.find((x) => x.name === name);
  const main = uni.entrances[0];
  main.specialties = main.specialties.filter((s) => !list.includes(s));
  uni.entrances.push(entrance(name.replace("Uniklinik – ", ""), d, list, d.note));
}

// Kinderklinik Porz ist Teil desselben Hauses (ein Eintrag je Einrichtung).
const porz = facilities.find((f) => f.name === "Krankenhaus Porz am Rhein");
porz.entrances[0].specialties = [...new Set(
  [...porz.entrances[0].specialties, ...specsFor("Krankenhaus Porz am Rhein – Kinderklinik")])];

// Nur in der Fachrichtungsliste vorhanden: Koordinaten sind ungeprüft.
for (const name of ["St. Agatha Krankenhaus Köln-Niehl", "Klinik Alteburger Straße"]) {
  const s = specs.find((x) => x.name === name);
  facilities.push(facility("krankenhaus", name, s,
    [entrance("Haupteingang", s, [...s.specialties], "Koordinaten ungeprüft")], "Bitte Zufahrt prüfen."));
}

const specialties = [...new Set(facilities.flatMap((f) => f.entrances.flatMap((e) => e.specialties)))]
  .sort((a, b) => a.localeCompare(b, "de"));
writeFileSync(new URL("../data/koeln.json", import.meta.url),
  JSON.stringify({ specialties, facilities }, null, 2) + "\n");
console.log(facilities.length, "Einrichtungen,", specialties.length, "Fachrichtungen");
