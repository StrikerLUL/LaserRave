import test from 'node:test';
import assert from 'node:assert/strict';
import { CAMERA_PRESETS, presetPose } from '../src/CameraPresets.js';
import { getCameraBounds, isInBounds } from '../src/CameraDirector.js';
import { SHORTCUT_ACTIONS, typingIn } from '../src/Shortcuts.js';
import { STAGE_BUILDERS, getStagePlan } from '../src/stages/index.js';
import { getStagePreset } from '../src/StagePresets.js';

const stages = Object.keys(STAGE_BUILDERS);

test('every preset stands inside the camera zone of every stage', () => {
    for (const key of stages) {
        const bounds = getCameraBounds(key, { cameraZone: getStagePreset(key)?.cameraZone });
        for (const name of Object.keys(CAMERA_PRESETS)) {
            if (name === 'dj') continue; // stands behind the desk on purpose
            for (let time = 0; time < 50; time += 3) {
                const p = presetPose(name, bounds, { time });
                assert.ok([...p.pos, ...p.target, p.fov].every(Number.isFinite));
                assert.ok(isInBounds({ x: p.pos[0], y: p.pos[1], z: p.pos[2] }, bounds, 0.01), `${key} ${name} ${p.pos}`);
            }
        }
    }
});

test('DJ view: behind the DJ, looking at the crowd', () => {
    const dj = getStagePlan('openair').dj;
    const p = presetPose('dj', getCameraBounds('openair'), { dj });
    assert.ok(p.pos[2] < dj.standZ && p.target[2] > dj.z);
});

test('drone and crane move, nothing jumps between two frames', () => {
    const b = getCameraBounds('openair');
    for (const name of Object.keys(CAMERA_PRESETS)) {
        let last = null, way = 0;
        for (let i = 0; i < 60 * 30; i++) {
            const { pos } = presetPose(name, b, { time: i / 60, beat: i / 30, playing: true });
            if (last) { const d = Math.hypot(pos[0] - last[0], pos[1] - last[1], pos[2] - last[2]); assert.ok(d < 0.25, `${name}: ${d}`); way += d; }
            last = pos;
        }
        if (name === 'drohne' || name === 'kran') assert.ok(way > 20, name);
    }
});

test('every preset has its shortcut, no key is used twice', () => {
    const keys = Object.values(SHORTCUT_ACTIONS).map(a => a.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const p of Object.values(CAMERA_PRESETS)) assert.equal(SHORTCUT_ACTIONS['cam' + p.key].key, p.key);
});

test('shortcuts work right after a click on a switch, but not in a text field', () => {
    assert.equal(typingIn({ tagName: 'INPUT', type: 'checkbox' }, '3'), false);
    assert.equal(typingIn({ tagName: 'INPUT', type: 'range' }, 'ArrowLeft'), true);
    assert.equal(typingIn({ tagName: 'INPUT', type: 'checkbox' }, ' '), true);
    assert.equal(typingIn({ tagName: 'INPUT', type: 'text' }, '3'), true);
    assert.equal(typingIn({ tagName: 'BUTTON' }, '3'), false);
});
