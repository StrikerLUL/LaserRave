// The camera flight that comes with a show file: src/AutoCamera.js,
// view keys in src/CameraPath.js, "cameraPath" in src/ShowFile.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAutoCameraPath, planShots, cameraForShowFile } from '../src/AutoCamera.js';
import { CAMERA_VIEWS, clampToBounds, getCameraBounds, parseView, viewPose } from '../src/CameraDirector.js';
import { cameraPulse, makeCameraKey, resolveCameraPath, sampleCameraPath, sanitizeCameraPath, shotStarts } from '../src/CameraPath.js';
import { buildShowFile, parseShowFile, validateShowFile } from '../src/ShowFile.js';
import { applyShow, buildProject, extractShow, parseProject } from '../src/ShowStore.js';
import { STAGE_PRESETS } from '../src/StagePresets.js';

const BEAT = 0.5; // 120 BPM, a bar = 2 s
const beats = Array.from({ length: 280 }, (_, i) => ({ time: i * BEAT, beatInBar: i % 4, bar: i >> 2, isDownbeat: i % 4 === 0 }));
const downbeats = beats.filter(b => b.isDownbeat).map(b => b.time);
const parts = [
    { start: 0, end: 16, type: 'intro', label: 'Intro' },
    { start: 16, end: 32, type: 'strophe', label: 'Strophe' },
    { start: 32, end: 48, type: 'buildup', label: 'Build-up 1' },
    { start: 48, end: 80, type: 'drop', label: 'Drop 1' },
    { start: 80, end: 96, type: 'break', label: 'Break' },
    { start: 96, end: 98, type: 'buildup', label: 'Build-up 2' }, // one bar
    { start: 98, end: 122, type: 'drop', label: 'Drop 2' },
    { start: 122, end: 140, type: 'outro', label: 'Outro' },
];
const cues = [
    { time: 0, action: 'pattern', value: 'wave' },
    { time: 47.5, action: 'blackout', beats: 1 },
    { time: 48, action: 'pattern', value: 'kick-snap' },
    { time: 60, action: 'pattern', value: 'xcross' }, // new look after 6 bars
    { time: 98, action: 'pattern', value: 'salvo' },
];
const near = (list, t) => list.some(x => Math.abs(x - t) < 1e-3);
const file = () => buildShowFile({ song: { name: 'x.mp3', duration: 140, bpm: 120 }, cues, grid: { bpm: 120, beats, drops: [48, 98] }, sections: parts, generator: { style: 'normal' } });

test('cuts sit on downbeats: every drop, and where the laser look changes', () => {
    for (const style of ['ruhig', 'normal', 'wild']) {
        const cuts = shotStarts(makeAutoCameraPath(parts, { downbeats, cues, style }));
        for (const t of cuts) assert.ok(near(downbeats, t), `${style}: ${t}`);
        for (const t of [48, 60, 98]) assert.ok(near(cuts, t), `${style}: cut at ${t}`);
    }
    const n = style => planShots(parts, { downbeats, cues, style }).length;
    assert.ok(n('ruhig') < n('normal') && n('normal') < n('wild'));
});

test('no hectic cutting: minimum shot length, one-bar parts keep the running shot', () => {
    const shots = planShots(parts, { downbeats, cues, style: 'normal' });
    for (const s of shots) assert.ok(s.end - s.start >= 4 - 1e-6, `${s.label} ${s.start}: ${s.end - s.start} s`);
    assert.ok(!shots.some(s => s.label === 'Build-up 2'));
    shots.forEach((s, i) => { if (i) assert.notEqual(s.move, shots[i - 1].move); });
});

test('push-in arrives on the blackout, the drop opens wide', () => {
    const path = makeAutoCameraPath(parts, { downbeats, cues });
    const before = sampleCameraPath(path, 47.6), arrived = sampleCameraPath(path, 47.99), drop = sampleCameraPath(path, 48);
    assert.deepEqual(before, arrived);
    assert.ok(drop.fov - arrived.fov > 25);
    assert.ok(drop.pos[2] > arrived.pos[2] + 15, 'from the front back to the whole stage');
    // faster and faster
    const z = t => sampleCameraPath(path, t).pos[2];
    assert.ok(z(33) - z(35) < z(44) - z(46));
});

test('fireworks in the show: the camera shows the sky', () => {
    const at = c => planShots(parts, { downbeats, cues: c }).find(s => s.start === 48).move;
    assert.notEqual(at(cues), 'himmel');
    assert.equal(at([...cues, { time: 48, action: 'fireworks', value: 'gross' }]), 'himmel');
});

test('one path fits every stage and never leaves its camera zone', () => {
    const path = makeAutoCameraPath(parts, { downbeats, cues, style: 'wild' });
    for (const key of ['openair', 'berghain', 'basement', 'arena', ...Object.keys(STAGE_PRESETS)]) {
        const bounds = getCameraBounds(key, { cameraZone: STAGE_PRESETS[key] && STAGE_PRESETS[key].cameraZone });
        const here = resolveCameraPath(path, bounds);
        for (let t = 0; t < 140; t += 0.1) {
            const [x, y, z] = sampleCameraPath(here, t, { bounds }).pos;
            const c = clampToBounds({ x, y, z }, bounds);
            assert.ok(Math.hypot(c.x - x, c.y - y, c.z - z) < 1e-6, `${key} at ${t}`);
            assert.ok(y > Math.min(bounds.maxY, 2.3) - 0.1, `${key} at ${t}: above the crowd, not in it (${y})`);
        }
    }
});

test('a cut does not bend the shot before or after it', () => {
    const k = (t, x, ease) => makeCameraKey(t, [x, 2, 20], [0, 0, 0], 50, ease);
    const path = [k(0, 0, 'linear'), k(10, 10, 'hold'), k(10.1, -40, 'linear'), k(20, -30, 'hold')];
    for (let t = 0; t <= 10; t += 0.5) { const x = sampleCameraPath(path, t).pos[0]; assert.ok(x >= -1e-9 && x <= 10 + 1e-9, `${t}: ${x}`); }
    assert.deepEqual(shotStarts(path), [0, 10.1]);
});

test('zoom pulse: strongest on the beat, only where the key asks for it', () => {
    const path = [makeCameraKey(0, [0, 2, 20], [0, 0, 0]), makeCameraKey(10, [0, 2, 20], [0, 0, 0], 55, 'smooth', { pulse: 1.2 })];
    assert.equal(cameraPulse(path, beats, 5), 0);
    assert.ok(Math.abs(cameraPulse(path, beats, 12) - 1.2) < 1e-6);
    assert.ok(cameraPulse(path, beats, 12.25) < 0.1);
    assert.equal(cameraPulse(path, null, 12), 0);
});

test('views: names, sides, junk', () => {
    for (const n of Object.keys(CAMERA_VIEWS)) assert.ok(parseView(n), n);
    assert.equal(parseView('seite-links').u, -parseView('seite-rechts').u);
    for (const bad of ['quatsch', 'constructor', '', null, {}, { u: 1 }]) assert.equal(parseView(bad), null);
    // a key written by hand with only a view name
    const [k] = sanitizeCameraPath([{ time: 3, view: 'pult', fov: 40 }]);
    const p = viewPose(parseView('pult'), getCameraBounds('openair'));
    assert.deepEqual(k.pos, [p.pos.x, p.pos.y, p.pos.z]);
    // a point set by hand stays where it is on every stage
    const own = makeCameraKey(1, [1, 2, 3], [0, 0, 0]);
    assert.deepEqual(resolveCameraPath([own], getCameraBounds('basement'))[0].pos, [1, 2, 3]);
});

test('show file: camera survives saving, loading, the song store and project export', () => {
    const f = file();
    f.cameraPath = buildShowFile({ cameraPath: cameraForShowFile(f) }).cameraPath;
    const { errors, warnings, stats } = validateShowFile(f, { duration: 140 });
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings.filter(w => /Kamera/.test(w)), []);
    assert.ok(stats.cameraShots > 8);
    const { show } = parseShowFile(JSON.stringify(f));
    const map = applyShow({ beats: [], sections: [] }, show);
    assert.equal(shotStarts(map.cameraPath).length, stats.cameraShots);
    const stored = extractShow(map, 'x');
    const back = parseProject(JSON.parse(JSON.stringify(buildProject({ shows: { a: stored } })))).shows.a;
    assert.deepEqual(back.cameraPath.map(k => [k.time, k.view, k.pulse, k.note]), map.cameraPath.map(k => [k.time, k.view, k.pulse, k.note]));
    assert.equal(back.parts.length, parts.length);
});

test('show file check: broken camera points are hints, not errors', () => {
    const f = file();
    f.cameraPath = [{ time: 0, view: 'quatsch' }, { time: 5 }, { time: 10.3, view: 'totale', ease: 'hold' }, { time: 11.3, view: 'seite', ease: 'zack' }];
    const { errors, warnings } = validateShowFile(f);
    assert.deepEqual(errors, []);
    for (const re of [/unbekannte Ansicht "quatsch"/, /braucht "view"/, /"ease" muss/, /neben dem Beat/]) assert.ok(warnings.some(w => re.test(w)), String(re));
    assert.throws(() => cameraForShowFile({ cues: [] }), /Song-Teile/);
});
