// Checks a LaserRave show file before it goes into the app.
//
//   node scripts/validate-show.mjs show.laserrave-show.json [song.mp3]
//
// With the song it also checks that the show fits that audio file (length).
// Exit code 0 = ok (maybe with hints), 2 = errors.
import { readFileSync } from 'node:fs';
import { validateShowFile, parseShowFile, fmtTime } from '../src/ShowFile.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { readAudio } from './lib/audio.mjs';

const [showPath, songPath] = process.argv.slice(2);
if (!showPath) { console.log('node scripts/validate-show.mjs show.laserrave-show.json [song.mp3]'); process.exit(1); }
let data;
try { data = JSON.parse(readFileSync(showPath, 'utf8')); } catch (e) { console.log(`FEHLER: ${showPath} ist kein gültiges JSON (${e.message})`); process.exit(2); }
let duration = null;
if (songPath) { const { mono, sr } = readAudio(songPath); duration = mono.length / sr; }
const { errors, warnings, stats } = validateShowFile(data, { patternNames: ALL_PATTERN_NAMES, duration });
if (!errors.length) {
    try { parseShowFile(data, { patternNames: ALL_PATTERN_NAMES, duration }); } catch (e) { errors.push(e.message); }
}
const s = data && data.song ? data.song : {};
console.log(`Show für: ${s.name || '?'} (${fmtTime(s.duration)}, ${s.bpm || '?'} BPM)${duration ? `, Audiodatei ${fmtTime(duration)}` : ''}`);
console.log(`Cues: ${stats.cues}  ${Object.entries(stats.byAction).map(([k, v]) => `${k} ${v}`).join(', ')}${stats.strobeShare ? `  · Strobo ${Math.round(stats.strobeShare * 100)} %` : ''}`);
console.log(`Raster: ${data && data.grid && Array.isArray(data.grid.beats) ? data.grid.beats.length + ' Beats' : 'keins (die App nimmt ihre eigene Analyse)'}`);
console.log(`Kamera: ${stats.cameraShots ? `${stats.cameraShots} Einstellungen` : 'keine Kamerafahrt (scripts/camera-for-show.mjs macht eine)'}`);
if (errors.length) console.log('FEHLER:\n  ' + errors.join('\n  '));
if (warnings.length) console.log('Hinweise:\n  ' + warnings.join('\n  '));
console.log(errors.length ? 'Ergebnis: NICHT ladbar' : 'Ergebnis: OK');
process.exit(errors.length ? 2 : 0);
