// Shows what every single laser does in a show, as a picture and numbers.
//
//   node scripts/laser-matrix.mjs song.mp3 show.laserrave-show.json
//        [--png bild.png] [--from 60] [--to 80] [--lasers 24] [--fps 40]
//
// Picture: one row per laser (top = left end of the truss), time to the
// right, the laser's colour × brightness. Above the lasers: kick without snare (red),
// snare (white) and hi-hat (blue) hits, thin lines = bar starts.
// Numbers: how many lasers follow the kick / snare, and how different the
// lasers are from each other (0 = all the same).
import { writeFileSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { readAudio } from './lib/audio.mjs';
import { analyzeAudioData, applyAutoDoubleTempo } from '../src/MusicAnalysis.js';
import { parseShowFile, fmtTime } from '../src/ShowFile.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { simulateLaserMatrix, drumFollow, laserSpread, instrumentFollow, instrumentFollowByChunk } from '../src/LaserMatrix.js';
import { kickOnly } from '../src/LaserLayers.js';

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const png = flag('--png'), from = +(flag('--from') || 0), toArg = flag('--to');
const lasers = Math.max(2, Math.min(256, +(flag('--lasers') || 24))), fps = Math.max(5, Math.min(120, +(flag('--fps') || 40)));
const [songPath, showPath] = args;
if (!songPath || !showPath) { console.log('node scripts/laser-matrix.mjs song.mp3 show.laserrave-show.json [--png bild.png] [--from s] [--to s] [--lasers 24] [--fps 40]'); process.exit(1); }

const { mono, sr } = readAudio(songPath);
const duration = mono.length / sr;
const map = analyzeAudioData(mono, sr, {});
map.duration = duration;
applyAutoDoubleTempo(map);
const { show } = parseShowFile(JSON.parse(readFileSync(showPath, 'utf8')), { patternNames: ALL_PATTERN_NAMES, duration });
if (show.grid) { map.beats = show.grid.beats; map.bpm = show.grid.bpm || map.bpm; }
const to = toArg !== null ? +toArg : duration;
const m = simulateLaserMatrix(map, show.cues, { lasers, fps, from, to });
const kick = drumFollow(m, kickOnly(m.hits).kick), snare = drumFollow(m, m.hits.snare);
console.log(`Laser-Matrix ${fmtTime(from)} – ${fmtTime(to)}, ${lasers} Laser, ${show.cues.filter(c => c.action === 'laser').length} Einzel-Laser-Cues`);
console.log(`  folgen der Kick:  ${Math.round(kick.share * lasers)} von ${lasers} Lasern (Korrelation ≥ 0,3; Mittel ${kick.mean.toFixed(2)})`);
console.log(`  folgen der Snare: ${Math.round(snare.share * lasers)} von ${lasers} Lasern (Mittel ${snare.mean.toFixed(2)})`);
console.log(`  Unterschied zwischen den Lasern: ${laserSpread(m).toFixed(2)} (0 = alle gleich)`);
const NAMES = { kick: 'Kick', snare: 'Snare', hat: 'Hi-Hat', bass: 'Bass', lead: 'Melodie', vocal: 'Gesang' };
// per 4 bars: which instrument each laser follows best (correlation ≥ 0,3)
const byChunk = instrumentFollowByChunk(m, map, 16 * 60 / (map.bpm || 120));
const total = Object.values(byChunk.count).reduce((a, b) => a + b, 0) || 1;
console.log(`  je 4 Takte: ${byChunk.instruments.toFixed(1)} Instrumente gleichzeitig auf den Lasern, ${byChunk.following.toFixed(1)} von ${lasers} Lasern folgen einem Instrument`);
console.log(`  Anteil je Instrument: ${Object.entries(byChunk.count).map(([k, v]) => `${NAMES[k]} ${Math.round(100 * v / total)} %`).join(' · ')}`);

if (png) {
    const rowH = 8, drumH = 6, gap = 4;
    const W = m.frames, H = 3 * drumH + gap + lasers * rowH;
    const img = new Uint8Array(W * H * 3);
    const put = (x, y, r, g, b) => { const k = (y * W + x) * 3; img[k] = r; img[k + 1] = g; img[k + 2] = b; };
    const mark = (times, row, c) => {
        for (const t of times || []) {
            const x = Math.round((t - from) * fps);
            if (x < 0 || x >= W) continue;
            for (let y = row * drumH + 1; y < (row + 1) * drumH - 1; y++) put(x, y, ...c);
        }
    };
    mark(kickOnly(m.hits).kick, 0, [255, 70, 70]); mark(m.hits.snare, 1, [240, 240, 240]); mark(m.hits.hat, 2, [90, 150, 255]);
    const y0 = 3 * drumH + gap;
    for (let f = 0; f < m.frames; f++) for (let i = 0; i < lasers; i++) {
        const k = (f * lasers + i) * 3;
        for (let y = 0; y < rowH - 1; y++) put(f, y0 + i * rowH + y, m.rgb[k], m.rgb[k + 1], m.rgb[k + 2]);
    }
    for (const b of map.beats || []) {
        if (!b.isDownbeat) continue;
        const x = Math.round((b.time - from) * fps);
        if (x < 0 || x >= W) continue;
        for (let y = 0; y < H; y++) { const k = (y * W + x) * 3; if (!img[k] && !img[k + 1] && !img[k + 2]) put(x, y, 45, 45, 55); }
    }
    writeFileSync(png, encodePng(img, W, H));
    console.log(`Bild: ${png} (${W}×${H})`);
}

function encodePng(rgb, w, h) {
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1); }
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
