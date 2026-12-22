// Nothing on a stage may stick in anything else: scenery, trusses, lights with
// the room they need to move, flames and the DJ. Checked for every stage, every
// laser formation and several numbers of lights.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { STAGE_PRESETS } from '../src/StagePresets.js';
import { customParts } from '../src/StageLayouts.js';
import { getCameraBounds, clampToBounds } from '../src/CameraDirector.js';
import { createCrowdLayout } from '../src/Crowd.js';
import { stageWashLevel } from '../src/ShowExtras.js';
import { makeLightCue } from '../src/FloorLightShow.js';
import { STAGE_BUILDERS, getStagePlan } from '../src/stages/index.js';
import { StageKit } from '../src/stages/StageKit.js';
import { mountHeads, mountLasers } from '../src/stages/StageRig.js';
import { findOverlaps, fixtureItems, hitsAny, obb, planItems } from '../src/stages/StageCheck.js';

const IDS = Object.keys(STAGE_BUILDERS);
const FORMATIONS = ['front', 'twin', 'sides', 'surround', 'corners', 'aerial', 'vshape', 'dancefloor'];

/** Everything that is on the stage with this many lights. */
function fullStage(id, lasers, heads, formation = 'front') {
    const plan = getStagePlan(id);
    const h = mountHeads(plan, heads), l = mountLasers(plan, lasers, formation, h);
    const items = [
        ...planItems(plan), ...planItems({ parts: l.trusses }),
        ...fixtureItems(plan, { lasers: l.slots, heads: h.slots, laserScale: l.scale, headScale: h.scale }),
    ];
    return { plan, h, l, items };
}

test('every preset has a plan and the other way round', () => {
    assert.deepEqual(IDS.slice().sort(), Object.keys(STAGE_PRESETS).sort());
    assert.ok(IDS.length >= 17);
    assert.equal(getStagePlan('custom'), null);
    assert.equal(getStagePlan('constructor'), null);
});

test('the checker itself finds things that stick in each other', () => {
    const kit = new StageKit();
    kit.box('stone', 2, 2, 2, 0, 1, 0);
    kit.box('stone', 2, 2, 2, 1.5, 1, 0);
    kit.box('stone', 2, 2, 2, 5, 1, 0);
    const found = findOverlaps(planItems(kit));
    assert.equal(found.length, 1);
    assert.ok(Math.abs(found[0].depth - 0.5) < 1e-6);
    // turned by 45° the corner of a box reaches further than its width
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4);
    const wall = [{ boxes: [obb([2.3, 0, 0], [1, 1, 1])] }];
    assert.equal(hitsAny(obb([0, 0, 0], [1, 1, 1]), wall), false);
    assert.equal(hitsAny(obb([0, 0, 0], [1, 1, 1], q), wall), true);
    // a light pushed into a truss of a real stage is reported
    const { items, l } = fullStage('openair', 40, 20);
    const s = l.slots[0];
    items.push({ name: 'test box', group: null, boxes: [obb([s.x, s.y, s.z], [0.2, 0.2, 0.2])] });
    assert.ok(findOverlaps(items).some(o => o.b === 'test box'));
});

for (const id of IDS) {
    test(`${id}: nothing sticks in anything else`, () => {
        for (const [lasers, heads] of [[180, 120], [40, 20], [200, 240], [2, 4]]) {
            for (const formation of FORMATIONS) {
                const { plan, h, l, items } = fullStage(id, lasers, heads, formation);
                const found = findOverlaps(items);
                assert.deepEqual(found.slice(0, 3), [], `${formation}, ${lasers} lasers, ${heads} heads: ${found.length} overlaps`);
                if (!plan.fixed) {
                    assert.equal(l.slots.length, lasers);
                    assert.equal(h.slots.length, heads);
                }
            }
        }
    });

    test(`${id}: camera and crowd have free space`, () => {
        const { items } = fullStage(id, 180, 120);
        const preset = STAGE_PRESETS[id];
        const b = getCameraBounds(id, { cameraZone: preset.cameraZone });
        const free = p => !hitsAny(obb([p.x, p.y, p.z], [0.3, 0.3, 0.3]), items);
        assert.ok(free(preset.cameraPreset), 'start camera is inside something');
        for (let i = 0; i <= 12; i++) for (let j = 0; j <= 5; j++) for (let k = 0; k <= 12; k++) {
            const p = clampToBounds({
                x: b.minX + (b.maxX - b.minX) * i / 12, y: b.minY + (b.maxY - b.minY) * j / 5, z: b.minZ + (b.maxZ - b.minZ) * k / 12,
            }, b);
            assert.ok(free(p), `camera at ${Object.values(p).map(v => v.toFixed(1))} is inside something`);
        }
        for (const m of createCrowdLayout(id, () => 0.5)) {
            assert.ok(!hitsAny(obb([m.x, 0.95, m.z], [0.25, 0.8, 0.25]), items), `person at ${m.x.toFixed(1)}/${m.z.toFixed(1)} stands in something`);
        }
    });
}

test('lights hang on something: lasers and heads touch a truss, wall or ceiling', () => {
    for (const id of IDS) {
        const { plan, h, l } = fullStage(id, 180, 120);
        const solids = [...planItems(plan), ...planItems({ parts: l.trusses })];
        const touches = (s, up) => hitsAny(obb([s.x, s.y + up, s.z], [0.45, 0.9, 0.45]), solids, 0);
        const loose = [...l.slots.filter(s => !touches(s, 0)), ...h.slots.filter(s => !touches(s, 0.5))];
        assert.equal(loose.length, 0, `${id}: ${loose.length} lights float, e.g. ${JSON.stringify(loose[0])}`);
    }
});

test('indoor stages: every light stays inside the room', () => {
    for (const id of IDS.filter(i => STAGE_PRESETS[i].isIndoor && i !== 'arena')) {
        const b = STAGE_PRESETS[id].bounds;
        for (const f of FORMATIONS) {
            const { h, l } = fullStage(id, 180, 120, f);
            for (const s of [...h.slots, ...l.slots]) assert.ok(Math.abs(s.x) < b.width / 2 && s.y < b.height && s.y > 0, `${id}/${f}: light at ${s.x}/${s.y}`);
        }
    }
});

test('custom stage: the parts from the stage editor become plan parts', () => {
    const parts = customParts({ trusses: [{ position: { x: 0, y: 6, z: -8 }, rotation: { x: 0, y: 0, z: 0 } }], screens: [] });
    assert.ok(parts.length > 1);
    assert.ok(parts.every(p => p.pos.every(Number.isFinite)));
});

test('scenery light: bright in a drop, dark in a blackout and in silence', () => {
    const at = o => stageWashLevel(makeLightCue({ playing: true, energy: 0.8, ...o }));
    assert.ok(at({ isPeakDrop: true }) > at({ sectionType: 'breakdown' }));
    assert.ok(at({ blackout: 1 }) < 0.05);
    assert.ok(at({ isSilent: true }) < 0.2);
});
