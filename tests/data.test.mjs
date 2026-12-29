import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { facilities } = JSON.parse(readFileSync(new URL("../data/koeln.json", import.meta.url)));
const all = (f) => f.entrances.flatMap((e) => e.specialties);
const get = (name) => facilities.find((f) => f.name === name);

test("IDs sind eindeutig", () => {
  assert.equal(new Set(facilities.map((f) => f.id)).size, facilities.length);
});
test("LVR-Klinik hat nur ihre eigenen Fachrichtungen", () => {
  assert.deepEqual(all(get("LVR-Klinik Köln")),
    ["Psychiatrie", "Psychotherapie", "Gerontopsychiatrie", "Suchtbehandlung"]);
});
test("jede Zufahrt liegt im Raum Köln", () => {
  for (const f of facilities) for (const e of f.entrances) {
    assert.ok(e.lat > 50.8 && e.lat < 51.1 && e.lon > 6.75 && e.lon < 7.2, f.name);
  }
});
test("Uniklinik: HNO führt zu Anfahrt 1", () => {
  const e = get("Uniklinik Köln").entrances.filter((x) => x.specialties.includes("HNO"));
  assert.deepEqual(e.map((x) => x.label), ["Anfahrt 1"]);
});

test("Spitznamen gehören zu vorhandenen Fachrichtungen", async () => {
  const { readFileSync } = await import("node:fs");
  const data = JSON.parse(readFileSync(new URL("../data/koeln.json", import.meta.url), "utf8"));
  for (const name of Object.keys(data.aliases)) assert.ok(data.specialties.includes(name), name);
});
