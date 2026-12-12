// Checks the drum-hit detection on a real song.
//   node scripts/measure-hits.mjs song.wav [more.wav …]
// WAV only (16-bit PCM or 32-bit float). Convert an MP3 first, e.g.
//   ffmpeg -i song.mp3 -ac 1 -ar 22050 song.wav
// Prints how many kicks / snares / hats were found and how many kick hits sit
// on a clear attack in the raw audio (an independent, simple onset check),
// so changes to LaserDynamics.js can be compared on real music.
import { readFileSync } from 'node:fs';
import { analyzeAudioData } from '../src/MusicAnalysis.js';
import { extractDrumHits } from '../src/LaserDynamics.js';

function readWav(path) {
    const b = readFileSync(path);
    if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${path}: keine WAV-Datei`);
    let p = 12, fmt = null, data = null;
    while (p + 8 <= b.length) {
        const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4);
        if (id === 'fmt ') fmt = { format: b.readUInt16LE(p + 8), ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
        if (id === 'data') data = b.subarray(p + 8, p + 8 + size);
        p += 8 + size + (size & 1);
    }
    if (!fmt || !data) throw new Error(`${path}: WAV ohne fmt/data`);
    const bytes = fmt.bits / 8, frames = Math.floor(data.length / (bytes * fmt.ch));
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < fmt.ch; c++) {
            const o = (i * fmt.ch + c) * bytes;
            s += fmt.format === 3 ? data.readFloatLE(o) : (fmt.bits === 16 ? data.readInt16LE(o) / 32768 : 0);
        }
        mono[i] = s / fmt.ch;
    }
    return { mono, sr: fmt.sr };
}

/** Simple independent onset reference: rises of low and high energy in the raw signal. */
function rawAttacks(mono, sr, hop) {
    const n = 1024, step = Math.round(hop * sr), frames = Math.floor((mono.length - n) / step);
    const lo = new Float32Array(frames), hi = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        let a = 0, d = 0;
        for (let j = 1; j < n; j += 2) { const x = mono[i * step + j]; const y = x - mono[i * step + j - 1]; a += x * x; d += y * y; }
        lo[i] = Math.log1p(a * 50); hi[i] = Math.log1p(d * 500);
    }
    const flux = new Float32Array(frames);
    for (let i = 2; i < frames; i++) flux[i] = Math.max(0, lo[i] - Math.max(lo[i - 1], lo[i - 2])) + Math.max(0, hi[i] - Math.max(hi[i - 1], hi[i - 2]));
    const s = [...flux].filter(v => v > 0).sort((x, y) => x - y), p90 = s[Math.floor(s.length * 0.9)] || 0;
    const out = [];
    for (let i = 1; i < frames - 1; i++) if (flux[i] > p90 && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1]) out.push(i * hop + n / 2 / sr);
    return { times: out, level: lo };
}

const files = process.argv.slice(2);
if (!files.length) { console.log('node scripts/measure-hits.mjs song.wav [sensitivity 0..1]'); process.exit(1); }
const sensArg = Number(files[files.length - 1]);
const sens = Number.isFinite(sensArg) && files.length > 1 ? (files.pop(), sensArg) : 0.35;
for (const f of files) {
    const { mono, sr } = readWav(f);
    const map = analyzeAudioData(mono, sr, {});
    const hits = extractDrumHits(map, sens);
    const ref = rawAttacks(mono, sr, map.hopSec);
    const near = (t, arr, tol) => arr.some(r => Math.abs(r - t) <= tol);
    const onAttack = [...hits.kick].filter(t => near(t, ref.times, 0.06)).length;
    const beats = map.beats.map(b => b.time);
    const refOnBeat = ref.times.filter(t => near(t, beats, 0.05));
    const caught = refOnBeat.filter(t => near(t, [...hits.kick], 0.06)).length;
    console.log(`${f}\n  ${map.bpm.toFixed(1)} BPM, ${beats.length} Beats, Empfindlichkeit ${sens}`);
    console.log(`  Kicks ${hits.kick.length}, Snares ${hits.snare.length}, Hi-Hats ${hits.hat.length}`);
    console.log(`  Kicks auf einem klaren Schlag im Audio: ${Math.round(100 * onAttack / Math.max(1, hits.kick.length))} %`);
    console.log(`  Klare Schläge auf dem Beat, die erkannt wurden: ${Math.round(100 * caught / Math.max(1, refOnBeat.length))} %`);
}
