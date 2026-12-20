---
name: song-zu-lasershow
description: Programmiert aus einem Song (MP3/WAV/…) eine passende LaserRave-Lasershow als .laserrave-show.json, die man zusammen mit dem Song in LaserRave lädt. Nutzen, wenn jemand einen Song gibt und eine Lasershow, Laser-Choreo oder Cue-Liste dafür will.
---

# Song → LaserRave-Lasershow

Ziel: Zu einem Song eine Show-Datei `<Song>.laserrave-show.json` schreiben. Der Nutzer lädt sie zusammen mit **genau derselben Audiodatei** in LaserRave (Studio → Cues → **„Song + Show laden“**, beide Dateien zusammen auswählen). Alle Cue-Zeiten sind Sekunden ab Dateianfang, das Beat-Raster reist mit – darum passt alles synchron.

Mit dem Nutzer Deutsch sprechen.

## 0. Vorbereitung

1. LaserRave-Repo finden (Ordner mit `scripts/song-to-show.mjs`). Fehlt es: `git clone https://github.com/StrikerLUL/LaserRave` (nur Lesen nötig, kein `npm install` – die Skripte brauchen nur Node ≥ 18).
2. Fehlen `scripts/song-to-show.mjs`, `src/ShowFile.js` oder `src/LaserLayers.js` (Einzel-Laser-Cues), ist das Repo zu alt: `git pull` auf `main`.
3. `ffmpeg -version` prüfen. Ohne ffmpeg gehen nur WAV-Dateien (16-bit PCM / 32-bit float); dann den Nutzer um eine WAV bitten oder ffmpeg installieren.
4. Die Song-Datei hat bei Uploads oft keinen sinnvollen Namen: den echten Dateinamen mit `--name "Titel.mp3"` mitgeben (nur Anzeige, die Zuordnung in der App läuft über die Länge).

## 1. Analysieren + erster Entwurf

```bash
node scripts/song-to-show.mjs SONG --name "Titel.mp3" --bars --out OUT.laserrave-show.json [--style ruhig|normal|wild]
```

Das macht dieselbe Analyse wie die App (Tempo, Beat-Raster, Takte, Intro/Strophe/Build-up/Drop/Break/Outro), schreibt einen ersten Entwurf und gibt aus:
- **Takte**-Tabelle (eine Zeile pro Takt: Lautheit, Bass, Kick, Build-up, Teil laut Analyse),
- **Teile** mit Taktnummer, Zeit und Länge, plus dieselben Teile als `--parts`-Text,
- die **Cues** mit Zeit, Aktion, Wert und Notiz.

Stil: `ruhig` (keine Strobos, seltener Wechsel), `normal`, `wild` (längere Strobos vor Drops, Extra-Drop-Hits). Wünscht der Nutzer nichts, `normal` nehmen. `--seed n` gibt einen anderen Entwurf (andere Muster/Farben) bei gleicher Struktur.

Die Analyse zerlegt den Song in Instrument-Spuren (Kick, Snare, Hi-Hat, Bass, Melodie, Gesang), legt bei Dance-Musik ein festes Beat-Raster durch die Kicks und findet die Takt-Eins an den Drop-Einsätzen. Der Entwurf enthält schon **Einzel-Laser-Cues** (`laser`, siehe 3.), die den Instrumenten folgen: alle 4 Takte bekommt jedes Instrument, das gerade spielt, eine eigene Laser-Gruppe (Kick → außen, Snare/Clap → weiß, Melodie → hebt die Strahlen mit der Tonhöhe, Gesang → langsame Welle, Bass, Hi-Hats). Neue Cues nur, wenn sich die Besetzung ändert (im Drop alle 8 Takte neuer Look). Build-up: Lauf, der schneller wird. Die Notiz jedes Cues sagt, welche Instrumente erkannt wurden („Kick + Snare + Melodie“). `--ohne-einzeln` lässt sie weg. Der Entwurf ist nur der Start: die Einzel-Laser-Cues an den Song anpassen (Schritt 3).

## 2. Struktur prüfen (wichtigster Schritt)

Die automatische Teile-Erkennung kann danebenliegen. In der Takte-Tabelle prüfen:
- **Drop** = der Takt, in dem Bass *und* Kick sprunghaft hochgehen (meist nach 8/16/32 Takten, an einer Phrasengrenze).
- **Build-up** = die 4–8 (selten 16) Takte davor, Build-up-Spalte steigt, Kick oft weg.
- **Break** = nach einem Drop leiser, wenig Kick. **Intro/Outro** = Anfang/Ende, leise.
- Teile beginnen fast immer auf Takt 1, 9, 17, 25, 33 … (8er-Phrasen).

Stimmt etwas nicht, mit eigener Struktur neu erzeugen (Taktnummern wie in der Tabelle, Typen: `intro strophe break buildup drop outro`):

```bash
node scripts/song-to-show.mjs SONG --name "Titel.mp3" --style normal --out OUT.laserrave-show.json \
  --parts "1:intro,17:strophe,33:buildup,41:drop,57:break,73:buildup,81:drop,97:outro"
```

Meldet das Skript „Raster schwankt“, die Drops in der Tabelle besonders genau prüfen und das dem Nutzer sagen (in der App kann man das Raster unter Studio korrigieren).

## 3. Feinschliff (optional, nach Wunsch des Nutzers)

Die Show-Datei ist normales JSON und darf direkt bearbeitet werden. Format:

```json
{
  "format": "laserrave-show", "version": 1,
  "song": { "name": "Titel.mp3", "duration": 213.4, "bpm": 128 },
  "cues": [ { "time": 61.9, "action": "pattern", "value": "kick-snap", "note": "Drop 1 · Takt 33" } ],
  "grid": { "bpm": 128, "beats": [ … ], "drops": [61.9] },
  "sections": [ … nur Notizen … ]
}
```

Cue-Aktionen:
- `pattern` – Muster bis zum nächsten Muster-Cue. `value`: ein Mustername (unten) oder `"auto"` (Automatik übernimmt).
- `color` – Farbe bis zum nächsten Farb-Cue. `value`: Farbton 0–360 oder `"auto"`. Menü-Farben: rot 0, orange 30, gelb 55, grün 120, cyan 180, blau 225, lila 275, pink 315.
- `strobe` – Strobo für `beats` Beats (1–64). `blackout` – dunkel für `beats` Beats. `drop` – einmaliger Drop-Hit (Blitz, Effekte, Pyro wenn an).
- `laser` – **einzelne Laser oder Gruppen eigens steuern**, über den `pattern`/`color`-Cues. `value` ist ein Objekt:
  ```json
  { "time": 61.9, "action": "laser", "value": { "lasers": "teil1/3", "hit": "kick", "color": "rot" } }
  ```
  - `lasers` (Pflicht): `alle links rechts mitte aussen gerade ungerade`, `teil2/4` (2. von 4 Blöcken, links→rechts), `jeder3` / `jeder3+1`, mit `&` kombiniert (`mitte&gerade` = gerade Laser in der Mitte), Nummern `"1,4,7-9"` (1 = ganz links; das Standard-Rigg hat 180 Laser, kleinere Bühnen weniger – darum lieber Gruppen als Nummern).
  - `pattern`: eigenes Muster der Gruppe (läuft über die Gruppe, als wäre sie ein eigenes Rigg). `color`: Farbton, Menü-Farbe, `"weiss"`, `"regenbogen"` oder `"auto"`. `dim` 0–1 (0 = aus). `tilt`/`pan` in Grad (−60…60, tilt > 0 = tiefer). `speed` 0,25–4. `mirror: true` = rechte Hälfte gespiegelt.
  - `hit`: Gruppe leuchtet nur auf `kick` (Kick ohne Snare), `snare`, `hat`, `beat`, `offbeat`, `takt` – oder auf den Tönen einer Instrument-Spur: `bass`, `lead` (Melodie), `vocal` – und klingt danach ab.
  - `follow`: Helligkeit folgt der Lautstärke einer Spur (`kick snare hat bass lead vocal`), z. B. Gesang als atmende Welle (`follow: vocal` mit `stagger`).
  - `aim`: `lead` / `bass` – die Strahlen gehen mit der Tonhöhe hoch und runter.
  - `chase`: Licht springt bei jedem `kick`/`snare`/`hat`/`beat`/`offbeat`/`takt` zum nächsten Teil der Gruppe; `steps` = Anzahl Teile (2–32, Standard 4).
  - `offset` (Beats) verschiebt die Phase; `stagger` (Beats) verteilt sie über die Gruppe → Welle von links nach rechts.
  - Ohne `beats` gilt ein Laser-Cue, bis ein späterer Laser-Cue dieselben Laser trifft. Mit `beats` ist er ein kurzer Akzent über dem Gehaltenen. `{ "lasers": "alle", "reset": true }` gibt alle zurück an die normale Show. Mehrere Laser-Cues zur selben Zeit sind normal (erst `reset`, dann die Gruppen). Globale `blackout`/`strobe`-Cues gewinnen immer.

Muster nach Charakter:
- ruhig/fließend: `aurora-flow ocean-wave liquid glacier starlight sine wave eclipse`
- Strophe/Groove: `fan sidesweep mirror-sweep helix dna chase cascade figure8 pingpong bounce rain wave-gate`
- Aufbau: `ladder spiral-out tunnel chase-fast vortex shutter`
- Drop/hart: `kick-snap supernova xcross crown starburst scissors salvo random-hits quasar-spin heartbeat`
- weitere: `scatter strobe zigzag sparkle pulse flame phantom hexagon blood-sweep cybertron-scan radioactive toxic-spill`

Regeln für eine gute Show:
- Cue-Zeiten **immer aus der Takte-Tabelle** nehmen (Downbeat-Zeiten), Beat-Zeiten stehen in `grid.beats`. Nie Zeiten schätzen.
- Musterwechsel auf Phrasengrenzen (alle 8 Takte im Drop, 8–16 in Strophen, 16 im Intro/Outro); nicht dasselbe Muster zweimal hintereinander.
- Vor jedem Drop: Strobo im letzten Takt (3 Beats), dann 1 Beat Blackout, Drop-Hit + neues hartes Muster + neue Farbe genau auf dem Drop.
- Intro/Outro/Break: kühle Farben (blau, cyan, lila), Drops warm/knallig (pink, rot, orange, gelb).
- Strobo sparsam: insgesamt unter 10 % der Songlänge (Fotosensibilität), kein Strobo im Intro.
- **Einzel-Laser zur Musik:** jedem hörbaren Instrument eine eigene Gruppe geben. Kick → eine Gruppe (`hit: kick`), Snare/Clap → eine andere (`hit: snare`, gern `weiss` oder Kontrastfarbe), Hi-Hats → kleine Gruppe gedimmt (`hit: hat`, `dim` 0.5–0.7), Melodie → `hit: lead` + `aim: lead` in Kontrastfarbe, Gesang → `follow: vocal` mit `stagger` und ruhigem eigenem Muster, Bass → `hit: bass` (Drop) oder `follow: bass`. Build-up: `chase` immer schneller (`takt` → `beat` → `offbeat`/`hat`). Ruhige Teile: wenige Laser (`aussen` mit `dim: 0`), Drops: alle Gruppen aktiv. Links/rechts spiegeln (`mirror`) wirkt symmetrisch und ruhig, `gerade`/`ungerade` im Wechsel wirkt wie Ping-Pong.
- Gruppen-Looks pro 8-Takt-Phrase wechseln wie die Muster; vor jedem neuen Look `{ "lasers": "alle", "reset": true }` setzen.
- `hit: kick` nur, wo die Takte-Tabelle wirklich Kick zeigt; sonst `beat` nehmen (sonst bleibt die Gruppe dunkel).
- Wünsche des Nutzers (Lieblingsfarben, „mehr Action im zweiten Drop“, Stelle X dunkel) gehen vor diesen Regeln.

## 4. Prüfen

```bash
node scripts/validate-show.mjs OUT.laserrave-show.json SONG
```

Muss mit `Ergebnis: OK` enden (Exit-Code 0). Fehler beheben und erneut prüfen. Hinweise lesen und bei Bedarf dem Nutzer nennen.

Einzel-Laser prüfen (ob die Gruppen wirklich auf den Drums sitzen):

```bash
node scripts/laser-matrix.mjs SONG OUT.laserrave-show.json --from 60 --to 90 --png matrix.png
```

Zeigt pro 4 Takte, wie viele Instrumente gleichzeitig auf den Lasern liegen und wie viele Laser einem Instrument folgen (Anteil je Instrument), wie verschieden die Laser sind, und malt jeden Laser über die Zeit (Zeile = Laser von links nach rechts, oben Kick rot / Snare weiß / Hi-Hat blau). Das Bild ansehen: im Drop sollen Gruppen sichtbar abwechselnd auf den Schlägen blitzen, keine Gruppe dauerhaft dunkel.

## 5. Abgeben

- Datei als `<Songname>.laserrave-show.json` an den Nutzer geben (anhängen bzw. in den Projektordner legen).
- Kurz auf Deutsch: Tempo, die Teile (Takt/Zeit → Teil → Look), Stil, und die Anleitung: **LaserRave → Studio → Cues → „Song + Show laden“ → Song-Datei und Show-Datei zusammen auswählen**. Die Show ist danach pro Song gespeichert; „Show-Datei speichern“ exportiert Änderungen aus der App wieder.
- Wichtig dazusagen: Es muss **dieselbe Audiodatei** sein (gleicher Schnitt, gleiche Länge, ±1,5 s). Eine andere Version (Radio Edit, Extended Mix) braucht eine eigene Show.
