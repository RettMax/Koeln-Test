# Datenmodell

Eine gemeinsame Datenbank für alle Städte.

| Sammlung | Inhalt |
|---|---|
| `facilities/{id}` | Einrichtung mit Zufahrten (`entrances`), Status `submitted`, `approved`, `archived` |
| `facilities/{id}/changes/{cid}` | Versionsverlauf: `patch`, `previous`, `status`, Autor, Entscheider |
| `reports/{id}` | Meldungen, nur für Admins lesbar |
| `admins/{uid}` | Admins, Pflege nur in der Firebase-Konsole |
| `trusted/{uid}` | Konten, die als Autor fremde Änderungen freigeben dürfen (setzt ein Admin) |

Sofort sichtbar: `phone`, `note`, `district`, `altNames`.
Freigabe nötig: `type`, `name`, `address`, `city`, `entrances`.

`data/koeln.json` enthält die Kölner Startdaten (erzeugt mit `scripts/migrate-koeln.mjs`).
Zufahrten und Fachrichtungen müssen noch fachlich geprüft werden.

## Noch offen
- Oberfläche auf die neue Datenbank umstellen
- Import der Startdaten
- Dublettenprüfung beim Anlegen
- Wochenlimit, Quarantäne, Kontosperre
- Automatisches Freischalten nach 14 Tagen und 3 Beiträgen (bis dahin `trusted`)

**Achtung:** `firestore.rules` noch nicht veröffentlichen. Dashboard und Server-Seiten
des Prototyps funktionieren mit den neuen Regeln nicht mehr.
