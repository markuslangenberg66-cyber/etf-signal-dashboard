# FTSE All-World Tracker

[Dashboard öffnen](https://markuslangenberg66-cyber.github.io/etf-signal-dashboard/)

**Aktualisieren** prüft die verfügbaren Daten sofort. **Geprüft** zeigt die letzte erfolgreiche Prüfung der App auch bei unveränderten Kursen. **Kursabruf** ist der älteste Abruf von VWCE, SMA200, VIX und Fear & Greed. **Datenquellen** zeigt je Wert den vom Anbieter gemeldeten Stand und den letzten erfolgreichen Abruf. Bei FRED ist der Stand die Berichtsperiode. Kurse können zeitverzögert sein. Die Anzeige ersetzt keine Anlageberatung.

## Datenabruf

- Die sichtbare App prüft die Daten beim Start, alle fünf Minuten und bei Rückkehr nach mindestens zwei Minuten. Nach Fehlern versucht sie es nach 30 Sekunden, dann nach 1, 2 und 4 Minuten und danach alle fünf Minuten erneut. Eine wiederhergestellte Internetverbindung löst eine sofortige Prüfung aus.
- Die [Netlify-Funktion](https://etf-ledger-quotes-ml66.netlify.app/api/market) fragt bei Bedarf VWCE.DE in EUR, den VIX, den CNN Fear & Greed Index für Aktien, die zehnjährige US-Rendite und EUR/USD ab. Sie berechnet SMA50 und SMA200 aus Tagesdaten, einschließlich des aktuell gemeldeten Kurswerts für den letzten Handelstag. Vollständige Antworten können fünf Minuten im [Netlify-Cache](https://docs.netlify.com/build/caching/caching-overview/) liegen. Die Funktion hat keine Zugangsdaten, keinen eigenen Zeitplan und akzeptiert keine Parameter.
- Parallel liest die App die [GitHub-Pages-Datei](https://markuslangenberg66-cyber.github.io/etf-signal-dashboard/data.json). Bei Ausfällen, Lücken oder einem mehr als eine Stunde alten Stand prüft sie zusätzlich [die Datei im Repository](https://raw.githubusercontent.com/markuslangenberg66-cyber/etf-signal-dashboard/master/data.json). Der [bestehende Workflow](https://github.com/markuslangenberg66-cyber/etf-signal-dashboard/actions/workflows/update-data.yml) ist für Minute 17 und 47 jeder Stunde geplant. [GitHub kann Starts verschieben oder auslassen](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows#scheduled-workflows-running-at-unexpected-times).
- Die Datei enthält zusätzlich die FRED-Reihen. Nur der Abrufschritt auf GitHub verwendet das Repository-Geheimnis `FRED_API_KEY`. Die Abfragen nutzen die [FRED Observations API](https://fred.stlouisfed.org/docs/api/fred/series_observations.html). Der Buffett-Wert ist die bisherige Schätzung aus S&P 500 × 7,3 / US-BIP × 100. [BOGZ1FL663067003Q](https://fred.stlouisfed.org/series/BOGZ1FL663067003Q) enthält auch andere Forderungen der Broker.
- Die App übernimmt je Reihe den neueren gültigen Stand. Kurs und Mittelwerte kommen aus derselben Zeitreihe. Ein Gesamtausfall lässt die Datei unangetastet. Im Browser bleibt der letzte gültige Stand lokal gespeichert. Nach einem vollständigen ersten Online-Aufruf kann die Oberfläche auch offline starten.
- SMA50 und SMA200 setzen eine lückenlose Folge der benötigten Xetra-Handelstage voraus. Fehlt bei Yahoo der vorherige Schlusskurs, prüft der Dienst den von Yahoo für die aktuelle Sitzung gemeldeten Vortagesschluss. Für weitere Lücken kann er bestätigte VWCE.DE-Schlusskurse aus der öffentlichen GitHub-Datei verwenden. Das Feld `vwce_closes` bewahrt diese Werte bis zu 330 Kalendertage auf. Bleibt die Reihe unvollständig, versucht der Dienst die nächste Quelle mit ihrer eigenen vollständigen Reihe.

## Auswertung

Die Kaufregel bleibt **VIX > 30**, **VWCE ≤ SMA200** und **Fear & Greed < 30**. Ohne Bestätigung im aktuellen Abruf, ohne Anbieterzeit oder bei veralteten Signaldaten pausiert die Auswertung. Ein ausgefallener Zusatzindikator blockiert die drei Kriterien nicht. Benachrichtigungen setzen eine erteilte Berechtigung und eine laufende App voraus. Ein weiterhin bestehendes Kaufsignal löst keine wiederholte Meldung bei jeder Abfrage aus.

Die 90-Minuten-Grenze prüft sowohl die Abfrage als auch die Aktualität des Kurses innerhalb der Kernhandelszeit. Außerhalb dieser Zeit zählt der letzte Handelstag. Reine Tageswerte von justETF und Cboe sind während des laufenden Handels für das Signal unzureichend. Die Regeln in `lib/freshness.js` sind eine konservative Näherung. Die [deutschen Börsenfeiertage](https://live.deutsche-boerse.com/handeln/handelszeiten-und-kalender) sind bis 2031 und die [US-Feiertage](https://www.nyse.com/markets/hours-calendars) bis 2028 hinterlegt. Bei Kalenderänderungen oder Sonderhandelstagen diese Datei und die Tests kontrollieren.

Der Makro-Score verwendet weiterhin sechs Faktoren mit insgesamt 100 Punkten. Bei fehlenden oder überalterten Reihen bleiben die verfügbaren Teilergebnisse sichtbar. Für FRED gelten höchstens 36 Stunden seit der erfolgreichen Abfrage und gesonderte Altersgrenzen je Berichtsperiode.

## Entwicklung und Veröffentlichung

Node.js 24 wird im Workflow verwendet. Die Laufzeit und die automatisierten Tests benötigen keine npm-Pakete.

- `npm test` testet die Regeln, Ausfälle, Austauschformate und Anbieter mit festen Beispieldaten.
- `npm run check:markets` prüft die echten Kursquellen lesend.
- `npm ci` und `npm run build` erzeugen die lokal ausgelieferten Styles, die Schrift und den Karteneffekt unter `assets/`. Nach Änderungen an Klassen oder CSS die erzeugten Dateien mit einchecken.
- `npm run update` ersetzt bei Erfolg die lokale `data.json` und braucht den FRED-Schlüssel. Für den produktiven Lauf ist **Run workflow** im verlinkten GitHub-Workflow vorgesehen.

GitHub Pages veröffentlicht den Ordner auf `master`. Bei Änderungen an der Oberfläche auch die Cache-Version in `sw.js` sowie die Dateiversionen in `index.html` und `sw.js` gemeinsam aktualisieren. Nur die Oberfläche liegt im Service-Worker-Cache.

Der Kursdienst ist ein eigenständiges, manuell bereitgestelltes Netlify-Projekt. Änderungen an `server/markets.js`, `server/history.js`, `server/http.js`, `lib/snapshot.js`, `lib/freshness.js` oder der Funktion auch dort testen und bereitstellen. Die Veröffentlichung umfasst nur `netlify/public` und das Funktionspaket.

```sh
netlify deploy --site etf-ledger-quotes-ml66 --no-build --dir netlify/public --functions netlify/functions
```

Die Vorschau über `/api/market` prüfen. Erst für eine beabsichtigte Produktionsveröffentlichung `--prod` ergänzen. Dabei fällt [Netlify-Kontingent](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/) an.
