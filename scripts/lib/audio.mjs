// Reads a song as mono float samples for the analysis scripts.
// Any format ffmpeg knows (mp3, m4a, flac, ogg, wav …) when ffmpeg is
// installed; without ffmpeg only WAV (16-bit PCM or 32-bit float).
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

/** The app analyses at the AudioContext rate; 44.1 kHz matches most setups. */
export const ANALYSIS_RATE = 44100;

export function hasFfmpeg() {
    try { return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0; } catch (e) { return false; }
}

export function readWav(path) {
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
    if (!((fmt.format === 1 && fmt.bits === 16) || (fmt.format === 3 && fmt.bits === 32))) throw new Error(`${path}: nur 16-bit PCM oder 32-bit float WAV (ohne ffmpeg)`);
    const bytes = fmt.bits / 8, frames = Math.floor(data.length / (bytes * fmt.ch));
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < fmt.ch; c++) {
            const o = (i * fmt.ch + c) * bytes;
            s += fmt.format === 3 ? data.readFloatLE(o) : data.readInt16LE(o) / 32768;
        }
        mono[i] = s / fmt.ch;
    }
    return { mono, sr: fmt.sr };
}

/** Decodes any audio file to mono float32 at ANALYSIS_RATE (needs ffmpeg) or reads a WAV. */
export function readAudio(path) {
    if (hasFfmpeg()) {
        const r = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-ac', '1', '-ar', String(ANALYSIS_RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
        if (r.status !== 0) throw new Error(`ffmpeg konnte ${path} nicht lesen: ${String(r.stderr || '').trim()}`);
        const buf = r.stdout;
        const mono = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length - (buf.length % 4))));
        return { mono, sr: ANALYSIS_RATE };
    }
    if (/\.wav$/i.test(path)) return readWav(path);
    throw new Error('ffmpeg fehlt: nur WAV-Dateien gehen ohne ffmpeg (z. B. vorher umwandeln: ffmpeg -i song.mp3 song.wav).');
}
