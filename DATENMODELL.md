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

`data/koeln.json` enthält die Kölner Startdaten. Die Seite liest direkt aus dieser Datei.
Zufahrten und Fachrichtungen müssen noch fachlich geprüft werden.

## Noch offen
- Oberfläche auf die neue Datenbank umstellen
- Import der Startdaten
- Dublettenprüfung beim Anlegen
- Wochenlimit, Quarantäne, Kontosperre
- Automatisches Freischalten nach 14 Tagen und 3 Beiträgen (bis dahin `trusted`)

**Achtung:** Die Oberfläche (`index.html`) liest aus `data/koeln.json`, noch nicht aus Firestore.

## Konten

- `users/{uid}`: `username`, `createdAt`. Lesbar für das eigene Konto und Admins.
- `usernames/{name klein}`: `uid`. Reserviert den Namen, damit er nur einmal vergeben wird.
- `banned/{uid}`: `by`, `createdAt`. Nur Admins sperren und entsperren; Admins sind nicht sperrbar.
- Schreiben (melden, anlegen, ändern) braucht: bestätigte E-Mail, Benutzername, keine Sperre.
