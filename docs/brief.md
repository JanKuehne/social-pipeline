# Projekt 2: Social-Media-Pipeline (LinkedIn, auf Deutsch)

Stand: 05.12.2026 · Repo auf dem Studio: `~/social-pipeline/`, diese Datei als `docs/brief.md`. Claude Code schreibt daraus `CLAUDE.md`.

## Ziel

Glaubwürdigkeit in dem Moment, in dem ein Prospect nach Anfrage oder DM Jans Profil ansieht. Dazu mehr Connections und etwas mehr Inbound. Viralität ist nicht das Ziel.

## Technik-Entscheidung

| Punkt | Entscheidung |
|---|---|
| Laufzeit | Geplante Claude-Code-Jobs auf dem Mac Studio, über das bestehende Claude-Abo. Kein Hermes, keine Claude-API, weil die pro Token zusätzlich kostet. |
| Lokale Modelle | Vorfiltern, Scoren, Zusammenfassen über LiteLLM (`local-worker`, `local-summary`) |
| Claude | Blickwinkel und finale Entwürfe in Jans Ton |
| Ausgabe | Rückfragen und Entwürfe per Telegram, Ablage im ubervault (Staging-Ordner) |
| Posten | Nie automatisch. Jan prüft und postet selbst. |

## Phase 1: Bestandsaufnahme der Quellen

Prompt für die erste Claude-Code-Sitzung:

```
Inventarisiere alle wiederkehrenden Jobs auf diesem Mac: pm2 ls, crontab -l,
LaunchDaemons und LaunchAgents, plus Claude-Code-Scheduled-Tasks.
Für jeden Job: Name, Zeitplan, Quellen, Modell, Ziel (Telegram, Obsidian,
Prospecting App). Prüfe speziell, ob der News Search für Telegram und der
News Search der Prospecting App denselben Abruf teilen oder zwei getrennte
Pipelines sind. Ergebnis als Tabelle in docs/jobs-inventory.md.
```

Bekannte Quellen: News Search (Telegram), News Search (Prospecting App, Zusammenhang offen), Podcast-Abruf (5–6 Kanäle), X-Bookmarks Daily (App unter xbookmark.uberwallet.app, URL prüfen). Später optional: YouTube aus Projekt 1.

## Content-Strategie

**Profil-Grundlagen (einmalig):** klare Headline, Banner, 2–3 starke Beiträge oben anheften. Kein AMINA-Branding, AMINA-News nur in Ausnahmefällen. Vorher die Social-Media-Richtlinie von AMINA prüfen.

**Drei Inhaltssäulen**
1. Einordnung mit klarer Meinung: MiCA, Stablecoins, Banken im Kryptomarkt
2. Beobachtungen aus der Praxis, anonymisiert: was Banken in Gesprächen wirklich umtreibt
3. Gelegentlich Persönliches: der Weg über Warburg, Börse Stuttgart, Coinbase

| Funktioniert | Funktioniert schlecht |
|---|---|
| Textposts mit eigener These | Reine News-Reposts |
| Einfache Charts, Karussells | Links direkt im Post |
| Eventfotos mit Menschen bzw. Bühne | Generischer KI-Ton |

Taktung: 2–3 Posts pro Woche. Gezielte Kommentare bei den richtigen Leuten bringen genauso viel.

## Ablauf: News sind der Anlass, nicht der Inhalt

```
Quellen: News Search · Podcasts · X-Bookmarks
        ↓  gemeinsamer Content-Eingang (Dubletten raus)
local-worker: Relevanz-Score, Säule zuordnen
        ↓
Claude: pro Top-Thema 2–3 Blickwinkel
  („Was heißt das für deutsche Banken?“ · „Was sagt die Schlagzeile nicht?“ · „Warum überbewertet?“)
  + eine gezielte Frage an Jan
        ↓  Telegram
Jan antwortet in 1–2 Sätzen  ← das ist der Kern des Posts
        ↓
Claude: Entwurf in Jans Ton + passendes Visual
        ↓
Entwurf im ubervault → Jan prüft und postet selbst
```

**Tonalität:** Stilprofil aus Jans eigenen Posts aufbauen. Jede Korrektur von Jan fließt zurück ins Profil.

## Designbibliothek: einheitliches Layout

| Baustein | Umsetzung |
|---|---|
| Design System | In Claude als Design-System-Artefakt anlegen: Farben, Schriften, Abstände, Chart-Stil, Textkarte, Karussell-Seite. Persönliche Marke, kein AMINA-Look. |
| Chart-Theme im Repo | Aus den Tokens des Design Systems ein Theme für die Chart-Skripte ableiten (z. B. `design/tokens.json` + Plotly- oder Matplotlib-Theme), damit eigene und übernommene Daten-Charts identisch aussehen |
| Vorlagen | Textkarte mit Kernthese, Chart-Rahmen mit Quellenzeile, Karussell als PDF |
| Fremde Charts | Nicht als Bild übernehmen, sondern die Daten im eigenen Stil neu zeichnen, mit Quellenangabe |
| Eventfotos | Bühne, Panel, voller Saal, offizielle Fotos mit Markierungen. Kein Selfie nötig. Nicht automatisierbar. |

## Offene Fragen

- Hängen die beiden News-Searches zusammen? (Phase 1)
- Läuft die X-Bookmarks-Zusammenfassung schon über Telegram?
- Was erlaubt die Social-Media-Richtlinie von AMINA?
- Welche 5–10 eigenen Posts dienen als Basis für das Stilprofil?
