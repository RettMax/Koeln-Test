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

Ein Dokument je Konto: `users/{uid}`.

| Feld | Inhalt |
|---|---|
| `username`, `email`, `createdAt`, `lastLoginAt` | Kontoinformationen |
| `locked`, `lockedAt`, `lockedBy`, `lockReason` | Sperre |
| `entries` | IDs der veröffentlichten Einträge (die Einträge liegen in `facilities`) |
| `trusted` | darf als Autor fremde Änderungen am eigenen Eintrag freigeben |
| `rights` | Booleans: `addAdmins`, `lockUsers`, `deleteEntries`, `approveEntries`, `approveChanges`, `handleReports` |

Jedes neue Konto bekommt alle Rechte als `false`. Niemand ändert die eigenen Rechte.
`users/_namen` (Name klein → uid) sorgt dafür, dass jeder Benutzername nur einmal vergeben wird.
Die alten Sammlungen `admins`, `banned`, `trusted` und `usernames` werden nicht mehr benötigt, sobald
alle Konten einmal angemeldet waren.

## Neue Einträge

`eintrag.html` legt einen Eintrag mit `status: submitted` an; im Admin-Bereich wird er freigegeben
(`approved`) oder abgelehnt (`archived`). Höchstens 5 neue Einträge in 7 Tagen je Konto
(`users/{uid}`: `weekStart`, `weekCount`, `lastSubmission`); Konten mit `approveEntries` sind ausgenommen.
Die Dublettenprüfung (ähnlicher Name oder Zufahrt näher als 150 m) ist nur ein Hinweis in der Oberfläche.

## Bearbeiten und Admin-Bereich

- `eintrag.html?id=…`: Telefon, Hinweis, Stadtteil ändern sich sofort; Art, Name, Adresse und Zufahrten werden
  Vorschläge unter `facilities/{id}/changes`. Konten mit `approveChanges` speichern direkt (`editedBy`, `editedAt`).
- Der Import im Admin-Bereich übernimmt `data/koeln.json` nach Firestore. Ab dann zeigt die Übersicht nur noch Firestore.
- Jede Bearbeitung braucht einen Grund (3–300 Zeichen): `reason` am Vorschlag, bei direkten Admin-Änderungen `editReason` am Eintrag.
