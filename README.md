# 💶 Finanzplaner

Ein schlanker, selbst gehosteter Finanzplaner für zu Hause: läuft als Docker-Container (z. B. auf NAS, Raspberry Pi oder Heimserver) und lässt sich auf Handy und PC als App (PWA) installieren.

- **Onboarding**: geführte Ersteinrichtung (Name, Konten, Budgets, Fixkosten, Sparziel, Passwort, Benachrichtigungen) – jederzeit wiederholbar
- **Übersicht**: Vermögen, Prognose zum Monatsende, Tagesbudget, Einnahmen/Ausgaben/Sparquote, Konten, anstehende Zahlungen, Budgets, 12-Monats-Verlauf, Ausgaben nach Kategorie
- **Buchungen**: Einnahmen, Ausgaben und Umbuchungen, Schnellauswahl häufiger Buchungen, automatische Kategorie aus dem Verwendungszweck, „Rückgängig“ nach dem Löschen, Suche und Filter
- **Planung**: Daueraufträge (wöchentlich bis jährlich, werden automatisch gebucht), Monatsbudgets pro Kategorie, Sparziele mit berechneter Sparrate
- **Auswertung**: 3/6/12/24 Monate, Vergleich zum Vorzeitraum, Sparquote, Vermögensverlauf, größte Ausgaben
- **Push-Nachrichten**: fällige Zahlungen, Budget-Warnungen (80 % / 100 %), tägliche Erinnerung, Wochenübersicht, Warnung bei niedrigem Kontostand – direkt vom Server, auch bei geschlossener App
- **Einstellungen**: Name, Währung, Design (Hell/Dunkel/System, 7 Akzentfarben), Benachrichtigungen, Konten, Kategorien, Passwort ändern, CSV-Export, Sicherung/Wiederherstellung, Zurücksetzen
- **PWA**: für das Handy optimiert (Navigation unten, Bottom-Sheets, Wisch-Gesten), installierbar, offline lesbar
- **Schutz**: Passwort per Umgebungsvariable oder direkt in der App festlegbar

Technik: Node.js 24 ohne externe Abhängigkeiten, SQLite (in Node eingebaut), Oberfläche aus reinem HTML/CSS/JS. Das Image ist klein und läuft auf `amd64` und `arm64`.

## Schnellstart mit Docker Compose

```bash
git clone https://github.com/FinnH2008/finanzplaner.git
cd finanzplaner
docker compose up -d --build
```

Danach im Browser öffnen: `http://<IP-deines-Servers>:7786`. Beim ersten Öffnen startet die Einrichtung (Name, Konten, Budgets …) und du legst dort dein Passwort fest – es gibt kein Standardpasswort. Öffne die Adresse deshalb gleich nach dem Start selbst.

Die Daten liegen in `./data/finanzplaner.db` neben der `docker-compose.yml`.

### Aktualisieren

```bash
git pull
docker compose up -d --build
```

## Einstellungen (Umgebungsvariablen)

| Variable        | Standard        | Bedeutung |
|-----------------|-----------------|-----------|
| `APP_PASSWORD`  | *(leer)*        | Optional: festes Passwort. Ohne Angabe legst du es in der Einrichtung bzw. unter Einstellungen → Sicherheit fest. Platzhalter wie `bitte-aendern` werden ignoriert. |
| `PORT`          | `8080`          | Port im Container |
| `TZ`            | `Europe/Berlin` | Zeitzone (bestimmt, was „heute“ ist, wichtig für Daueraufträge) |
| `COOKIE_SECURE` | `false`         | Auf `true` setzen, wenn die App nur über HTTPS erreichbar ist |
| `SESSION_DAYS`  | `30`            | Wie lange man angemeldet bleibt |
| `DATA_DIR`      | `/data`         | Speicherort der Datenbank im Container |
| `VAPID_SUBJECT` | `mailto:finanzplaner@example.com` | Kontakt-Adresse, die bei Push-Nachrichten mitgesendet wird (am besten deine echte E-Mail) |
| `PUSH_EXTRA_HOSTS` | *(leer)* | Komma-getrennte zusätzliche Push-Dienst-Domains (z. B. für selbst gehostete UnifiedPush-Server) |
| `PUID` / `PGID` | `1000`          | Benutzer- und Gruppen-ID, der die Dateien in `./data` gehören (der Server gibt danach seine Root-Rechte ab) |

## Als App installieren (PWA)

Browser installieren eine PWA vollständig (mit Offline-Modus) nur über **HTTPS** oder über `localhost`. Über eine reine LAN-Adresse wie `http://192.168.1.10:7786` funktioniert die App ganz normal im Browser, bietet aber meist kein „Installieren“ an.

Möglichkeiten für HTTPS zu Hause:

- **Reverse Proxy** mit Zertifikat, z. B. [Caddy](https://caddyserver.com/), Nginx Proxy Manager oder Traefik
- **Tailscale** mit `tailscale serve` (gültiges HTTPS-Zertifikat, nur in deinem privaten Netz erreichbar)

Dann `COOKIE_SECURE: "true"` setzen.

- **Android/Chrome**: Menü → „App installieren“ (oder unter *Einstellungen → App installieren*)
- **iPhone/iPad (Safari)**: Teilen → „Zum Home-Bildschirm“
- **Desktop (Chrome/Edge)**: Installieren-Symbol in der Adressleiste

Beispiel `Caddyfile`:

```
finanzen.example.de {
    reverse_proxy finanzplaner:8080
}
```

## Push-Benachrichtigungen

1. App über **HTTPS** erreichbar machen (siehe oben) – Browser erlauben Push sonst nicht.
2. In der App: *Einstellungen → Benachrichtigungen → Aktivieren* und die Abfrage des Browsers bestätigen.
3. **iPhone/iPad**: App zuerst zum Home-Bildschirm hinzufügen und von dort öffnen (iOS 16.4 oder neuer).
4. Mit „Testnachricht senden“ prüfen, ob alles ankommt.

Der Server prüft jede Minute, welche Hinweise fällig sind, und sendet sie verschlüsselt (Web Push, VAPID) über den Push-Dienst deines Browsers/Herstellers. Dafür braucht der Container ausgehenden Internetzugang. Die Schlüssel werden beim ersten Start erzeugt und in der Datenbank gespeichert.

## Datensicherung

- In der App unter **Einstellungen → Daten → Sicherung (JSON)** herunterladen, und über „Sicherung einspielen“ wiederherstellen.
- Oder einfach den Ordner `./data` sichern. Für eine konsistente Kopie im laufenden Betrieb:
  ```bash
  docker compose exec finanzplaner node -e "new (require('node:sqlite').DatabaseSync)('/data/finanzplaner.db').exec(\"VACUUM INTO '/data/backup.db'\")"
  ```

## Bedienung: Tipps

- **＋-Knopf** (oder Taste `n`): neue Buchung. Mit „Regelmäßig wiederholen“ wird daraus direkt ein Dauerauftrag.
- **Monat wechseln**: Pfeile oben oder die Pfeiltasten. Ein Klick auf einen Balken im Verlauf springt in diesen Monat.
- **Budgets**: unter *Planung* auf eine Kategorie tippen und ein Monatsbudget eintragen.
- **Daueraufträge**: Neue Aufträge starten mit dem nächsten Termin ab heute. Mit „Vergangene Termine nachbuchen“ werden auch Termine seit dem ersten Termin angelegt.
- **Wischen** nach links/rechts wechselt den Monat.
- **Konto antippen** in der Übersicht: zeigt alle Buchungen dieses Kontos.
- Beträge können mit Komma oder Punkt eingegeben werden (`12,50`, `1.234,56`).

## Entwicklung

```bash
npm run dev    # startet mit Auto-Reload auf http://localhost:8080, Daten in ./data
npm test       # API- und Logik-Tests
```

Voraussetzung: Node.js ≥ 22.13 (für das eingebaute `node:sqlite`).

### Aufbau

```
server/
  index.js    HTTP-Server, Anmeldung, Scheduler, statische Dateien
  api.js      REST-Endpunkte und Validierung
  service.js  Daueraufträge, Salden, Übersicht und Prognose
  reports.js  Auswertungen und Buchungsvorschläge
  settings.js Einstellungen und Passwort-Hash
  push.js     Web Push (VAPID, Verschlüsselung)
  notify.js   Regeln für Benachrichtigungen
  db.js       SQLite-Schema und Standardkategorien
public/       PWA (index.html, css/, js/ mit views/, sw.js, manifest)
test/         Tests (node:test)
```

Beträge werden intern immer als ganze Cent gespeichert, damit keine Rundungsfehler entstehen.
