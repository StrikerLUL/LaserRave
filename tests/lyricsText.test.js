import assert from 'node:assert/strict';
import { test, describe } from 'node:test';
import {
    cleanLyrics, collapseRepeats, chunkBounds, lyricAt, parseLyricsJson, splitLine,
    resampleTo16k, loadLyricsSettings, saveLyricsSettings, LYRICS_DEFAULTS,
} from '../src/LyricsText.js';
import { transcribeSong, downloadTracker } from '../src/ai-worker.js';

describe('cleanLyrics', () => {
    test('drops Whisper hallucinations and filler', () => {
        const out = cleanLyrics([
            { timestamp: [0, 2], text: ' Thank you for watching!' },
            { timestamp: [2, 4], text: ' and' },
            { timestamp: [4, 6], text: ' [Music]' },
            { timestamp: [6, 8], text: ' ♪ ♪' },
            { timestamp: [10, 12], text: ' Never stop the music now.' },
            { timestamp: [14, 16], text: ' Vielen Dank fürs Zuschauen' },
            { timestamp: [18, 20], text: ' This is a very interesting video.' },
        ]);
        assert.deepEqual(out.map(l => l.text), ['Never stop the music now.']);
    });

    test('collapses decoding loops inside a line', () => {
        const out = cleanLyrics([{ timestamp: [60, null], text: ' Every time I die, I die, I die, I die, I die, I die, I die, die, die, die, die' }], { maxChars: 200 });
        assert.equal(out.length, 1);
        assert.ok(out[0].text.length < 40, out[0].text);
    });

    test('a line repeated 4+ times in a row is kept once', () => {
        const chunks = Array.from({ length: 8 }, (_, i) => ({ timestamp: [i * 2, i * 2 + 2], text: " I'm happy to be here." }));
        assert.equal(cleanLyrics(chunks).length, 1);
        // a chorus line twice is fine
        assert.equal(cleanLyrics(chunks.slice(0, 2)).length, 2);
    });

    test('gives null / huge end times a sensible length and never overlaps the next line', () => {
        const out = cleanLyrics([
            { timestamp: [30, 45], text: ' Hard.' },
            { timestamp: [45, null], text: ' Never stop the music now.' },
            { timestamp: [46, 47], text: ' Jump' },
        ]);
        assert.ok(out[0].timestamp[1] < 34, JSON.stringify(out[0]));
        assert.ok(out[1].timestamp[1] <= 46);
    });

    test('splits long lines for the laser and keeps the time span', () => {
        const out = cleanLyrics([{ timestamp: [10, 16], text: ' We are dancing till the morning light, feel the bass inside your heart' }], { maxChars: 28 });
        assert.ok(out.length >= 3);
        assert.ok(out.every(l => l.text.length <= 28));
        assert.equal(out[0].timestamp[0], 10);
        assert.ok(Math.abs(out.at(-1).timestamp[1] - 16) < 0.05);
        for (let i = 1; i < out.length; i++) assert.ok(out[i].timestamp[0] >= out[i - 1].timestamp[0]);
    });
});

test('collapseRepeats keeps normal text', () => {
    assert.equal(collapseRepeats('Hands up in the air tonight'), 'Hands up in the air tonight');
    assert.equal(collapseRepeats('la la la la la la'), 'la la');
});

test('splitLine', () => {
    assert.deepEqual(splitLine('aa bb cc', 5), ['aa bb', 'cc']);
});

describe('chunkBounds', () => {
    test('short audio is one piece', () => {
        assert.deepEqual(chunkBounds(new Float32Array(16000 * 10)), [[0, 160000]]);
    });

    test('cuts long audio at the quiet moment, never longer than 30 s', () => {
        const rate = 16000, a = new Float32Array(rate * 75);
        for (let i = 0; i < a.length; i++) a[i] = Math.sin(i / 5) * 0.5;
        for (let i = 24 * rate; i < 24.4 * rate; i++) a[i] = 0;    // pause at 24 s
        const b = chunkBounds(a);
        assert.equal(b[0][0], 0);
        assert.ok(Math.abs(b[0][1] / rate - 24.2) < 0.3, String(b[0][1] / rate));
        for (const [s, e] of b) assert.ok(e - s <= 30 * rate);
        assert.equal(b.at(-1)[1], a.length);
        for (let i = 1; i < b.length; i++) assert.equal(b[i][0], b[i - 1][1]);
    });
});

test('resampleTo16k keeps length and removes highs above 8 kHz', () => {
    const sr = 44100, n = sr;
    const hi = new Float32Array(n), lo = new Float32Array(n);
    for (let i = 0; i < n; i++) { hi[i] = Math.sin(2 * Math.PI * 12000 * i / sr); lo[i] = Math.sin(2 * Math.PI * 440 * i / sr); }
    const rms = a => Math.sqrt(a.slice(2000).reduce((s, v) => s + v * v, 0) / (a.length - 2000));
    const rHi = resampleTo16k(hi, sr), rLo = resampleTo16k(lo, sr);
    assert.equal(rLo.length, 16000);
    assert.ok(rms(rLo) > 0.6, 'speech band passes');
    assert.ok(rms(rHi) < 0.15, `12 kHz must not fold down (rms ${rms(rHi)})`);
});

describe('lyricAt', () => {
    const l = [{ timestamp: [1, 2], text: 'A' }, { timestamp: [5, null], text: 'B' }];
    test('finds the current line', () => {
        assert.equal(lyricAt(l, 0.5), null);
        assert.equal(lyricAt(l, 1.5).text, 'A');
        assert.equal(lyricAt(l, 2.3).text, 'A');
        assert.equal(lyricAt(l, 3), null);
        assert.equal(lyricAt(l, 99).text, 'B');
        assert.equal(lyricAt([], 1), null);
    });
});

test('parseLyricsJson checks the format and sorts', () => {
    assert.deepEqual(parseLyricsJson('[{"timestamp":[3,4],"text":"b"},{"timestamp":[1,2],"text":"a"}]').map(x => x.text), ['a', 'b']);
    assert.throws(() => parseLyricsJson('{'), /gültiges JSON/);
    assert.throws(() => parseLyricsJson('{"a":1}'), /Liste/);
    assert.throws(() => parseLyricsJson('[{"text":"x"}]'), /Zeile 1/);
});

test('lyrics settings round-trip with defaults for junk', () => {
    const mem = new Map();
    const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    assert.deepEqual(loadLyricsSettings(store), LYRICS_DEFAULTS);
    saveLyricsSettings(store, { auto: true, language: 'german', model: 'tiny' });
    assert.deepEqual(loadLyricsSettings(store), { auto: true, language: 'german', model: 'tiny' });
    mem.set('laserrave.lyrics', '{"language":"klingon","model":"huge"}');
    assert.deepEqual(loadLyricsSettings(store), LYRICS_DEFAULTS);
});

test('transcribeSong offsets each piece, passes the language and cleans up', async () => {
    const sr = 44100, sec = 70;
    const mono = new Float32Array(sr * sec).map((_, i) => Math.sin(i / 7) * 0.3);
    const calls = [];
    const stub = async (audio, opts) => {
        calls.push({ len: audio.length, opts });
        return { chunks: [{ timestamp: [1, 3], text: ` Line ${calls.length}` }, { timestamp: [5, 7], text: ' Thanks for watching!' }] };
    };
    const progress = [];
    const out = await transcribeSong(stub, mono, sr, { language: 'german', onProgress: p => progress.push(p) });
    assert.equal(calls.length, 3);
    assert.ok(calls.every(c => c.opts.language === 'german' && c.opts.task === 'transcribe' && c.len <= 30 * 16000));
    assert.deepEqual(out.map(l => l.text), ['Line 1', 'Line 2', 'Line 3']);
    assert.equal(out[0].timestamp[0], 1);
    assert.ok(out[1].timestamp[0] > 19 && out[2].timestamp[0] > 37);
    assert.equal(progress.at(-1), 100);
});

test('downloadTracker sums file progress', () => {
    const t = downloadTracker();
    assert.equal(t({ status: 'initiate', file: 'a' }), null);
    assert.deepEqual(t({ status: 'progress', file: 'a', loaded: 50, total: 100e6 }), { percent: 0, mb: 100 });
    t({ status: 'progress', file: 'b', loaded: 100e6, total: 100e6 });
    assert.deepEqual(t({ status: 'done', file: 'a' }), { percent: 100, mb: 200 });
});
