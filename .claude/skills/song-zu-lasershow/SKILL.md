---
name: song-zu-lasershow
description: Programmiert aus einem Song (MP3/WAV/…) eine passende LaserRave-Lasershow samt Kamerafahrt als .laserrave-show.json, die man zusammen mit dem Song in LaserRave lädt. Nutzen, wenn jemand einen Song gibt und eine Lasershow, Laser-Choreo oder Cue-Liste dafür will.
---

# Song → LaserRave-Lasershow

Ziel: Zu einem Song eine Show-Datei `<Song>.laserrave-show.json` schreiben. Der Nutzer lädt sie zusammen mit **genau derselben Audiodatei** in LaserRave (Studio → Cues → **„Song + Show laden“**, beide Dateien zusammen auswählen). Alle Cue-Zeiten sind Sekunden ab Dateianfang, das Beat-Raster reist mit – darum passt alles synchron. In derselben Datei stecken auch **Flammen, CO₂ und Feuerwerk** und die **Kamerafahrt** zur Show.

Mit dem Nutzer Deutsch sprechen.

## 0. Vorbereitung

1. LaserRave-Repo finden (Ordner mit `scripts/song-to-show.mjs`). Fehlt es: `git clone https://github.com/StrikerLUL/LaserRave` (nur Lesen nötig, kein `npm install` – die Skripte brauchen nur Node ≥ 18).
2. Fehlen `scripts/song-to-show.mjs`, `src/ShowFile.js`, `src/LaserLayers.js` (Einzel-Laser-Cues) `scripts/camera-for-show.mjs` (Kamerafahrt) oder `scripts/effects-for-show.mjs` (Flammen, CO₂, Feuerwerk), ist das Repo zu alt: `git pull` auf `main`.
3. `ffmpeg -version` prüfen. Ohne ffmpeg gehen nur WAV-Dateien (16-bit PCM / 32-bit float); dann den Nutzer um eine WAV bitten oder ffmpeg installieren.
4. Die Song-Datei hat bei Uploads oft keinen sinnvollen Namen: den echten Dateinamen mit `--name "Titel.mp3"` mitgeben (nur Anzeige, die Zuordnung in der App läuft über die Länge).

## 1. Analysieren + erster Entwurf

```bash
node scripts/song-to-show.mjs SONG --name "Titel.mp3" --bars --out OUT.laserrave-show.json [--style ruhig|normal|wild]
```

Das macht dieselbe Analyse wie die App (Tempo, Beat-Raster, Takte, Intro/Strophe/Build-up/Drop/Break/Outro), schreibt einen ersten Entwurf und gibt aus:
- **Takte**-Tabelle (eine Zeile pro Takt: Lautheit, Bass, Kick, Build-up, Teil laut Analyse),
- **Teile** mit Taktnummer, Zeit und Länge, plus dieselben Teile als `--parts`-Text,
- die **Cues** mit Zeit, Aktion, Wert und Notiz (auch Flammen, CO₂ und Feuerwerk, `--ohne-effekte` lässt sie weg),
- die **Kamerafahrt**: jede Einstellung mit Zeit, Länge und Name.

Stil: `ruhig` (keine Strobos, seltener Wechsel), `normal`, `wild` (längere Strobos vor Drops, Extra-Drop-Hits). Wünscht der Nutzer nichts, `normal` nehmen. `--seed n` gibt einen anderen Entwurf (andere Muster/Farben) bei gleicher Struktur.

Die Analyse zerlegt den Song in Instrument-Spuren (Kick, Snare, Hi-Hat, Bass, Melodie, Gesang), legt bei Dance-Musik ein festes Beat-Raster durch die Kicks und findet die Takt-Eins an den Drop-Einsätzen. Der Entwurf enthält schon **Einzel-Laser-Cues** (`laser`, siehe 3.), die den Instrumenten folgen, so wie ein echtes Laser-Rigg: pro 8-Takt-Phrase bekommt jedes Instrument, das gerade spielt (höchstens 3), einen eigenen Block aus Lasern, der auf beiden Bühnenseiten gespiegelt sitzt (außen / innen / Mitte – nie jeder 2. oder 3. Strahl). Kick → blitzt auf dem Beat, Snare/Clap → auf 2 und 4 (im Drop weiß), Melodie → Helligkeit folgt der Melodie, Strahlen gleiten mit ihrer Linie hoch und runter, Gesang → langsame Welle, Bass → atmet mit, Hi-Hats → Offbeat. Eine Farbe pro Teil plus eine Partnerfarbe (Gegenfarbe) für Melodie/Gesang, Weiß nur für die Snare im Drop. Nichts blitzt schneller als der Beat. Neue Cues nur auf Phrasen, wenn sich die Besetzung ändert (im Drop alle 8 Takte neuer Look). Build-up: Lauf von beiden Seiten, der schneller wird. Die Notiz jedes Cues sagt, welche Instrumente erkannt wurden („Kick + Snare + Melodie“). `--ohne-einzeln` lässt sie weg. Der Entwurf ist nur der Start: die Einzel-Laser-Cues an den Song anpassen (Schritt 3).

## 2. Struktur prüfen (wichtigster Schritt)

Die automatische Teile-Erkennung kann danebenliegen. In der Takte-Tabelle prüfen:
- **Drop** = der Takt, in dem Bass *und* Kick sprunghaft hochgehen (meist nach 8/16/32 Takten, an einer Phrasengrenze).
- **Build-up** = die 4–8 (selten 16) Takte davor, Build-up-Spalte steigt, Kick oft weg.
- **Break** = nach einem Drop leiser, wenig Kick. **Intro/Outro** = Anfang/Ende, leise.
- Teile beginnen fast immer auf Takt 1, 9, 17, 25, 33 … (8er-Phrasen).

Stimmt etwas nicht, mit eigener Struktur neu erzeugen (Taktnummern wie in der Tabelle, Typen: `intro strophe refrain bridge break buildup drop outro`):

```bash
node scripts/song-to-show.mjs SONG --name "Titel.mp3" --style normal --out OUT.laserrave-show.json \
  --parts "1:intro,17:strophe,33:buildup,41:drop,57:break,73:buildup,81:drop,97:outro"
```

Meldet das Skript „Raster schwankt“, die Drops in der Tabelle besonders genau prüfen und das dem Nutzer sagen (in der App kann man das Raster unter Studio korrigieren).

## 3. Feinschliff (optional, nach Wunsch des Nutzers)

Die Show-Datei ist normales JSON und darf direkt bearbeitet werden. Format:

```json
{
  "format": "laserrave-show", "version": 2,
  "song": { "name": "Titel.mp3", "duration": 213.4, "bpm": 128 },
  "cues": [ { "time": 61.9, "action": "pattern", "value": "kick-snap", "note": "Drop 1 · Takt 33" } ],
  "grid": { "bpm": 128, "beats": [ … ], "drops": [61.9] },
  "sections": [ … Song-Teile, steuern Tempo und Höhe der Bewegung … ],
  "cameraPath": [ … Kamerafahrt, siehe Schritt 4 … ]
}
```

Cue-Aktionen:
- `pattern` – Muster bis zum nächsten Muster-Cue. `value`: ein Mustername (unten) oder `"auto"` (Automatik übernimmt).
- `color` – Farbe bis zum nächsten Farb-Cue. `value`: Farbton 0–360 oder `"auto"`. Menü-Farben: rot 0, orange 30, gelb 55, grün 120, cyan 180, blau 225, lila 275, pink 315.
- `strobe` – Strobo für `beats` Beats (1–64). `blackout` – dunkel für `beats` Beats. `drop` – einmaliger Drop-Hit (Blitz, Konfetti; Flammen und CO₂, wenn die Show keine eigenen Cues dafür hat).
- `pyro` – Flammen. `value`: `"stoss"` (kurzer Stoß), `"welle"` (links → rechts, 1 Takt), `"zurueck"` (rechts → links), `"innen"` (von außen nach innen), `"wechsel"` (links/rechts im Takt) oder Sekunden als Text (`"1"`, `"2"`; ab `"1"` sprühen auch die Funken am Pult). `co2` – weiße CO₂-Säulen, `"value": "gross"` = alle Düsen. `fireworks` – Feuerwerk, `"gross"` oder `"klein"`, nur auf Bühnen unter freiem Himmel; die ersten Raketen platzen genau auf der Cue-Zeit (sie starten von selbst früher).
  - Sobald eine Show Cues einer Art hat, gelten nur diese. Ohne sie zündet die App bei jedem Drop von selbst.
- `laser` – **einzelne Laser oder Gruppen eigens steuern**, über den `pattern`/`color`-Cues. `value` ist ein Objekt:
  ```json
  { "time": 61.9, "action": "laser", "value": { "lasers": "teil1/3", "hit": "kick", "color": "rot" } }
  ```
  - `lasers` (Pflicht): `alle links rechts mitte aussen gerade ungerade`, `teil2/4` (2. von 4 Blöcken, links→rechts; `teil2/8` spiegelt `teil7/8`), `jeder3` / `jeder3+1`, mit `&` kombiniert (`mitte&gerade` = gerade Laser in der Mitte) oder mit `|` (`teil3/8|teil6/8` = innerer Block auf beiden Seiten), Nummern `"1,4,7-9"` (1 = ganz links; das Standard-Rigg hat 180 Laser, kleinere Bühnen weniger – darum lieber Gruppen als Nummern).
  - `pattern`: eigenes Muster der Gruppe (läuft über die Gruppe, als wäre sie ein eigenes Rigg). `color`: Farbton, Menü-Farbe, `"weiss"`, `"regenbogen"` oder `"auto"`. `dim` 0–1 (0 = aus). `tilt`/`pan` in Grad (−60…60, tilt > 0 = tiefer; die App hält die Strahlen trotzdem über dem Publikum). `speed` 0,25–4.
  - `hit`: Gruppe leuchtet nur auf `kick` (Kick ohne Snare), `snare`, `hat`, `beat`, `offbeat`, `takt` – oder auf den Tönen einer Instrument-Spur: `bass`, `lead` (Melodie), `vocal` – und klingt danach ab. `hat`, `bass`, `lead`, `vocal` kommen meist schneller als 4× pro Sekunde: das flackert (sieht kaputt aus, über der Fotosensibilitäts-Grenze) – dafür `follow` nehmen.
  - `follow`: Helligkeit folgt der Lautstärke einer Spur (`kick snare hat bass lead vocal`, über 0,3 s geglättet), z. B. Gesang als atmende Welle (`follow: vocal` mit `stagger`).
  - `aim`: `lead` / `bass` – die Strahlen gleiten mit der Tonhöhe hoch und runter.
  - `chase`: Licht springt bei jedem `kick`/`snare`/`hat`/`beat`/`offbeat`/`takt` zum nächsten Teil der Gruppe; `steps` = Anzahl Teile (2–32, Standard 4).
  - `offset` (Beats) verschiebt die Phase; `stagger` (Beats) verteilt sie über die Gruppe → Welle von links nach rechts (mit `mirror` von außen nach innen).
  - `mirror: true`: die rechte Hälfte spielt die linke spiegelverkehrt (Muster, Welle und Lauf) – so sieht ein echtes, symmetrisches Rigg aus. Für fast alle Gruppen setzen.
  - Ohne `beats` gilt ein Laser-Cue, bis ein späterer Laser-Cue dieselben Laser trifft. Mit `beats` ist er ein kurzer Akzent über dem Gehaltenen. `{ "lasers": "alle", "reset": true }` gibt alle zurück an die normale Show. Mehrere Laser-Cues zur selben Zeit sind normal (erst `reset`, dann die Gruppen). Globale `blackout`/`strobe`-Cues gewinnen immer.

Muster nach Charakter:
- ruhig/fließend: `aurora-flow ocean-wave liquid glacier starlight sine wave eclipse`
- Laserfiguren (stehen ruhig, gut für Break, Refrain und Bridge): `cone tube grid wave-carpet`
- Strophe/Groove: `fan sidesweep mirror-sweep helix dna chase cascade figure8 pingpong bounce rain wave-gate`
- Aufbau: `ladder spiral-out tunnel chase-fast vortex shutter`
- Drop/hart: `kick-snap supernova xcross crown scissors salvo quasar-spin tunnel mirror-sweep bounce`
- weitere: `strobe zigzag pulse flame phantom hexagon blood-sweep cybertron-scan radioactive toxic-spill`
- **nicht nehmen** (geht mit echten Lasern nicht gut / sieht kaputt aus): `random-hits` (jeder Strahl springt zufällig), `starburst` `sparkle` `rain` (Strahlen flackern schneller als 4×/s), `heartbeat` (zappelt 2× pro Beat), `scatter` (Chaos)

Regeln für eine gute Show:
- Cue-Zeiten **immer aus der Takte-Tabelle** nehmen (Downbeat-Zeiten), Beat-Zeiten stehen in `grid.beats`. Nie Zeiten schätzen.
- Musterwechsel auf Phrasengrenzen (alle 8 Takte im Drop, 8–16 in Strophen, 16 im Intro/Outro); nicht dasselbe Muster zweimal hintereinander.
- Vor jedem Drop: Strobo im letzten Takt (3 Beats), dann 1 Beat Blackout, Drop-Hit + neues hartes Muster + neue Farbe genau auf dem Drop.
- Intro/Outro/Break: kühle Farben (blau, cyan, lila), Drops warm/knallig (pink, rot, orange, gelb).
- Strobo sparsam: insgesamt unter 10 % der Songlänge (Fotosensibilität), kein Strobo im Intro.
- **Wie echte Laser** (sonst wirkt es unecht):
  - Gruppen sind **Blöcke, die auf beiden Seiten gespiegelt sitzen** (`aussen`, `mitte`, `teil3/8|teil6/8`, `teil4/8|teil5/8`) mit `mirror: true`. Nie Instrumente auf jeden 2./3. Strahl verteilen (`gerade`/`ungerade`/`jeder3`) – das sieht aus wie eine kaputte Lichterkette.
  - Höchstens **3 Gruppen** gleichzeitig, **eine Farbe pro Teil + eine Partnerfarbe** (Gegenfarbe, z. B. rot + cyan), Weiß nur als Akzent (Snare im Drop). Keine Regenbogen-Mischungen.
  - **Nichts blitzt schneller als der Beat** (max. ~4 Blitze pro Sekunde pro Strahl, außer Strobo-Cues): Kick auf `beat`/`kick`, Snare auf `snare`, Hi-Hats auf `offbeat`; Melodie, Gesang, Bass mit `follow` (+ `aim: lead` für die Melodie), nicht mit `hit`.
  - Looks nur auf 8-Takt-Phrasen wechseln (Takt-Eins), nicht bei jedem Fill.
- **Einzel-Laser zur Musik:** jedem hörbaren Instrument eine eigene Gruppe geben (Regeln oben). Build-up: `chase` mit `mirror` immer schneller (`takt` → `beat` → `offbeat`). Ruhige Teile: wenige Laser (`aussen` mit `dim: 0`), Drops: alle Gruppen aktiv.
- Gruppen-Looks pro 8-Takt-Phrase wechseln wie die Muster; vor jedem neuen Look `{ "lasers": "alle", "reset": true }` setzen.
- `hit: kick` nur, wo die Takte-Tabelle wirklich Kick zeigt; sonst `beat` nehmen (sonst bleibt die Gruppe dunkel).
- **Flammen und Feuerwerk:** 1 s Flammen genau auf jeden Drop, danach nur kurze Stöße auf der Takt-Eins (alle 2–4 Takte), dazwischen Pause: Feuer, das dauernd brennt, wirkt nicht. Nur in Drops, nicht in ruhigen Teilen. Feuerwerk nur beim stärksten Drop (höchstens noch `klein` bei einem zweiten). Zum Genre passend: harte Songs (Rock, Hardstyle) mehr Feuer (`--genre hardstyle`), Pop und House wenig.
- Wünsche des Nutzers (Lieblingsfarben, „mehr Action im zweiten Drop“, Stelle X dunkel) gehen vor diesen Regeln.

Alte Show-Datei ohne Flammen und Feuerwerk, oder Teile/Raster von Hand geändert: Effekte (neu) erzeugen. Das ersetzt nur die Cues `pyro`, `co2` und `fireworks` und macht die Kamerafahrt passend dazu neu (beim Feuerwerk ist der Himmel im Bild):

```bash
node scripts/effects-for-show.mjs OUT.laserrave-show.json SONG [--style ruhig|normal|wild] [--genre techno|house|hardstyle|dnb|pop]
```

## 4. Kamerafahrt

Jede Show bekommt eine Kamerafahrt, passend zu ihren Teilen und Cues: Intro = Drohnenflug zur Bühne, Strophe = ruhige Fahrten (alle 8 Takte neue Ansicht), Break = schweben, Build-up = immer schneller ran an die Bühne bis zum Blackout, Drop = Schnitt genau auf den Drop auf die ganze Bühne mit Zoom-Stoß, danach alle 4 Takte ein Schnitt und leichter Zoom auf jedem Beat, Outro = zurück und hoch. Geschnitten wird nur auf der Takt-Eins, bevorzugt dort, wo der Laser-Look wechselt. Der Stil (`ruhig|normal|wild`) bestimmt, wie oft.

**Nach jeder Änderung an Cues oder Teilen neu erzeugen** (sonst passen die Schnitte nicht mehr zu den Looks):

```bash
node scripts/camera-for-show.mjs OUT.laserrave-show.json [--style ruhig|normal|wild]
```

Das ersetzt nur `cameraPath`, der Rest der Datei bleibt. So bekommen auch alte Show-Dateien eine Kamerafahrt. Will der Nutzer keine: `song-to-show.mjs … --ohne-kamera`.

Von Hand ändern (Wünsche wie „im zweiten Drop von der Seite“) geht als letzter Schritt, weil `camera-for-show.mjs` alles überschreibt. Eine Einstellung = zwei Punkte, Anfang und Ende:

```json
{ "time": 61.9, "view": "seite-links", "fov": 62, "ease": "linear", "pulse": 1.2, "note": "Drop 2 · Von der Seite" },
{ "time": 69.4, "view": "front-links", "fov": 62, "ease": "hold" }
```

- `view`: `totale weit hoch himmel graben pult front ecke seite regie` (mit `-links` / `-rechts` für die Seite) oder Zahlen `{ "u": -1…1 (links…rechts), "v": 0…1 (unten…oben), "w": 0…1 (Bühne…hinten), "lx", "ly": Blickpunkt neben/über dem DJ in Metern }`. Ansichten gelten für jede Bühne, die App rechnet sie um. Keine festen `pos`/`target` von Hand schreiben: ohne `view` passen sie nur zu einer Bühne. Hat ein Punkt beides, zählt `view`.
- `ease` = Bewegung bis zum nächsten Punkt: `linear`, `smooth` (weich), `in` (immer schneller), `hold` (stehen, dann Schnitt). `fov` = Zoom in Grad (38 nah, 60 normal, 75 weit). `pulse` = Zoom auf dem Beat in Grad (höchstens 2).
- Der letzte Punkt einer Einstellung liegt 0,06 s vor dem Schnitt. Schnitte nur auf Takt-Eins, Einstellungen mindestens 4 s, sonst wird es hektisch. Auf jedem Drop muss geschnitten werden.

## 5. Prüfen

```bash
node scripts/validate-show.mjs OUT.laserrave-show.json SONG
```

Muss mit `Ergebnis: OK` enden (Exit-Code 0). Fehler beheben und erneut prüfen. Hinweise lesen und bei Bedarf dem Nutzer nennen. Die Zeile `Kamera:` muss Einstellungen zeigen; Hinweise zu Kameraschnitten neben dem Beat oder zu kurzen Einstellungen beheben.

Realismus prüfen (würde das mit echten Lasern gehen, sitzt es auf der Musik?):

```bash
node scripts/show-check.mjs SONG OUT.laserrave-show.json [ALTE-SHOW.laserrave-show.json]
```

Zeigt Farben gleichzeitig, Flackern (> 4 Blitze/s), Sprünge, Zittern, Strahlen ins Publikum, Blitze auf Kick/Snare/Beat (mit Zufallswert zum Vergleich), Look-Wechsel auf der Takt-Eins und Symmetrie. Ziel: Flackern 0 %, Zittern 0 %, Publikum 0 %, Farben ≤ 2 + Weiß, Symmetrie > 90 %, Blitze auf der Musik deutlich über dem Zufall. Mit einer zweiten Show-Datei: Vorher → Nachher.

Einzel-Laser prüfen (ob die Gruppen wirklich auf den Drums sitzen):

```bash
node scripts/laser-matrix.mjs SONG OUT.laserrave-show.json --from 60 --to 90 --png matrix.png
```

Zeigt pro 4 Takte, wie viele Instrumente gleichzeitig auf den Lasern liegen und wie viele Laser einem Instrument folgen (Anteil je Instrument), wie verschieden die Laser sind, und malt jeden Laser über die Zeit (Zeile = Laser von links nach rechts, oben Kick rot / Snare weiß / Hi-Hat blau). Das Bild ansehen: im Drop sollen Gruppen sichtbar abwechselnd auf den Schlägen blitzen, keine Gruppe dauerhaft dunkel.

## 6. Abgeben

- Datei als `<Songname>.laserrave-show.json` an den Nutzer geben (anhängen bzw. in den Projektordner legen).
- Kurz auf Deutsch: Tempo, die Teile (Takt/Zeit → Teil → Look), Stil, wo Flammen und Feuerwerk kommen, die Kamerafahrt in einem Satz, und die Anleitung: **LaserRave → Studio → Cues → „Song + Show laden“ → Song-Datei und Show-Datei zusammen auswählen**. Die Show ist danach pro Song gespeichert; „Show-Datei speichern“ exportiert Änderungen aus der App wieder.
- Zur Kamera dazusagen: Die Kamerafahrt läuft nach dem Laden von selbst mit, auch im Video-Export und auf jeder Bühne. Wer die Kamera selbst bewegen will, schaltet unter dem Lade-Knopf **„Kamerafahrt der Show abspielen“** aus. In die Fahrt schneidet die App von selbst ein paar Takte Publikum, DJ und Bühne (Kamera → „Publikum und Nahaufnahmen einschneiden“); dafür muss nichts in der Datei stehen.
- Wichtig dazusagen: Es muss **dieselbe Audiodatei** sein (gleicher Schnitt, gleiche Länge, ±1,5 s). Eine andere Version (Radio Edit, Extended Mix) braucht eine eigene Show.
