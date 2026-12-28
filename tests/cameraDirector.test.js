import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CAMERA_RULES, getCameraBounds, clampToBounds, isInBounds, distanceToBeam, avoidBeams,
    minBeamDistance, safeCameraPosition, createShotClock, canCut, shotOverdue, markCut,
    pickNextShot, buildTvShots, TV_SHOT_COUNT, cinematicTarget, povCandidates, canPovHop,
} from '../src/CameraDirector.js';

const PRESETS = ['openair', 'berghain', 'basement', 'arena', 'ledwall', 'ledtunnel', 'ledcube', 'ledpillars', 'ledpyramid', 'castle', 'arches', 'claw', 'ufo', 'warehouse', 'cathedral', 'beach', 'rooftop', 'festival', 'concerthall', 'nightclub', 'forest', 'custom'];

test('cuts: no cut before the minimum shot length', () => {
    const c = createShotClock(0);
    assert.equal(canCut(c, 1, 'beat'), false);
    assert.equal(canCut(c, CAMERA_RULES.minShotSec - 0.01, 'beat'), false);
    assert.equal(canCut(c, CAMERA_RULES.minShotSec, 'beat'), true);
    assert.equal(canCut(c, 2, 'section'), false);
    assert.equal(canCut(c, CAMERA_RULES.sectionMinShotSec, 'section'), true);
    assert.equal(canCut(c, CAMERA_RULES.dropMinShotSec, 'drop'), true);
    assert.equal(canCut(c, 0.1, 'force'), true);
    markCut(c, 10);
    assert.equal(canCut(c, 11, 'drop'), false);
    assert.equal(shotOverdue(c, 10 + CAMERA_RULES.maxShotSec), true);
});

test('cuts: a simulated 3-minute song at 128 BPM cuts at most every minShotSec', () => {
    const c = createShotClock(0);
    const cutTimes = [];
    const beat = 60 / 128;
    for (let tm = 0; tm < 180; tm += beat) {
        // worst case: every beat asks for a cut, every 8 bars is a new section
        const reason = (Math.round(tm / beat) % 32 === 0) ? 'section' : 'beat';
        if (canCut(c, tm, reason)) { markCut(c, tm); cutTimes.push(tm); }
    }
    for (let i = 1; i < cutTimes.length; i++) {
        assert.ok(cutTimes[i] - cutTimes[i - 1] >= CAMERA_RULES.sectionMinShotSec - 1e-9);
    }
    assert.ok(cutTimes.length <= 180 / CAMERA_RULES.sectionMinShotSec + 1);
});

test('pickNextShot never repeats the current shot or the recent ones', () => {
    let cur = 0; const recent = [];
    let r = 0.13;
    const rand = () => { r = (r * 9301 + 0.49297) % 1; return r; };
    for (let i = 0; i < 200; i++) {
        const next = pickNextShot(9, cur, recent, rand);
        assert.notEqual(next, cur);
        assert.ok(!recent.slice(-4).includes(next) || recent.length > 7);
        recent.push(cur); if (recent.length > 4) recent.shift();
        cur = next;
    }
    assert.equal(pickNextShot(1, 0), 0);
});

test('every TV shot and cinematic move stays in front of the stage, in the zone', () => {
    for (const p of PRESETS) {
        const b = getCameraBounds(p, { cameraZone: p === 'ledcube' ? { minZ: 1 } : undefined });
        const shots = buildTvShots(b);
        assert.equal(shots.length, TV_SHOT_COUNT);
        for (const s of shots) {
            assert.ok(isInBounds(s.pos, b), `${p}: shot out of zone ${JSON.stringify(s.pos)}`);
            if (!b.ring) assert.ok(s.pos.z > b.focus.z, `${p}: shot behind the stage`);
        }
        for (let mode = 0; mode < 4; mode++) {
            for (let tm = 0; tm < 300; tm += 7.3) {
                const tg = cinematicTarget(mode, tm, { energy: 1, buildUp: 1 }, b);
                const safe = clampToBounds(tg.pos, b);
                assert.ok(isInBounds(safe, b));
                if (!b.ring) assert.ok(safe.z >= b.minZ);
            }
        }
    }
});

test('indoor zones keep the camera inside the room', () => {
    const base = getCameraBounds('basement');
    const p = clampToBounds({ x: 40, y: 20, z: 40 }, base);
    assert.ok(Math.abs(p.x) <= 4 && p.y < 3 && p.z <= 4);
    const bg = getCameraBounds('berghain');
    assert.ok(clampToBounds({ x: 0, y: 30, z: 0 }, bg).y < 5);
    const arena = getCameraBounds('arena');
    const a = clampToBounds({ x: 1, y: 5, z: 0 }, arena);
    assert.ok(Math.hypot(a.x, a.z) >= arena.ring.minR - 1e-9);
});

test('beam avoidance pushes the camera out of a laser beam', () => {
    const beams = [0, 10, -15, 0, 0, 1]; // beam from the stage straight at the crowd, 10 m high
    const p = { x: 0.5, y: 10, z: 10 };
    assert.ok(distanceToBeam(p, { x: 0, y: 10, z: -15 }, { x: 0, y: 0, z: 1 }).dist < 1);
    const out = avoidBeams(p, beams, 2.5);
    assert.ok(minBeamDistance(out, beams) >= 2.5 - 1e-6);
    // far away from all beams: unchanged
    assert.deepEqual(avoidBeams({ x: 30, y: 2, z: 20 }, beams), { x: 30, y: 2, z: 20 });
    // exactly on a beam: drops below it
    const on = avoidBeams({ x: 0, y: 10, z: 0 }, beams, 2.5);
    assert.ok(on.y < 10);
    // final position is still in the zone
    const b = getCameraBounds('openair');
    assert.ok(isInBounds(safeCameraPosition({ x: 0, y: 10, z: -30 }, b, beams), b));
});

test('crowd POV: hops at most every 4 bars, picks people facing the stage', () => {
    assert.equal(canPovHop(4, 3), false);
    assert.equal(canPovHop(16, 3), false);
    assert.equal(canPovHop(16, CAMERA_RULES.povMinHopSec), true);
    assert.equal(canPovHop(2, CAMERA_RULES.dropMinShotSec, true), true);
    const b = getCameraBounds('openair');
    const members = [{ x: 0, z: 20 }, { x: -48, z: 20 }, { x: 47, z: 30 }, { x: 10, z: 25 }];
    assert.deepEqual(povCandidates(members, b), [0, 3]);
});
