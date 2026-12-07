import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import {
    makePattern, sanitizePattern, patternPose, upsertPattern, uniqueId,
    loadPatterns, savePatterns, findCustomPattern, isCustomPattern, CUSTOM_PREFIX, PATTERN_SHAPES, PATTERN_GATES,
} from '../src/PatternEditor.js';
import {
    buildArtDmx, parseArtDmx, writeFixtures, angleToUnit, encodeUniverseMessage, decodeUniverseMessage, FIXTURE_PROFILES,
} from '../src/ArtNet.js';
import { buildShowUniverse, DMXOutput, DMX_DEFAULTS } from '../src/DMXOutput.js';
import { tierSettings, PERFORMANCE_TIERS } from '../src/Performance.js';
import { startBridge, parseArgs } from '../bridge/artnet-bridge.mjs';

function fakeStorage() {
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

// ── Pattern editor ─────────────────────────────────────────────
test('sanitizePattern clamps numbers and drops unknown shapes', () => {
    const p = sanitizePattern({ name: '  Drop Fächer ', shape: 'nope', spread: 99, speed: -3, gate: 'chase', evil: 1 });
    assert.equal(p.name, 'Drop Fächer');
    assert.equal(p.shape, 'fan');
    assert.equal(p.spread, 2);
    assert.equal(p.speed, 0);
    assert.equal(p.gate, 'chase');
    assert.equal(p.evil, undefined);
    assert.equal(p.id, 'drop-faecher');
    assert.equal(sanitizePattern(null), null);
});

test('every shape and gate gives finite poses in range', () => {
    for (const shape of Object.keys(PATTERN_SHAPES)) {
        for (const gate of Object.keys(PATTERN_GATES)) {
            const p = makePattern({ shape, gate, spread: 2, size: 2, speed: 4 });
            for (let i = 0; i < 8; i++) {
                for (const t of [0, 0.37, 5.2]) {
                    const pose = patternPose(p, i, 8, t, { bass: 1, mid: 1, beatPos: t * 2 });
                    assert.ok(Number.isFinite(pose.pan) && Number.isFinite(pose.tilt), `${shape}/${gate}`);
                    assert.ok(Math.abs(pose.pan) < 3 && Math.abs(pose.tilt) < 2, `${shape}/${gate} in range`);
                    assert.ok(pose.gate >= 0 && pose.gate <= 1);
                }
            }
        }
    }
});

test('fan spreads lasers from left to right', () => {
    const p = makePattern({ shape: 'fan', size: 0, midPan: 0 });
    const pans = [0, 1, 2, 3, 4].map(i => patternPose(p, i, 5, 0, {}).pan);
    for (let i = 1; i < pans.length; i++) assert.ok(pans[i] > pans[i - 1]);
    assert.ok(Math.abs(pans[2]) < 1e-9);
});

test('beat-locked pattern repeats every bar at speed 1', () => {
    const p = makePattern({ shape: 'line', speed: 1, beatLocked: true });
    const a = patternPose(p, 2, 6, 0, { beatPos: 1.3 });
    const b = patternPose(p, 2, 6, 99, { beatPos: 5.3 });
    assert.ok(Math.abs(a.pan - b.pan) < 1e-9);
});

test('chase gate lights a moving subset; alternate splits odd/even', () => {
    const chase = makePattern({ gate: 'chase' });
    const on = [...Array(10).keys()].filter(i => patternPose(chase, i, 10, 0, { beatPos: 1 }).gate > 0.5);
    assert.ok(on.length > 0 && on.length < 10);
    const alt = makePattern({ gate: 'alternate' });
    const g0 = patternPose(alt, 0, 4, 0, { beatPos: 0.2 }).gate;
    const g1 = patternPose(alt, 1, 4, 0, { beatPos: 0.2 }).gate;
    assert.notEqual(g0, g1);
    assert.equal(patternPose(alt, 0, 4, 0, { beatPos: 1.2 }).gate, g1);
});

test('patterns persist, ids stay unique and custom names resolve', () => {
    const s = fakeStorage();
    let list = [];
    list = upsertPattern(list, makePattern({ name: 'A' }));
    const id2 = uniqueId(list, 'A');
    assert.equal(id2, 'a-2');
    list = upsertPattern(list, makePattern({ name: 'A', id: id2, shape: 'circle' }));
    assert.equal(list.length, 2);
    list = upsertPattern(list, { ...list[0], shape: 'wave' });
    assert.equal(list.length, 2);
    assert.equal(list[0].shape, 'wave');
    assert.ok(savePatterns(s, list));
    const back = loadPatterns(s);
    assert.deepEqual(back, list);
    assert.ok(isCustomPattern(CUSTOM_PREFIX + 'a-2'));
    assert.equal(findCustomPattern(back, CUSTOM_PREFIX + 'a-2').shape, 'circle');
    assert.equal(findCustomPattern(back, 'fan'), null);
    s.setItem('laserrave.patterns.v1', '{broken');
    assert.deepEqual(loadPatterns(s), []);
});

// ── Art-Net / DMX ──────────────────────────────────────────────
test('ArtDmx packet follows the Art-Net header layout', () => {
    const data = new Uint8Array(512); data[0] = 255; data[511] = 7;
    const pkt = buildArtDmx(0x123, 9, data);
    assert.equal(pkt.length, 18 + 512);
    assert.equal(String.fromCharCode(...pkt.subarray(0, 7)), 'Art-Net');
    assert.equal(pkt[8], 0x00); assert.equal(pkt[9], 0x50);
    assert.equal(pkt[11], 14);
    assert.equal(pkt[12], 9);
    assert.equal(pkt[14], 0x23); assert.equal(pkt[15], 0x01);
    assert.equal((pkt[16] << 8) | pkt[17], 512);
    const back = parseArtDmx(pkt);
    assert.equal(back.universe, 0x123);
    assert.equal(back.data[0], 255);
    assert.equal(back.data[511], 7);
    // odd lengths are padded to even
    assert.equal(buildArtDmx(0, 1, new Uint8Array(3)).length, 18 + 4);
});

test('writeFixtures maps colour, dimmer and angles per profile', () => {
    const u = new Uint8Array(512);
    const next = writeFixtures(u, [
        { intensity: 1, r: 1, g: 0, b: 0.5, pan: 0, tilt: 0, strobe: true },
        { intensity: 0.5, r: 0, g: 1, b: 0, pan: Math.PI / 2, tilt: -Math.PI, strobe: false },
    ], { startAddress: 10, profile: 'laser7', panRange: 360, tiltRange: 360 });
    assert.equal(next, 24);
    assert.deepEqual([...u.subarray(9, 16)], [255, 255, 0, 128, 128, 128, 230]);
    assert.equal(u[16], 128);           // dimmer 0.5
    assert.equal(u[20], 191);           // pan +90° of 360 → 0.75
    assert.equal(u[21], 0);             // tilt −180° → 0
    assert.equal(u[8], 0);              // nothing before the start address
    assert.equal(angleToUnit(10, 90), 1); // clamped
});

test('16-bit moving head profile writes coarse and fine bytes', () => {
    const u = new Uint8Array(512);
    writeFixtures(u, [{ pan: 0.1, tilt: 0, intensity: 1, r: 1, g: 1, b: 1 }], { startAddress: 1, profile: 'mh9', panRange: 540, tiltRange: 270 });
    const v = Math.round(angleToUnit(0.1, 540) * 65535);
    assert.equal(u[0], v >> 8);
    assert.equal(u[1], v & 0xff);
    assert.equal(u[4], 255);
});

test('fixtures that do not fit in 512 channels are skipped', () => {
    const u = new Uint8Array(512);
    const many = Array.from({ length: 100 }, () => ({ intensity: 1, r: 1, g: 1, b: 1 }));
    const next = writeFixtures(u, many, { startAddress: 1, profile: 'laser7' });
    assert.ok(next <= 513);
    assert.equal(Object.keys(FIXTURE_PROFILES).length >= 4, true);
});

test('show universe places moving heads after the lasers', () => {
    const cfg = { ...DMX_DEFAULTS, laserStart: 1, mhStart: 0 };
    const u = buildShowUniverse([{ intensity: 1 }, { intensity: 1 }], [{ intensity: 1, r: 1 }], cfg);
    assert.equal(u[0], 255);            // laser 1 dimmer
    assert.equal(u[7], 255);            // laser 2 dimmer
    assert.equal(u[14 + 4], 255);       // moving head dimmer (channel 5 of mh9)
    const msg = decodeUniverseMessage(encodeUniverseMessage(3, u));
    assert.equal(msg.universe, 3);
    assert.equal(msg.data.length, 512);
});

test('DMXOutput throttles to the configured rate', () => {
    const sent = [];
    class FakeWS { constructor() { this.readyState = 1; this.bufferedAmount = 0; setTimeout(() => this.onopen && this.onopen(), 0); } send(m) { sent.push(m); } close() {} }
    const out = new DMXOutput(FakeWS);
    const cfg = { ...DMX_DEFAULTS, enabled: true, rate: 10 };
    out.update(0, cfg, () => ({ lasers: [], heads: [] }));
    out.state = 'connected';
    let n = 0;
    for (let ms = 0; ms <= 1000; ms += 16) if (out.update(ms, cfg, () => ({ lasers: [{ intensity: 1 }], heads: [] }))) n++;
    assert.ok(n >= 8 && n <= 11, `sent ${n}`);
    out.update(2000, { ...cfg, enabled: false }, () => ({}));
    assert.equal(out.state, 'off');
});

test('bridge forwards WebSocket universes as Art-Net over UDP', async (t) => {
    if (typeof WebSocket === 'undefined') { t.skip('no WebSocket in this Node'); return; }
    const rx = dgram.createSocket('udp4');
    await new Promise(r => rx.bind(0, '127.0.0.1', r));
    const udpPort = rx.address().port;
    const bridge = await startBridge({ host: '127.0.0.1', port: udpPort, ws: 0, bind: '127.0.0.1', quiet: true });
    const got = new Promise(resolve => rx.once('message', m => resolve(new Uint8Array(m))));
    const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}`);
    ws.binaryType = 'arraybuffer';
    const hello = await new Promise((resolve, reject) => {
        ws.onmessage = ev => resolve(JSON.parse(ev.data));
        ws.onerror = reject;
    });
    assert.equal(hello.type, 'hello');
    const data = new Uint8Array(512); data[0] = 42; data[300] = 200;
    ws.send(encodeUniverseMessage(5, data));
    const pkt = parseArtDmx(await got);
    assert.equal(pkt.universe, 5);
    assert.equal(pkt.sequence, 1);
    assert.equal(pkt.data[0], 42);
    assert.equal(pkt.data[300], 200);
    ws.close();
    rx.close();
    await bridge.close();
    assert.deepEqual(parseArgs(['--host', '10.0.0.5', '--ws', '9000']).host, '10.0.0.5');
});

// ── Performance tiers ─────────────────────────────────────────
test('performance tiers scale resolution and effects', () => {
    assert.ok(Object.keys(PERFORMANCE_TIERS).includes('auto'));
    const ultra = tierSettings('ultra', 3);
    const low = tierSettings('low', 3);
    assert.equal(ultra.pixelRatio, 2);
    assert.equal(low.pixelRatio, 0.75);
    assert.equal(low.bloom, false);
    assert.equal(low.lod, 2);
    assert.equal(tierSettings('medium', 1).lod, 1);
    assert.equal(tierSettings('auto', 2, 0).fixed, false);
    assert.equal(tierSettings('auto', 2, 2).pixelRatio, 1);
    assert.equal(tierSettings('auto', 2, 0).pixelRatio, 2);
    assert.equal(tierSettings('junk', 1, 1).lod, 1);
});
