import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCue, addCue, removeCue, cueStateAt, cuesCrossed, sanitizeCues } from '../src/Cues.js';
import { MidiClock } from '../src/MIDIController.js';
import { computeCrossfadeStart } from '../src/BeatSync.js';
import { makeGridBeats } from '../src/MusicAnalysis.js';

test('cue list: patterns and colours hold until the next cue, timed cues expire', () => {
    let cues = [];
    cues = addCue(cues, makeCue(10, 'pattern', 'tunnel'));
    cues = addCue(cues, makeCue(4, 'color', '225'));
    cues = addCue(cues, makeCue(20, 'pattern', 'auto'));
    cues = addCue(cues, makeCue(12, 'blackout', null, 2));
    cues = addCue(cues, makeCue(30, 'color', 'auto'));
    assert.deepEqual(cues.map(c => c.time), [4, 10, 12, 20, 30]);
    assert.deepEqual(cueStateAt(cues, 2), { pattern: null, hue: null, blackout: false, strobe: false });
    assert.equal(cueStateAt(cues, 11).pattern, 'tunnel');
    assert.equal(cueStateAt(cues, 11).hue, 225);
    assert.equal(cueStateAt(cues, 12.5, 0.5).blackout, true);
    assert.equal(cueStateAt(cues, 13.1, 0.5).blackout, false); // 2 beats of 0.5 s
    assert.equal(cueStateAt(cues, 25).pattern, null);
    assert.equal(cueStateAt(cues, 31).hue, null);
    const id = cues[0].id;
    assert.equal(removeCue(cues, id).length, 4);
});

test('cuesCrossed fires each cue once and ignores seeks', () => {
    const cues = [makeCue(5, 'drop'), makeCue(6, 'drop')];
    assert.equal(cuesCrossed(cues, 4.99, 5.01).length, 1);
    assert.equal(cuesCrossed(cues, 5.01, 5.5).length, 0);
    assert.equal(cuesCrossed(cues, 0, 30).length, 0, 'jump over many seconds = seek');
});

test('sanitizeCues drops malformed entries from imported files', () => {
    const out = sanitizeCues([{ time: 3, action: 'drop' }, { time: 'x', action: 'drop' }, { time: 1, action: 'explode' }, null, { time: 1, action: 'strobe', beats: 999 }]);
    assert.equal(out.length, 2);
    assert.equal(out[0].action, 'strobe');
    assert.equal(out[0].beats, 64);
    assert.deepEqual(sanitizeCues('nope'), []);
    assert.throws(() => makeCue(0, 'explode'));
});

test('MIDI clock: tempo, beat phase, start/stop', () => {
    const clk = new MidiClock();
    assert.equal(clk.handle(0xFA, 0), 'start');
    const per = 60000 / 128 / 24;
    let now = 0;
    for (let i = 0; i < 24 * 8; i++) { now = i * per; clk.handle(0xF8, now); }
    assert.ok(Math.abs(clk.bpm - 128) < 0.01, `bpm ${clk.bpm}`);
    assert.ok(clk.isActive(now + 10));
    assert.ok(Math.abs(clk.getPhase(now) - (24 * 8 - 1) / 24) < 0.01);
    assert.equal(clk.handle(0xFC, now), 'stop');
    assert.equal(clk.isActive(now), false);
    assert.equal(clk.handle(0x90, now), null);
});

test('crossfade starts the next song on a bar "1"', () => {
    const oldBeats = makeGridBeats(128, 0.2, 200, 0.023, 0);
    const newBeats = makeGridBeats(124, 0.75, 200, 0.023, 0);
    const r = computeCrossfadeStart(oldBeats, 150.0, 1000, newBeats);
    const down = oldBeats.find(b => b.isDownbeat && b.time >= 150.3);
    assert.ok(Math.abs(r.oldDownbeat - down.time) < 1e-9);
    assert.ok(Math.abs(r.startAt - (1000 + down.time - 150)) < 1e-9);
    assert.ok(Math.abs(r.offset - 0.75) < 1e-9, 'skips to the first bar of the new song');
    const r2 = computeCrossfadeStart([], 10, 5, []);
    assert.ok(Math.abs(r2.startAt - 5.3) < 1e-9 && r2.offset === 0);
});
