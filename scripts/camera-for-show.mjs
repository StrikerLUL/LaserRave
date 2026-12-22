// Makes the camera flight for a finished show file (new or edited by hand).
//
//   node scripts/camera-for-show.mjs show.laserrave-show.json [--style ruhig|normal|wild] [--out datei]
//
// Uses the parts, the beat grid and the cues of the file (cuts on look
// changes, arrives on the blackout before the drop). Everything else in the
// file stays as it is; an existing "cameraPath" is replaced. Without --out the
// show file itself is written.
import { readFileSync, writeFileSync } from 'node:fs';
import { STYLES } from '../src/ShowGenerator.js';
import { cameraForShowFile } from '../src/AutoCamera.js';
import { buildShowFile, validateShowFile } from '../src/ShowFile.js';
import { describeShots } from './lib/camera.mjs';

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const style = flag('--style'), out = flag('--out');
const showPath = args[0];
if (!showPath) { console.log('node scripts/camera-for-show.mjs show.laserrave-show.json [--style ruhig|normal|wild] [--out datei]'); process.exit(1); }
if (style && !STYLES.includes(style)) { console.error(`--style muss ${STYLES.join(' | ')} sein`); process.exit(1); }
try {
    const file = JSON.parse(readFileSync(showPath, 'utf8'));
    const { errors } = validateShowFile(file);
    if (errors.length) throw new Error(errors.join('\n'));
    file.cameraPath = buildShowFile({ cameraPath: cameraForShowFile(file, { style }) }).cameraPath;
    writeFileSync(out || showPath, JSON.stringify(file, null, 2));
    console.log(describeShots(file.cameraPath, file.song.duration));
    console.log(`\nGeschrieben: ${out || showPath}`);
} catch (e) { console.error(`FEHLER: ${e.message}`); process.exit(2); }
