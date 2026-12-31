// TV direction: cutaways to crowd and close-ups (src/Broadcast.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { planBroadcast, cutawayAt, cameraPose, pickCamera, TV_CAMERAS, TV_RULES } from '../src/Broadcast.js';
import { makeAutoCameraPath } from '../src/AutoCamera.js';
import { getCameraBounds, isInBounds } from '../src/CameraDirector.js';
import { shotStarts } from '../src/CameraPath.js';
import { createCrowdLayout } from '../src/Crowd.js';
import { crowdArea, planPit } from '../src/Moshpit.js';
import { STAGE_PRESETS } from '../src/StagePresets.js';
import { getStagePlan } from '../src/stages/index.js';

const downbeats = Array.from({ length: 90 }, (_, i) => i * 2); // 120 BPM
const parts = [
    { start: 0, end: 16, type: 'intro' }, { start: 16, end: 48, type: 'strophe' }, { start: 48, end: 64, type: 'buildup' },
    { start: 64, end: 96, type: 'drop' }, { start: 96, end: 112, type: 'break' }, { start: 112, end: 120, type: 'buildup' },
    { start: 120, end: 152, type: 'drop' }, { start: 152, end: 170, type: 'outro' },
];
const cues = [{ time: 80, action: 'fireworks' }];
const path = makeAutoCameraPath(parts, { downbeats, cues });
const plan = (o = {}) => planBroadcast(path, { parts, downbeats, cues, ...o });
const overlaps = (c, a, b) => c.start < b - 0.05 && c.end > a + 0.05;

test('camera 1 keeps the moments before and at the drop, the fireworks, start and end', () => {
    const list = plan();
    assert.ok(list.length >= 6, `${list.length} cutaways`);
    for (const c of list) {
        for (const d of [64, 120]) assert.ok(!overlaps(c, d - 8, d + TV_RULES.openSec), `${c.start} at the drop ${d}`);
        assert.ok(!overlaps(c, 78.5, 88), `${c.start} in the fireworks`);
        assert.ok(c.start >= TV_RULES.startSec && c.end <= 170 - TV_RULES.endSec + 0.1);
    }
});

test('cuts sit on downbeats and no picture is shorter than 2.5 s', () => {
    const list = plan();
    const own = shotStarts(path).filter(t => !list.some(c => t > c.start + 0.05 && t < c.end - 0.05));
    const cuts = [...own, ...list.flatMap(c => [c.start, c.end])].sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 0.05);
    for (const t of cuts) assert.ok(downbeats.some(d => Math.abs(d - t) < 0.1), `cut at ${t}`);
    cuts.slice(1).forEach((t, i) => assert.ok(t - cuts[i] >= 2.5, `${cuts[i]} … ${t}`));
});

test('total, crowd and close-up take turns; the first cutaway of a drop shows the people', () => {
    const list = plan();
    const cams = new Set(list.map(c => c.cam));
    assert.ok([...cams].some(c => TV_CAMERAS[c].crowd) && [...cams].some(c => !TV_CAMERAS[c].crowd));
    list.slice(1).forEach((c, i) => assert.notEqual(c.cam, list[i].cam));
    const first = d => list.find(c => c.start > d);
    for (const d of [64, 120]) assert.ok(TV_CAMERAS[first(d).cam].crowd, `drop ${d}: ${first(d).cam}`);
    for (const d of [64, 120]) assert.equal(plan({ pit: true }).find(c => c.start > d).cam, 'pit');
});

test('no crowd: only stage cameras; no beats or parts: no cutaways; same song, same edit', () => {
    assert.ok(plan({ crowd: false }).every(c => !TV_CAMERAS[c.cam].crowd));
    assert.deepEqual(planBroadcast(path, { parts, downbeats: [] }), []);
    assert.deepEqual(planBroadcast(path, { parts: [], downbeats }), []);
    assert.deepEqual(plan(), plan());
    for (const type of ['drop', 'calm', 'build', 'groove', undefined]) for (let n = 0; n < 9; n++) assert.ok(TV_CAMERAS[pickCamera(type, n)]);
});

test('finds the running cutaway', () => {
    const list = plan();
    for (const c of list) {
        assert.equal(cutawayAt(list, c.start), c);
        assert.equal(cutawayAt(list, (c.start + c.end) / 2), c);
        assert.notEqual(cutawayAt(list, c.end), c);
    }
    assert.equal(cutawayAt([], 3), null);
});

test('every camera stays in the free zone of every stage and looks the right way', () => {
    let seed = 1; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const [id, preset] of Object.entries(STAGE_PRESETS)) {
        const bounds = getCameraBounds(id, { cameraZone: preset.cameraZone });
        const area = crowdArea(createCrowdLayout(id, rand), id === 'arena');
        const place = { bounds, area, pit: planPit(area), dj: getStagePlan(id)?.dj };
        for (const cam of Object.keys(TV_CAMERAS)) for (const side of [-1, 1]) for (const f of [0, 0.5, 1]) {
            const p = cameraPose(cam, place, f, side, 3.3);
            if (!p) { assert.ok((cam === 'pit' && !place.pit) || (cam === 'dj' && !place.dj), `${id}/${cam}`); continue; }
            assert.ok([...p.pos, ...p.target, p.fov].every(Number.isFinite), `${id}/${cam}`);
            const [x, y, z] = p.pos;
            assert.ok(isInBounds({ x, y, z }, bounds, 0.15), `${id}/${cam} at ${p.pos.map(v => v.toFixed(1))}`);
            assert.ok(p.fov >= 6 && p.fov <= 60);
            if (!bounds.ring && (cam === 'menge' || cam === 'reihen')) assert.ok(p.target[2] > z, `${id}/${cam} looks at the crowd`);
            if (!bounds.ring && (cam === 'dj' || cam === 'buehne')) assert.ok(p.target[2] < z, `${id}/${cam} looks at the stage`);
        }
    }
});
