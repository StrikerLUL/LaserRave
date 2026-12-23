// Puts flames, CO₂ and fireworks into a finished show file.
//
//   node scripts/effects-for-show.mjs show.laserrave-show.json [SONG] [--style ruhig|normal|wild]
//        [--genre techno|house|hardstyle|dnb|pop] [--ohne-kamera] [--out datei]
//
// Writes "pyro", "co2" and "fireworks" cues for the drops of the file (its
// parts and its beat grid); cues of these three kinds that are already there
// are replaced, everything else stays. With the song the fireworks go to the
// loudest drop, without it to the longest one. The camera flight is made again
// so that it shows the sky during the fireworks (--ohne-kamera: leave it).
// Without --out the show file itself is written.
import { readFileSync, writeFileSync } from 'node:fs';
import { readAudio } from './lib/audio.mjs';
import { describeShots } from './lib/camera.mjs';
import { analyzeAudioData, applyAutoDoubleTempo } from '../src/MusicAnalysis.js';
import { effectsForShowFile } from '../src/AutoShow.js';
import { cameraForShowFile } from '../src/AutoCamera.js';
import { STYLES } from '../src/ShowGenerator.js';
import { GENRES } from '../src/ShowGenres.js';
import { CUE_LABELS } from '../src/Cues.js';
import { buildShowFile, validateShowFile, fmtTime } from '../src/ShowFile.js';

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const bool = n => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const style = flag('--style'), genre = flag('--genre') || 'auto', out = flag('--out'), noCamera = bool('--ohne-kamera');
const [showPath, song] = args;
if (!showPath) { console.log('node scripts/effects-for-show.mjs show.laserrave-show.json [SONG] [--style ruhig|normal|wild] [--genre techno|house|hardstyle|dnb|pop] [--ohne-kamera] [--out datei]'); process.exit(1); }
if (style && !STYLES.includes(style)) { console.error(`--style muss ${STYLES.join(' | ')} sein`); process.exit(1); }
if (genre !== 'auto' && !GENRES[genre]) { console.error(`--genre muss ${Object.keys(GENRES).join(' | ')} sein`); process.exit(1); }

const EFFECTS = ['pyro', 'co2', 'fireworks'];
try {
    const file = JSON.parse(readFileSync(showPath, 'utf8'));
    const before = validateShowFile(file);
    if (before.errors.length) throw new Error(before.errors.join('\n'));
    let map = null;
    if (song) {
        const { mono, sr } = readAudio(song);
        map = analyzeAudioData(mono, sr, {});
        applyAutoDoubleTempo(map);
    }
    const effects = effectsForShowFile(file, { style, genre, map });
    file.cues = file.cues.filter(c => !EFFECTS.includes(c.action)).concat(effects).sort((a, b) => a.time - b.time);
    if (!noCamera) file.cameraPath = buildShowFile({ cameraPath: cameraForShowFile(file, { style }) }).cameraPath;
    const { errors } = validateShowFile(file);
    if (errors.length) throw new Error(errors.join('\n'));
    writeFileSync(out || showPath, JSON.stringify(file, null, 2));
    for (const c of effects) console.log(`  ${fmtTime(c.time).padStart(7)}  ${CUE_LABELS[c.action].padEnd(10)} ${String(c.value ?? '').padEnd(8)} ${c.note || ''}`);
    if (file.cameraPath && !noCamera) console.log(`\n${describeShots(file.cameraPath, file.song.duration)}`);
    console.log(`\nGeschrieben: ${out || showPath}`);
} catch (e) { console.error(`FEHLER: ${e.message}`); process.exit(2); }
