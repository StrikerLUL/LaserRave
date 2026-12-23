// Programs a laser show for a song and writes a LaserRave show file.
//
//   node scripts/song-to-show.mjs song.mp3 [--out show.laserrave-show.json]
//        [--style ruhig|normal|wild] [--seed 7] [--no-grid] [--json]
//        [--name "Song.mp3"] [--bars] [--parts "1:intro,17:strophe,33:buildup,41:drop,…"]
//        [--ohne-einzeln] [--ohne-effekte] [--ohne-kamera]
//
// --bars prints one line per bar (loudness, bass, kick, build-up) to check
// where the drops really are. --parts replaces the automatic song parts
// (bar:type, types: intro strophe break buildup drop outro; bar numbers as
// in --bars). --ohne-einzeln leaves out the "laser" cues (groups of lasers on
// kick / snare / hi-hat, chases, waves; src/ShowLaserLayers.js) – then all
// lasers only follow the shared pattern cues, like shows before Dec 2026.
//
// The show also gets flames, CO₂ and fireworks (cues "pyro", "co2",
// "fireworks", src/AutoShow.js); --ohne-effekte leaves them out. After changing
// the parts or the grid by hand, scripts/effects-for-show.mjs makes them again.
//
// The file also gets a camera flight that belongs to the show ("cameraPath",
// src/AutoCamera.js); --ohne-kamera leaves it out. After editing the cues by
// hand, scripts/camera-for-show.mjs makes it again to fit.
//
// Runs the same analysis as the app (beat grid, downbeats, intro / build-up /
// drop parts), writes a first draft of the show (src/ShowGenerator.js) and
// prints the song's parts with bar numbers and times so the show can be read
// and adjusted. Load song + show file in the app: Studio → Cues →
// „Song + Show laden“.
import { writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readAudio } from './lib/audio.mjs';
import { analyzeAudioData, applyAutoDoubleTempo } from '../src/MusicAnalysis.js';
import { generateShow, barTable, parsePartsSpec, STYLES } from '../src/ShowGenerator.js';
import { effectCues } from '../src/AutoShow.js';
import { cameraForShowFile } from '../src/AutoCamera.js';
import { describeShots } from './lib/camera.mjs';
import { buildShowFile, gridFromSongMap, validateShowFile, fmtTime, SHOW_FILE_SUFFIX } from '../src/ShowFile.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { describeLayer } from '../src/LaserLayers.js';

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const bool = n => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const out0 = flag('--out'), style = flag('--style') || 'normal', seedArg = flag('--seed');
const partsArg = flag('--parts'), nameArg = flag('--name');
const noLayers = bool('--ohne-einzeln'), noCamera = bool('--ohne-kamera'), noEffects = bool('--ohne-effekte');
const noGrid = bool('--no-grid'), asJson = bool('--json'), showBars = bool('--bars');
const song = args[0];
if (!song) { console.log('node scripts/song-to-show.mjs song.mp3 [--out datei] [--style ruhig|normal|wild] [--seed n] [--name Song.mp3] [--parts "1:intro,41:drop"] [--bars] [--no-grid] [--json] [--ohne-einzeln] [--ohne-effekte] [--ohne-kamera]'); process.exit(1); }
let partsSpec = null;
try { partsSpec = partsArg ? parsePartsSpec(partsArg) : null; } catch (e) { console.error(e.message); process.exit(1); }
if (!STYLES.includes(style)) { console.error(`--style muss ${STYLES.join(' | ')} sein`); process.exit(1); }

const { mono, sr } = readAudio(song);
const duration = mono.length / sr;
const map = analyzeAudioData(mono, sr, {});
map.duration = duration;
const dbl = applyAutoDoubleTempo(map);
const { cues: looks, parts } = generateShow(map, { style, seed: seedArg !== null ? +seedArg : null, parts: partsSpec, lasers: !noLayers });
const cues = noEffects ? looks : looks.concat(effectCues(map, parts, { style, led: false })).sort((a, b) => a.time - b.time);
const bars = barTable(map);
const grid = gridFromSongMap(map);
const file = buildShowFile({
    song: { name: nameArg || basename(song), duration, bpm: map.bpm },
    cues,
    // the show's own drops (after refinement or --parts), so the app's
    // pre-drop effects fire where the show has its drops
    grid: noGrid ? null : { ...grid, drops: parts.filter((p, i) => p.type === 'drop' && i > 0 && parts[i - 1].type !== 'drop').map(p => p.start) },
    sections: parts,
    cameraPath: noCamera ? null : cameraForShowFile({ sections: parts, grid, cues }, { style }),
    generator: { tool: 'scripts/song-to-show.mjs', style, lasers: !noLayers, effects: !noEffects, parts: partsArg || 'auto', seed: seedArg !== null ? +seedArg : null, createdAt: new Date().toISOString() },
});
const out = out0 || join(dirname(song), (nameArg || basename(song)).replace(/\.[^.]+$/, '') + SHOW_FILE_SUFFIX);
writeFileSync(out, JSON.stringify(file, null, 2));
const check = validateShowFile(file, { patternNames: ALL_PATTERN_NAMES, duration });

if (asJson) {
    console.log(JSON.stringify({ out, bpm: map.bpm, doubled: !!dbl.double, duration, parts, bars, cues, errors: check.errors, warnings: check.warnings }, null, 2));
} else {
    console.log(`Song:   ${basename(song)}  (${fmtTime(duration)}, ${map.bpm} BPM${dbl.double ? ', Tempo verdoppelt' : ''})`);
    console.log(`Raster: ${map.beats.length} Beats, ${map.beats.filter(b => b.isDownbeat).length} Takte, erster Beat bei ${map.beats[0].time.toFixed(3)} s`);
    const lens = bars.slice(1).map((b, i) => b.time - bars[i].time).sort((a, b) => a - b);
    const med = lens[lens.length >> 1] || 0;
    const wobbly = lens.length ? bars.slice(1).filter((b, i) => Math.abs((b.time - bars[i].time) - med) > med * 0.02).length : 0;
    if (wobbly) console.log(`Achtung: ${wobbly} Takte weichen mehr als 2 % von der Taktlänge ab (Raster schwankt – Drops in --bars prüfen).`);
    if (showBars) {
        const bar = v => '█'.repeat(Math.round(v * 10)).padEnd(10, '·');
        console.log('\nTakte (Lautheit | Bass | Kick | Build-up | Teil laut Analyse):');
        for (const b of bars) console.log(`  ${String(b.bar).padStart(3)} ${fmtTime(b.time).padStart(7)}  ${bar(b.energy)} ${bar(b.bass)} ${bar(b.kick)} ${bar(b.buildUp)}  ${b.type}`);
    }
    console.log('\nTeile:');
    for (const p of parts) console.log(`  Takt ${String(p.bar).padStart(3)}  ${fmtTime(p.start).padStart(7)} – ${fmtTime(p.end).padStart(7)}  ${String(p.bars).padStart(3)} Takte  ${p.label}`);
    console.log(`  (als --parts: "${parts.map(p => `${p.bar}:${p.type}`).join(',')}")`);
    console.log(`\nCues (${cues.length}):`);
    for (const c of cues) {
        const v = c.value !== undefined ? (c.action === 'laser' ? describeLayer(c.value) : String(c.value)) : '';
        console.log(`  ${fmtTime(c.time).padStart(7)}  ${c.action.padEnd(8)} ${v.padEnd(14)}${c.beats ? '  ' + c.beats + ' Beats  ' : '  '}${c.note || ''}`);
    }
    if (file.cameraPath) console.log(`\n${describeShots(file.cameraPath, duration)}`);
    console.log(`\nGeschrieben: ${out}`);
    if (check.errors.length) console.log('FEHLER:\n  ' + check.errors.join('\n  '));
    if (check.warnings.length) console.log('Hinweise:\n  ' + check.warnings.join('\n  '));
}
process.exit(check.errors.length ? 2 : 0);
