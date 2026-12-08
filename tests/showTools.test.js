import test from 'node:test';
import assert from 'node:assert/strict';
import {
    encodeQuarterFrames, MtcDecoder, secondsToMtcFields, chaseDecision,
    planClockPulses, planMtcQuarterFrames, encodeFullFrame, LinkFollower, songPositionPointer,
} from '../src/Timecode.js';
import { buildSetlist, parseSetlist, transitionPlan, applySetlistToQueue, moveItem, normalizeEntry } from '../src/Setlist.js';
import { makeCameraKey, sampleCameraPath, upsertCameraKey, sanitizeCameraPath, removeCameraKey } from '../src/CameraPath.js';
import { buildPreset, parsePreset, encodePreset, decodePreset, presetCodeFromHash, describePreset } from '../src/PresetShare.js';

test('MTC: quarter frames round-trip through the decoder', () => {
    for (const fps of [24, 25, 30]) {
        const dec = new MtcDecoder();
        const t = 3723.48; // 1:02:03 + frames
        let got = null;
        encodeQuarterFrames(t, fps).forEach((m, i) => { got = dec.handleQuarterFrame(m[1], 1000 + i * 10) ?? got; });
        assert.equal(dec.fps, fps);
        const f = secondsToMtcFields(t, fps);
        assert.equal(f.hours, 1); assert.equal(f.minutes, 2); assert.equal(f.seconds, 3);
        // decoded = encoded frame + 2 frames transmission delay
        assert.ok(Math.abs(got - (Math.floor(t * fps) / fps + 2 / fps)) < 1e-6, `fps ${fps}: ${got}`);
        assert.ok(dec.isRunning(1080));
        assert.ok(!dec.isRunning(5000));
    }
});

test('MTC: full frame SysEx locates', () => {
    const dec = new MtcDecoder();
    const t = dec.handleFullFrame(encodeFullFrame(65.2, 25), 0);
    assert.ok(Math.abs(t - 65.2) < 0.041);
});

test('MTC sender: 4 quarter frames per frame, continuous across calls, decodable', () => {
    const st = {};
    const fps = 25;
    const dec = new MtcDecoder();
    let now = 0, songT = 10, sent = 0, last = null;
    for (let i = 0; i < 50; i++) { // 50 × 20 ms = 1 s
        for (const q of planMtcQuarterFrames(st, songT, now, fps, 40)) {
            sent++;
            last = dec.handleQuarterFrame(q.data[1], q.ts) ?? last;
        }
        now += 20; songT += 0.02;
    }
    assert.ok(sent >= 100 && sent <= 104, `sent ${sent}`);
    assert.ok(Math.abs(last - 11) < 0.15, `decoded ${last}`);
});

test('MIDI clock sender: 24 pulses per beat with exact timestamps, restarts after a jump', () => {
    const st = {};
    const bpm = 120; // 500 ms per beat
    let all = [];
    for (let now = 0; now < 1000; now += 16) all = all.concat(planClockPulses(st, now / 500, bpm, now, 30));
    assert.ok(all.length >= 48 && all.length <= 50, `pulses ${all.length}`);
    const gaps = all.slice(1).map((t, i) => t - all[i]);
    assert.ok(gaps.every(g => Math.abs(g - 500 / 24) < 0.01));
    st.jumped = false;
    planClockPulses(st, 40, bpm, 1000, 30);
    assert.equal(st.jumped, true);
    assert.deepEqual(songPositionPointer(4), [0xF2, 16, 0]);
});

test('chase decisions', () => {
    assert.equal(chaseDecision({ mtcTime: 10, mtcRunning: true, songTime: 0, playing: false, duration: 200 }).action, 'play');
    assert.equal(chaseDecision({ mtcTime: 10, mtcRunning: true, songTime: 10.05, playing: true, duration: 200 }).action, 'none');
    const s = chaseDecision({ mtcTime: 10, mtcRunning: true, songTime: 12, playing: true, duration: 200, offset: 2 });
    assert.equal(s.action, 'none');
    assert.equal(chaseDecision({ mtcTime: 50, mtcRunning: true, songTime: 12, playing: true, duration: 200 }).action, 'seek');
    assert.equal(chaseDecision({ mtcTime: 10, mtcRunning: false, songTime: 10, playing: true, duration: 200 }).action, 'pause');
    assert.equal(chaseDecision({ mtcTime: 300, mtcRunning: true, songTime: 10, playing: true, duration: 200 }).action, 'pause');
});

test('Link follower runs the phase on between messages', () => {
    const l = new LinkFollower();
    assert.ok(l.handle({ type: 'link', bpm: 120, beat: 8, peers: 2 }, 1000));
    assert.ok(l.isActive(1500));
    assert.ok(Math.abs(l.getPhase(1250) - 8.5) < 1e-9);
    assert.ok(!l.isActive(3000));
});

test('setlist: transitions, export without audio, import by song name', () => {
    assert.deepEqual(transitionPlan(null, { crossfade: false }), { mode: 'cut' });
    assert.deepEqual(transitionPlan(normalizeEntry({ transition: 'blackout', pauseSec: 3 })), { mode: 'blackout', pauseSec: 3 });
    const items = [
        { name: 'Intro.mp3', file: { fake: 1 }, transition: 'cut', songMap: { cues: [{ id: 'c1', time: 4 }] } },
        { name: 'Peak.wav', file: { fake: 2 }, transition: 'crossfade', fadeSec: 12 },
    ];
    const sl = buildSetlist('Freitag', items, { withAudio: false });
    assert.equal(sl.items[0].file, undefined);
    assert.equal(sl.items[0].cues.length, 1);
    const back = parseSetlist(JSON.stringify(sl));
    const queue = [{ name: 'peak.WAV' }, { name: 'Other.mp3' }, { name: 'intro.mp3' }];
    const r = applySetlistToQueue(back, queue);
    assert.deepEqual(r.items.map(i => i.name), ['intro.mp3', 'peak.WAV', 'Other.mp3']);
    assert.equal(r.matched, 2);
    assert.equal(r.items[0].transition, 'cut');
    assert.equal(r.items[1].fadeSec, 12);
    assert.throws(() => parseSetlist('{"format":"x"}'));
    const list = ['a', 'b', 'c'];
    assert.equal(moveItem(list, 2, 0), 0);
    assert.deepEqual(list, ['c', 'a', 'b']);
});

test('camera path: spline passes through keys, holds at the ends, hold = cut', () => {
    let p = [];
    p = upsertCameraKey(p, makeCameraKey(0, [0, 2, 20], [0, 0, 0], 50));
    p = upsertCameraKey(p, makeCameraKey(10, [10, 5, 10], [0, 3, 0], 70));
    p = upsertCameraKey(p, makeCameraKey(20, [0, 10, -10], [0, 0, 0], 40, 'hold'));
    p = upsertCameraKey(p, makeCameraKey(30, [-5, 2, 5], [1, 1, 1], 60));
    assert.deepEqual(sampleCameraPath(p, -1).pos, [0, 2, 20]);
    assert.deepEqual(sampleCameraPath(p, 99).pos, [-5, 2, 5]);
    const at10 = sampleCameraPath(p, 10);
    at10.pos.forEach((v, i) => assert.ok(Math.abs(v - [10, 5, 10][i]) < 1e-9));
    assert.equal(sampleCameraPath(p, 5).fov, 60); // smoothstep(0.5) = 0.5
    assert.deepEqual(sampleCameraPath(p, 25).pos, [0, 10, -10]); // hold until 30
    // replacing a key at the same time keeps the count
    p = upsertCameraKey(p, makeCameraKey(10.01, [1, 1, 1], [0, 0, 0]));
    assert.equal(p.length, 4);
    assert.equal(removeCameraKey(p, p[0].id).length, 3);
    const clean = sanitizeCameraPath([{ time: 5, pos: [1, 2, 3], target: 'x', fov: 500 }, { nope: 1 }]);
    assert.equal(clean.length, 1);
    assert.equal(clean[0].fov, 120);
});

test('preset: build, link code round-trip, hash parsing', async () => {
    const cfg = { stagePreset: 'berghain', laserCount: 12, theme: 'warm', hazeDensity: 0.8, beamSpread: 0.3, junk: 'x', dmx: { enabled: true } };
    const p = buildPreset({ name: 'Bunker', cfg, patterns: [{ id: 'p1', name: 'Fan' }, { id: '__live__' }], cues: [{ id: 'c', time: 1 }], songName: 'a.mp3' });
    assert.equal(p.cfg.junk, undefined);
    assert.equal(p.cfg.dmx, undefined);
    assert.equal(p.patterns.length, 1);
    const code = await encodePreset(p);
    assert.match(code, /^[zj][A-Za-z0-9_-]+$/);
    const back = await decodePreset(code);
    assert.equal(back.cfg.theme, 'warm');
    assert.equal(back.cues.length, 1);
    assert.equal(presetCodeFromHash('#preset=' + code), code);
    assert.equal(presetCodeFromHash('#room=1&preset=abc'), 'abc');
    assert.equal(presetCodeFromHash('#other'), null);
    assert.match(describePreset(back), /Bühne\/Look \(berghain\), 1 eigene Muster, 1 Cues/);
    const clamped = parsePreset({ format: 'laserrave-preset', cfg: { laserCount: 99999 } });
    assert.equal(clamped.cfg.laserCount, 400);
    assert.throws(() => parsePreset({ format: 'nope' }));
});

test('bridge relays Ableton Link (fake module) and takes tempo requests', async (t) => {
    if (typeof WebSocket === 'undefined') { t.skip('no WebSocket in this Node'); return; }
    const { startBridge } = await import('../bridge/artnet-bridge.mjs');
    let tick = null;
    class FakeLink {
        constructor() { this.bpm = 128; this.numPeers = 1; }
        startUpdate(_ms, cb) { tick = cb; }
        stopUpdate() {}
    }
    const bridge = await startBridge({ ws: 0, host: '127.0.0.1', port: 9, quiet: true, link: true, linkModule: FakeLink });
    const { LinkFollower, LinkClient } = await import('../src/Timecode.js');
    const follower = new LinkFollower();
    const client = new LinkClient(follower);
    const statuses = [];
    client.onStatus = s => statuses.push(s);
    client.connect(`ws://127.0.0.1:${bridge.port}`);
    await new Promise(r => setTimeout(r, 300));
    tick(16, 0, 128);
    await new Promise(r => setTimeout(r, 100));
    assert.equal(follower.bpm, 128);
    assert.equal(follower.beat, 16);
    assert.ok(statuses.includes('link'));
    client.setTempo(140);
    await new Promise(r => setTimeout(r, 100));
    client.disconnect();
    await bridge.close();
});

test('show store keeps the camera path', async () => {
    const { extractShow, applyShow } = await import('../src/ShowStore.js');
    const map = { cues: [], cameraPath: [makeCameraKey(2, [1, 2, 3], [0, 0, 0])] };
    const show = extractShow(map, 'a.mp3');
    assert.equal(show.cameraPath.length, 1);
    const fresh = applyShow({ cues: [] }, JSON.parse(JSON.stringify(show)));
    assert.deepEqual(fresh.cameraPath[0].pos, [1, 2, 3]);
});
