# 💶 Finanzplaner

Ein schlanker, selbst gehosteter Finanzplaner für zu Hause: läuft als Docker-Container (z. B. auf NAS, Raspberry Pi oder Heimserver) und lässt sich auf Handy und PC als App (PWA) installieren.

- **Übersicht**: Vermögen, Prognose zum Monatsende, Einnahmen/Ausgaben/Sparquote, 12-Monats-Verlauf, Ausgaben nach Kategorie
- **Buchungen**: Einnahmen, Ausgaben und Umbuchungen zwischen Konten, mit Suche und Filtern
- **Daueraufträge**: Miete, Gehalt, Abos, Versicherungen usw. (wöchentlich bis jährlich), werden automatisch gebucht
- **Planung**: Fixkosten pro Monat, frei verfügbares Geld, Monatsbudgets pro Kategorie, Termine der nächsten 60 Tage
- **Sparziele**: mit Zieldatum und berechneter monatlicher Sparrate
- **Konten**: Girokonto, Tagesgeld, Bargeld, Kreditkarte, Depot …
- **Daten**: CSV-Export (Excel-tauglich), JSON-Sicherung und Wiederherstellung
- **PWA**: installierbar, funktioniert im Hell- und Dunkelmodus, zeigt offline die zuletzt geladenen Daten
- **Schutz**: optionale Anmeldung per Passwort

Technik: Node.js 24 ohne externe Abhängigkeiten, SQLite (in Node eingebaut), Oberfläche aus reinem HTML/CSS/JS. Das Image ist klein und läuft auf `amd64` und `arm64`.

## Schnellstart mit Docker Compose

```bash
git clone https://github.com/FinnH2008/finanzplaner.git
cd finanzplaner
# Passwort in docker-compose.yml anpassen (APP_PASSWORD)
docker compose up -d --build
```

Danach im Browser öffnen: `http://<IP-deines-Servers>:8080`

Die Daten liegen in `./data/finanzplaner.db` neben der `docker-compose.yml`.

### Aktualisieren

```bash
git pull
docker compose up -d --build
```

## Einstellungen (Umgebungsvariablen)

| Variable        | Standard        | Bedeutung |
|-----------------|-----------------|-----------|
| `APP_PASSWORD`  | *(leer)*        | Passwort für die Anmeldung. Ist es leer, ist die App ohne Anmeldung erreichbar. |
| `PORT`          | `8080`          | Port im Container |
| `TZ`            | `Europe/Berlin` | Zeitzone (bestimmt, was „heute“ ist, wichtig für Daueraufträge) |
| `COOKIE_SECURE` | `false`         | Auf `true` setzen, wenn die App nur über HTTPS erreichbar ist |
| `SESSION_DAYS`  | `30`            | Wie lange man angemeldet bleibt |
| `DATA_DIR`      | `/data`         | Speicherort der Datenbank im Container |
| `PUID` / `PGID` | `1000`          | Benutzer- und Gruppen-ID, der die Dateien in `./data` gehören (der Server gibt danach seine Root-Rechte ab) |

## Als App installieren (PWA)

Browser installieren eine PWA vollständig (mit Offline-Modus) nur über **HTTPS** oder über `localhost`. Über eine reine LAN-Adresse wie `http://192.168.1.10:8080` funktioniert die App ganz normal im Browser, bietet aber meist kein „Installieren“ an.

Möglichkeiten für HTTPS zu Hause:

- **Reverse Proxy** mit Zertifikat, z. B. [Caddy](https://caddyserver.com/), Nginx Proxy Manager oder Traefik
- **Tailscale** mit `tailscale serve` (gültiges HTTPS-Zertifikat, nur in deinem privaten Netz erreichbar)

Dann `COOKIE_SECURE: "true"` setzen.

- **Android/Chrome**: Menü → „App installieren“ (oder der Button unter *Mehr → App*)
- **iPhone/iPad (Safari)**: Teilen → „Zum Home-Bildschirm“
- **Desktop (Chrome/Edge)**: Installieren-Symbol in der Adressleiste

Beispiel `Caddyfile`:

```
finanzen.example.de {
    reverse_proxy finanzplaner:8080
}
```

## Datensicherung

- In der App unter **Mehr → Daten → Sicherung (JSON)** herunterladen, und über „Sicherung einspielen“ wiederherstellen.
- Oder einfach den Ordner `./data` sichern. Für eine konsistente Kopie im laufenden Betrieb:
  ```bash
  docker compose exec finanzplaner node -e "new (require('node:sqlite').DatabaseSync)('/data/finanzplaner.db').exec(\"VACUUM INTO '/data/backup.db'\")"
  ```

## Bedienung: Tipps

- **＋-Knopf** (oder Taste `n`): neue Buchung. Mit „Regelmäßig wiederholen“ wird daraus direkt ein Dauerauftrag.
- **Monat wechseln**: Pfeile oben oder die Pfeiltasten. Ein Klick auf einen Balken im Verlauf springt in diesen Monat.
- **Budgets**: unter *Planung* auf eine Kategorie tippen und ein Monatsbudget eintragen.
- **Daueraufträge**: Neue Aufträge starten mit dem nächsten Termin ab heute. Mit „Vergangene Termine nachbuchen“ werden auch Termine seit dem ersten Termin angelegt.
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
  index.js    HTTP-Server, Anmeldung, statische Dateien
  api.js      REST-Endpunkte und Validierung
  service.js  Daueraufträge, Salden, Übersicht und Prognose
  db.js       SQLite-Schema und Standardkategorien
  dates.js    Datumshilfen
public/       PWA (index.html, app.js, styles.css, sw.js, manifest)
test/         Tests (node:test)
```

Beträge werden intern immer als ganze Cent gespeichert, damit keine Rundungsfehler entstehen.
