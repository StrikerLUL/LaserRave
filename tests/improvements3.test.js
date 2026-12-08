// Third improvement list: safety zones, panic, ILDA, sACN, fixture library,
// undo/redo, autosave, DnB tempo, crowd instancing, beam occlusion, VR, cleanup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import dgram from 'node:dgram';
import * as THREE from 'three';

import { checkBeam, applySafety, normalizeSafety, loadSafety, saveSafety, SAFETY_DEFAULTS } from '../src/LaserSafety.js';
import { buildSacnPacket, parseSacnPacket, sacnMulticastAddress, toSacnUniverse, makeCid } from '../src/Sacn.js';
import { beamsToIldaPoints, encodeIlda, decodeIlda } from '../src/Ilda.js';
import { FIXTURE_PROFILES, writeFixtures, validateProfile, registerCustomProfiles, isValidChannel } from '../src/ArtNet.js';
import { UndoStack, undoKey } from '../src/UndoStack.js';
import { buildSnapshot, parseSnapshot, sameSession, hasContent, describeSnapshot, pickSongsToStore, AUTOSAVE_MAX_AGE_MS } from '../src/Autosave.js';
import { shouldAutoDoubleTempo, applyAutoDoubleTempo, makeGridBeats } from '../src/MusicAnalysis.js';
import { createCrowdLayout, makeCrowdMember, CrowdInstances } from '../src/Crowd.js';
import { rayBoxDistance, beamLength, collectOccluderBoxes, fillOccluderUniforms, makeOccluderUniforms, MAX_OCCLUDERS } from '../src/BeamOcclusion.js';
import { vrStandPoint, xrOffsetTransform } from '../src/VRView.js';
import { SHORTCUT_ACTIONS, defaultBindings, actionForKey } from '../src/Shortcuts.js';
import { evaluateChecks } from '../src/SetupChecks.js';
import { HOOKS } from '../src/FeatureRegistry.js';
import { startBridge, parseArgs } from '../bridge/artnet-bridge.mjs';
import { encodeUniverseMessage } from '../src/ArtNet.js';

const deg = d => d * Math.PI / 180;
function fakeStorage() {
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

// ── 1 Publikums-Schutz ──
test('safety: beams that drop below the safe height over the audience are blanked', () => {
    const cfg = normalizeSafety({ safeHeight: 3, audienceNear: 2, audienceFar: 40 });
    assert.equal(checkBeam({ pan: 0, tilt: 0, height: 5 }, cfg).safe, true);          // level, above heads
    assert.equal(checkBeam({ pan: 0, tilt: deg(-20), height: 5 }, cfg).safe, true);   // up into the air
    assert.deepEqual(checkBeam({ pan: 0, tilt: deg(10), height: 5 }, cfg), { safe: false, reason: 'height' });
    assert.equal(checkBeam({ pan: 0, tilt: 0, height: 1 }, cfg).safe, false);         // floor laser straight into the crowd
    assert.equal(checkBeam({ pan: 0, tilt: deg(-60), height: 0.5 }, cfg).safe, true); // floor laser steeply up
    assert.equal(checkBeam({ pan: 0, tilt: deg(10), height: 5 }, { ...cfg, enabled: false }).safe, true);
});

test('safety: angle limit and no-go zones; applySafety counts blanked lasers', () => {
    const cfg = normalizeSafety({ safeHeight: 0, maxDownDeg: 5, zones: [{ panMin: -10, panMax: 10, tiltMin: -90, tiltMax: 90 }, { panMin: 5, panMax: 1, tiltMin: 0, tiltMax: 1 }] });
    assert.equal(cfg.zones.length, 1, 'broken zone dropped');
    assert.equal(checkBeam({ pan: deg(30), tilt: deg(6) }, cfg).reason, 'angle');
    assert.equal(checkBeam({ pan: deg(3), tilt: deg(-30) }, cfg).reason, 'zone');
    assert.equal(checkBeam({ pan: deg(30), tilt: deg(-30) }, cfg).safe, true);
    const lasers = [{ intensity: 1, pan: deg(0), tilt: 0 }, { intensity: 1, pan: deg(40), tilt: 0 }, { intensity: 0, pan: 0, tilt: 0 }];
    assert.equal(applySafety(lasers, cfg), 1);
    assert.deepEqual(lasers.map(l => l.intensity), [0, 1, 0]);
});

test('safety settings survive a reload and junk is cleaned', () => {
    const st = fakeStorage();
    assert.equal(loadSafety(st).enabled, true, 'on by default');
    saveSafety(st, { enabled: false, safeHeight: 'abc', audienceFar: -5 });
    const c = loadSafety(st);
    assert.equal(c.enabled, false);
    assert.equal(c.safeHeight, SAFETY_DEFAULTS.safeHeight);
    assert.ok(c.audienceFar >= c.audienceNear);
    st.setItem('laserrave.safety.v1', '{broken');
    assert.equal(loadSafety(st).enabled, true);
});

// ── 2 Not-Aus ──
test('panic key X is a default shortcut; the hooks exist', () => {
    assert.ok(SHORTCUT_ACTIONS.panic);
    assert.equal(actionForKey(defaultBindings(), 'x'), 'panic');
    assert.ok(HOOKS.dmxFixtures && HOOKS.forceBlackout);
    const src = fs.readFileSync('src/main.js', 'utf8');
    assert.match(src, /case 'panic'/);
    assert.match(src, /features\.first\('forceBlackout'\)/);
    assert.match(fs.readFileSync('remote.html', 'utf8'), /data-action="panic"/);
});

// ── 3 ILDA ──
test('ILDA: beams become lit points with blanked moves; file round-trips', () => {
    const pts = beamsToIldaPoints([
        { pan: 0, tilt: 0, r: 1, g: 0, b: 0, intensity: 1 },
        { pan: deg(30), tilt: deg(-30), r: 0, g: 1, b: 0, intensity: 0.5 },
        { pan: deg(10), tilt: 0, r: 1, g: 1, b: 1, intensity: 0 }, // dark: skipped
    ], { scanDeg: 60, dwell: 3, blankSteps: 2 });
    assert.equal(pts.filter(p => !p.blank).length, 6);
    const lit2 = pts.filter(p => !p.blank)[3];
    assert.equal(lit2.x, 32767); assert.equal(lit2.y, 32767);
    assert.equal(lit2.g, 128);
    const buf = encodeIlda([pts, beamsToIldaPoints([])]);
    assert.equal(String.fromCharCode(...buf.subarray(0, 4)), 'ILDA');
    assert.equal(buf[7], 5);
    const back = decodeIlda(buf);
    assert.equal(back.length, 2);
    assert.equal(back[0].length, pts.length);
    assert.equal(back[0][back[0].length - 1].last, true);
    assert.equal(back[1][0].blank, true, 'dark frame');
    assert.deepEqual({ x: back[0][3].x, r: back[0][3].r }, { x: pts[3].x, r: pts[3].r });
});

// ── 4 sACN ──
test('sACN packet layout and multicast address', () => {
    const data = new Uint8Array(512); data[0] = 11; data[511] = 99;
    const p = buildSacnPacket(7, 3, data, { cid: makeCid('x'), sourceName: 'LaserRave' });
    assert.equal(p.length, 638);
    const r = parseSacnPacket(p);
    assert.equal(r.universe, 7); assert.equal(r.sequence, 3); assert.equal(r.priority, 100);
    assert.equal(r.sourceName, 'LaserRave');
    assert.equal(r.data.length, 512); assert.equal(r.data[0], 11); assert.equal(r.data[511], 99);
    assert.equal(sacnMulticastAddress(1), '239.255.0.1');
    assert.equal(sacnMulticastAddress(300), '239.255.1.44');
    assert.equal(toSacnUniverse(0), 1);
    assert.equal(parseSacnPacket(new Uint8Array(10)), null);
    assert.equal(parseArgs(['--sacn']).sacn, true);
});

test('bridge --sacn forwards universes as sACN (unicast to --host)', async (t) => {
    if (typeof WebSocket === 'undefined') { t.skip('no WebSocket in this Node'); return; }
    const rx = dgram.createSocket('udp4');
    await new Promise(r => rx.bind(0, '127.0.0.1', r));
    const bridge = await startBridge({ sacn: true, host: '127.0.0.1', port: rx.address().port, ws: 0, bind: '127.0.0.1', quiet: true });
    const got = new Promise(resolve => rx.once('message', m => resolve(new Uint8Array(m))));
    const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}`);
    ws.binaryType = 'arraybuffer';
    const hello = await new Promise((resolve, reject) => { ws.onmessage = ev => resolve(JSON.parse(ev.data)); ws.onerror = reject; });
    assert.equal(hello.protocol, 'sACN');
    const data = new Uint8Array(512); data[2] = 77;
    ws.send(encodeUniverseMessage(0, data));
    const pkt = parseSacnPacket(await got);
    assert.equal(pkt.universe, 1, 'Art-Net universe 0 = sACN universe 1');
    assert.equal(pkt.data[2], 77);
    ws.close(); rx.close();
    await bridge.close();
});

// ── 5 Geräte-Bibliothek ──
test('fixture library: built-in kinds, new channel types, custom profiles', () => {
    assert.ok(Object.keys(FIXTURE_PROFILES).length >= 12);
    for (const [k, p] of Object.entries(FIXTURE_PROFILES)) {
        assert.ok(['laser', 'head', 'any'].includes(p.kind), k);
        assert.ok(p.channels.every(isValidChannel), k);
    }
    const u = new Uint8Array(512);
    writeFixtures(u, [{ intensity: 1, r: 1, g: 0.5, b: 0.25, pan: 0, tilt: 0 }], { startAddress: 1, profile: 'mh11spot' });
    assert.equal(u[6], 255, 'shutter open'); assert.equal(u[10], 64, 'white = min(rgb)'); assert.equal(u[4], 0, 'speed');
    const v = new Uint8Array(512);
    writeFixtures(v, [{ intensity: 0.5, r: 1, g: 1, b: 1 }], { startAddress: 10, profile: 'laser8m' });
    assert.equal(v[9], 255, 'const:255 mode channel');
    assert.throws(() => validateProfile({ id: 'laser7', channels: 'dimmer' }), /eingebaut/);
    assert.throws(() => validateProfile({ id: 'x', channels: 'dimmer, warp' }), /warp/);
    const ok = registerCustomProfiles([{ id: 'my-laser', label: 'Mein Laser', kind: 'laser', channels: 'const:200, red, green, blue, pan, tilt' }, { id: '' }]);
    assert.equal(ok.length, 1);
    assert.equal(FIXTURE_PROFILES['my-laser'].channels.length, 6);
    registerCustomProfiles([]);
    assert.equal(FIXTURE_PROFILES['my-laser'], undefined);
});

// ── 6 Undo/Redo ──
test('undo stack: commit, undo, redo, no-op commits, redo branch cut', () => {
    const h = new UndoStack({ limit: 3 });
    h.reset([1]);
    assert.equal(h.canUndo, false);
    h.commit([1, 2]); h.commit([1, 2]); h.commit([1, 2, 3]);
    assert.deepEqual(h.undo(), [1, 2]);
    assert.deepEqual(h.undo(), [1]);
    assert.equal(h.undo(), undefined);
    assert.deepEqual(h.redo(), [1, 2]);
    h.commit(['x']);
    assert.equal(h.canRedo, false);
    h.commit(['y']); h.commit(['z']);
    assert.equal(h.states.length, 3, 'limit');
    assert.equal(undoKey({ ctrlKey: true, key: 'z' }), 'undo');
    assert.equal(undoKey({ metaKey: true, shiftKey: true, key: 'Z' }), 'redo');
    assert.equal(undoKey({ ctrlKey: true, key: 'y' }), 'redo');
    assert.equal(undoKey({ key: 'z' }), null);
});

// ── 7 Autosave ──
test('autosave snapshot: scene, content check, age, summary, song budget', () => {
    const now = 1_000_000_000;
    const s = buildSnapshot({ cfg: { stagePreset: 'arena', laserCount: 40, junk: 1 }, lasers: [{ id: 1 }], songs: ['a.mp3', 'b.mp3'], current: 1, position: 61, now });
    assert.deepEqual(Object.keys(s.scene).sort(), ['laserCount', 'stagePreset']);
    const back = parseSnapshot(JSON.stringify(s), now + 1000);
    assert.equal(back.current, 1);
    assert.equal(hasContent(back), true);
    assert.equal(hasContent(buildSnapshot({ now })), false);
    assert.equal(parseSnapshot(JSON.stringify(s), now + AUTOSAVE_MAX_AGE_MS + 1), null);
    assert.equal(parseSnapshot('{bad'), null);
    assert.equal(sameSession(s, { ...s, savedAt: now + 99, position: 62 }), true);
    assert.equal(sameSession(s, { ...s, songs: ['a.mp3'] }), false);
    assert.match(describeSnapshot(back, now + 5 * 60000), /vor 5 Min\..*2 Songs.*1 Laser/);
    const items = [{ name: 'a', file: { size: 200 } }, { name: 'b', file: { size: 900 } }, { name: 'c', file: { size: 100 } }];
    assert.deepEqual(pickSongsToStore(items, 400).map(i => i.name), ['a', 'c']);
});

// ── 9 Drum & Bass ──
function dnbMap(bpm, { offbeat = 0.3, snareOff = 1, snareOn = 0.1 } = {}) {
    const hopSec = 0.01, dur = 30, N = Math.round(dur / hopSec);
    const beats = makeGridBeats(bpm, 0.2, dur, hopSec, 0);
    const onsetMap = new Float32Array(N), snareMap = new Float32Array(N);
    for (let i = 0; i + 1 < beats.length; i++) {
        const a = beats[i].time, b = beats[i + 1].time, m = (a + b) / 2;
        onsetMap[Math.round(a / hopSec)] = 1; onsetMap[Math.round(m / hopSec)] = offbeat;
        snareMap[Math.round(a / hopSec)] = snareOn; snareMap[Math.round(m / hopSec)] = snareOff;
    }
    return { bpm, beats, onsetMap, snareMap, hopSec };
}
test('DnB found at half tempo is doubled automatically (and only then)', () => {
    const half = dnbMap(87, { offbeat: 0.7 });
    const d = shouldAutoDoubleTempo(half);
    assert.equal(d.double, true); assert.equal(d.reason, 'snare');
    const m = dnbMap(87, { offbeat: 0.9, snareOff: 0, snareOn: 0 });
    assert.equal(shouldAutoDoubleTempo(m).reason, 'offbeats');
    applyAutoDoubleTempo(m);
    assert.ok(m.bpm > 170 && m.bpm < 178, `bpm ${m.bpm}`);
    assert.equal(m.tempoAuto.from, 87);
    assert.equal(shouldAutoDoubleTempo(m).double, false, 'not twice');
    assert.equal(shouldAutoDoubleTempo(dnbMap(87, { offbeat: 0.2, snareOff: 0.1, snareOn: 1 })).double, false, 'real half-time');
    assert.equal(shouldAutoDoubleTempo(dnbMap(120, { offbeat: 0.95 })).double, false, 'house tempo');
    assert.equal(shouldAutoDoubleTempo({ ...dnbMap(87, { offbeat: 0.95 }), gridEdited: true }).double, false, 'user edit wins');
});

// ── 10 + 15 Publikum ──
test('crowd: layouts per venue, stand-ins, two instanced lit meshes', () => {
    let seed = 1; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    assert.equal(createCrowdLayout('arena', rand).length, 200);
    assert.equal(createCrowdLayout('openair', rand).length, 180);
    assert.equal(createCrowdLayout('berghain', rand).length, 60);
    const members = createCrowdLayout('openair', rand).map(s => makeCrowdMember(s, 0x1a1824, rand));
    members[0].mesh.material = members[0].matUp;
    members[1].mesh.visible = false;
    members[2].matDown.color.setRGB(1, 0, 0);
    const scene = new THREE.Scene();
    const ci = new CrowdInstances(scene, 16);
    const n = ci.sync(members);
    assert.deepEqual(n, { down: 178, up: 1 });
    assert.ok(ci.capacity >= 180);
    assert.equal(scene.children.filter(c => c.isInstancedMesh).length, 2, 'two draw calls');
    assert.ok(ci.down.material.isMeshLambertMaterial && ci.down.receiveShadow && ci.down.castShadow);
    assert.equal(ci.down.instanceColor.getX(0), 1, 'beam colour reaches the instance');
    assert.ok(!fs.readFileSync('src/main.js', 'utf8').includes('crowdMatDown.clone()'));
});

// ── 14 Strahlen verdecken ──
test('beam occlusion: boxes, floor, origin inside, uniforms', () => {
    const o = new THREE.Vector3(0, 5, 0);
    const fwd = new THREE.Vector3(0, 0, 1);
    const box = { min: new THREE.Vector3(-1, 4, 10), max: new THREE.Vector3(1, 6, 11) };
    assert.equal(rayBoxDistance(o, fwd, box.min, box.max), 10);
    assert.equal(rayBoxDistance(o, new THREE.Vector3(1, 0, 0), box.min, box.max), Infinity);
    assert.equal(rayBoxDistance(new THREE.Vector3(0, 5, 10.5), fwd, box.min, box.max), Infinity, 'laser inside a truss');
    assert.equal(beamLength(o, fwd, [box]), 10);
    const down = new THREE.Vector3(0, -1, 1).normalize();
    assert.ok(Math.abs(beamLength(o, down, []) - 5 * Math.SQRT2) < 1e-9, 'ends on the floor');
    assert.equal(beamLength(o, new THREE.Vector3(0, 1, 0), []), 65);
    const g = new THREE.Group();
    const truss = new THREE.Mesh(new THREE.BoxGeometry(4, 0.4, 0.4)); truss.position.set(0, 8, -5); g.add(truss);
    const shell = new THREE.Mesh(new THREE.BoxGeometry(300, 30, 300)); g.add(shell);
    const tiny = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1)); g.add(tiny);
    const boxes = collectOccluderBoxes(g);
    assert.equal(boxes.length, 1);
    assert.ok(Math.abs(boxes[0].min.y - 7.8) < 1e-6);
    const u = makeOccluderUniforms();
    assert.equal(u.uOccMin.value.length, MAX_OCCLUDERS);
    assert.equal(fillOccluderUniforms(boxes, u.uOccMin.value, u.uOccMax.value), 1);
    const sh = fs.readFileSync('src/shaders/laserShaders.js', 'utf8');
    assert.match(sh, /uniform vec3 uOccMin\[24\]/);
    assert.match(sh, /smoothstep\(0\.6, 1\.0, k\)/, 'soft beam ends');
});

// ── 16 VR ──
test('VR: stand point in the audience and the matching offset', () => {
    const p = vrStandPoint('arena');
    assert.ok(p.z > 0);
    assert.deepEqual(vrStandPoint('nope'), vrStandPoint('openair'));
    const t = xrOffsetTransform({ x: 2, z: 20, yaw: Math.PI });
    assert.equal(t.position.x, -2); assert.equal(t.position.z, -20);
    assert.ok(Math.abs(Math.hypot(t.orientation.y, t.orientation.w) - 1) < 1e-9);
    assert.match(fs.readFileSync('src/main.js', 'utf8'), /renderer\.xr\.isPresenting/);
});

// ── 11 + 13 + Checkliste ──
test('AI runtime is loaded on demand and the unused 22 MB WASM is dropped from the build', async () => {
    const w = fs.readFileSync('src/ai-worker.js', 'utf8');
    assert.ok(!/^import .*@huggingface\/transformers/m.test(w), 'no static import');
    assert.match(w, /await import\('@huggingface\/transformers'\)/);
    const { dropUnusedOrtWasm } = await import('../vite.config.js');
    const bundle = { 'assets/ort-wasm-simd-threaded.asyncify-abc.wasm': {}, 'assets/main.js': {} };
    dropUnusedOrtWasm().generateBundle({}, bundle);
    assert.deepEqual(Object.keys(bundle), ['assets/main.js']);
});

test('old unused files are gone', () => {
    for (const f of ['src/PostProcessing.js', 'src/UIManager.js', 'src/CameraManager.js', 'src/LaserFont.js', 'code_review_test.js']) {
        assert.equal(fs.existsSync(f), false, f);
    }
});

test('setup checklist warns when DMX runs without audience safety', () => {
    const off = evaluateChecks({ dmxEnabled: true, safetyEnabled: false, bridge: { state: 'ok' } }).find(c => c.id === 'safety');
    assert.equal(off.status, 'todo');
    const on = evaluateChecks({ dmxEnabled: true, safetyEnabled: true, bridge: { state: 'ok' } }).find(c => c.id === 'safety');
    assert.equal(on.status, 'ok');
    assert.equal(evaluateChecks({ dmxEnabled: false }).find(c => c.id === 'safety'), undefined);
});
