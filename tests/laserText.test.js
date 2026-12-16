import test from 'node:test';
import assert from 'node:assert/strict';
import { LASER_FONT, glyphFor } from '../src/LaserTextFont.js';
import {
    layoutText, layoutPaths, wrapWords, strokeProgress, beatsToWrite, isComplete, partialStroke,
    scrollOffset, clipSegment, orderStrokes,
} from '../src/LaserText.js';

test('font: every glyph has strokes with at least two points inside its box', () => {
    for (const [ch, gl] of Object.entries(LASER_FONT)) {
        assert.ok(gl.s.length > 0, ch);
        for (const s of gl.s) {
            assert.ok(s.length >= 2, ch);
            for (const [x, y] of s) {
                assert.ok(Number.isFinite(x) && Number.isFinite(y), ch);
                assert.ok(x > -0.45 && x < gl.w + 0.45 && y > -0.3 && y < 1.4, `${ch} ${x},${y}`);
            }
        }
    }
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ÄÖÜ!?.,-') assert.ok(glyphFor(ch), ch);
    assert.ok(glyphFor('a'), 'lower case is drawn as upper case');
});

test('layout: whole text fits the wall box, long lines wrap', () => {
    const lay = layoutText('WELCOME TO THE RAVE', { width: 44, height: 14 });
    assert.ok(lay.strokes.length > 20);
    for (const s of lay.strokes) for (const [x, y] of s.pts) assert.ok(Math.abs(x) <= 22.01 && Math.abs(y) <= 7.01);
    assert.ok(lay.letterHeight <= 4.2 + 1e-9);
    assert.ok(wrapWords(['WELCOME', 'TO', 'THE', 'RAVE']).length >= 2);
    assert.equal(wrapWords(['HI']).length, 1);
    // a very long lyric line still fits
    const long = layoutText('THIS IS A VERY LONG LYRIC LINE THAT GOES ON AND ON AND ON', { width: 44, height: 14 });
    for (const s of long.strokes) for (const [x, y] of s.pts) assert.ok(Math.abs(x) <= 22.01 && Math.abs(y) <= 7.01);
    // empty / unknown characters give no strokes, no crash
    assert.equal(layoutText('   ').strokes.length, 0);
    assert.equal(layoutText('😀').strokes.length, 0);
});

test('layout: strokes are written word by word from left to right', () => {
    const lay = layoutText('AB CD', { width: 44, height: 14 });
    const words = lay.strokes.map(s => s.word);
    assert.deepEqual(words, [...words].sort((a, b) => a - b));
    const firstX = w => Math.min(...lay.strokes.filter(s => s.word === w).flatMap(s => s.pts.map(p => p[0])));
    assert.ok(firstX(0) < firstX(1));
    // starts accumulate
    lay.strokes.forEach((s, i) => { if (i) assert.ok(s.start >= lay.strokes[i - 1].start); });
});

test('orderStrokes: next stroke starts near where the last one ended', () => {
    const out = orderStrokes([{ pts: [[5, 0], [6, 0]] }, { pts: [[1, 0], [0, 0]] }]);
    assert.deepEqual(out[0].pts, [[0, 0], [1, 0]]); // reversed to start at the left
});

test('write style: text is complete after beatsToWrite beats, partly drawn before', () => {
    const lay = layoutText('HELLO');
    const n = beatsToWrite(lay, 1);
    assert.equal(n, 2);
    assert.equal(beatsToWrite(layoutText('WELCOME TO THE RAVE'), 1), 3);
    assert.equal(beatsToWrite(lay, 2), 1); // faster tempo
    assert.ok(!isComplete(strokeProgress(lay, 'write', { beats: 1, beatsToWrite: n })));
    assert.ok(isComplete(strokeProgress(lay, 'write', { beats: n, beatsToWrite: n })));
    const zero = strokeProgress(lay, 'write', { beats: 0, beatsToWrite: n });
    assert.ok(zero.every(v => v === 0));
    assert.ok(isComplete(strokeProgress(lay, 'instant', { beats: 0 })));
});

test('words style: one word per beat', () => {
    const lay = layoutText('ONE TWO THREE');
    const p = strokeProgress(lay, 'words', { beats: 1.6, beatsPerWord: 1 });
    lay.strokes.forEach((s, i) => {
        if (s.word === 0) assert.equal(p[i], 1);
        if (s.word === 2) assert.equal(p[i], 0);
    });
    assert.ok(isComplete(strokeProgress(lay, 'words', { beats: 3, beatsPerWord: 1 })));
});

test('partialStroke cuts a polyline at a fraction of its length', () => {
    const pts = [[0, 0], [1, 0], [1, 1]];
    assert.deepEqual(partialStroke(pts, 2, 0.25), [[0, 0], [0.5, 0]]);
    assert.deepEqual(partialStroke(pts, 2, 0.75), [[0, 0], [1, 0], [1, 0.5]]);
    assert.equal(partialStroke(pts, 2, 0).length, 0);
    assert.equal(partialStroke(pts, 2, 1), pts);
});

test('Lauftext runs right to left and clips at the wall edge', () => {
    const lay = layoutText('HELLO WORLD', { oneLine: true, maxLetter: 5 });
    const a = scrollOffset(lay, 44, 0), b = scrollOffset(lay, 44, 1);
    assert.ok(b < a);
    assert.ok(a > 22); // starts outside on the right
    assert.equal(clipSegment(30, 0, 40, 0, 22), null);
    assert.deepEqual(clipSegment(20, 0, 24, 2, 22), [20, 0, 22, 1]);
});

test('SVG paths are scaled to the wall height', () => {
    const lay = layoutPaths([[[-0.5, -0.5], [0.5, 0.5]]], { height: 14 });
    const ys = lay.strokes[0].pts.map(p => p[1]);
    assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 14) < 1e-9);
});
