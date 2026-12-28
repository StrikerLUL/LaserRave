import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFileName, exportRange, joinSegments, previewSegments, segmentFrames } from '../src/VideoExport.js';

const make = (channels, length, sampleRate) => { const d = Array.from({ length: channels }, () => new Float32Array(length)); return { numberOfChannels: channels, length, sampleRate, getChannelData: c => d[c] }; };

test('range "part": the song part at the playhead, otherwise the whole song', () => {
    assert.deepEqual(exportRange('part', 200, 60, { part: { start: 40, end: 71 } }), { start: 40, end: 71 });
    assert.deepEqual(exportRange('part', 200, 60), { start: 0, end: 200 });
    assert.match(exportFileName('Song.mp3', { range: 'part', size: 'fhd' }), /Lasershow Teil fullhd\.mp4$/);
});

test('preview: a clip is shown whole, a song in short pieces of its parts', () => {
    assert.deepEqual(previewSegments({ start: 50, end: 80 }, []), [{ start: 50, end: 80 }]);
    const parts = Array.from({ length: 14 }, (_, i) => ({ start: i * 15, end: i * 15 + 10 + i % 5 }));
    const seg = previewSegments({ start: 0, end: 210 }, parts);
    assert.equal(seg.length, 10);
    assert.ok(seg.every((s, i) => s.end - s.start === 4 && (i === 0 || s.start > seg[i - 1].start)));
    assert.equal(previewSegments({ start: 0, end: 200 }, null).length, 8);
});

test('frames follow the segments, the sound has the same length', () => {
    const seg = [{ start: 1, end: 2 }, { start: 5, end: 7 }];
    const f = segmentFrames(seg, 30);
    assert.equal(f.length, 90);
    assert.deepEqual([f[0], f[30].cut, f[30].t, f[31].cut], [{ t: 1, cut: true }, true, 5, false]);
    const buf = make(2, 1000, 100);
    buf.getChannelData(0).forEach((_, i, a) => { a[i] = i / 1000; });
    const out = joinSegments(buf, seg, make);
    assert.equal(out.length, 300);
    assert.ok(Math.abs(out.getChannelData(0)[150] - 0.55) < 1e-6);
});
