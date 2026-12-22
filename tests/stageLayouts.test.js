import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STAGE_PRESETS, getStagePreset, applyStagePreset } from '../src/StagePresets.js';
import { LED_STAGE_PRESETS, THEME_STAGE_PRESETS, getPyroLayout } from '../src/StageLayouts.js';
import { getStagePlan } from '../src/stages/index.js';

const LED_IDS = Object.keys(LED_STAGE_PRESETS);
const NEW_IDS = [...LED_IDS, ...Object.keys(THEME_STAGE_PRESETS)];
const ledParts = id => getStagePlan(id).parts.filter(p => p.mat === 'led');

test('LED stages are registered presets with big screens', () => {
    assert.ok(LED_IDS.length >= 5);
    for (const id of LED_IDS) {
        const p = getStagePreset(id);
        assert.equal(p.id, id);
        assert.equal(STAGE_PRESETS[id], p);
        assert.ok(p.screensEnabled);
        const st = applyStagePreset(id, {});
        assert.equal(st.currentPreset, id);
        const leds = ledParts(id);
        assert.ok(leds.length >= 3, id);
        const area = leds.reduce((sum, l) => sum + l.size[0] * l.size[1], 0);
        assert.ok(area >= 150, `${id} needs a big LED wall, has ${area.toFixed(0)} m²`);
    }
});

test('new stages: the DJ stands on the deck, the deck stays out of the crowd', () => {
    for (const id of NEW_IDS) {
        const plan = getStagePlan(id);
        const deck = plan.parts.find(p => p.kind === 'deck');
        const [w, h, d] = deck.shape === 'cyl' ? [deck.r * 2, deck.h, deck.r * 2] : deck.size;
        const [x, y, z] = deck.pos;
        assert.ok(Math.abs(plan.dj.standZ - z) < d / 2 && Math.abs(plan.dj.x - x) < w / 2, `${id}: DJ not on deck`);
        assert.ok(Math.abs(plan.dj.y - (y + h / 2)) < 0.02, `${id}: DJ floats or sinks`);
        assert.ok(z + d / 2 < -4, `${id}: deck reaches into the camera/crowd zone`);
    }
});

test('index.html lists every stage', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    for (const id of Object.keys(STAGE_PRESETS)) assert.ok(html.includes(`value="${id}"`), id);
});

test('pyro positions: inside the room, sparks on the DJ table', () => {
    const berghain = getPyroLayout('berghain', 'large');
    for (const f of berghain.flames) assert.ok(Math.abs(f.x) < 15, 'flame inside a bunker wall');
    const basement = getPyroLayout('basement', 'large');
    for (const f of [...basement.flames, ...basement.sparks]) {
        assert.ok(Math.abs(f.x) < 4 && Math.abs(f.z) < 4, 'outside the basement');
    }
    assert.ok(getPyroLayout('openair', 'small').flames.length < getPyroLayout('openair', 'large').flames.length);
    for (const id of ['openair', ...NEW_IDS]) {
        const p = getPyroLayout(id, 'large'), dj = getStagePlan(id).dj;
        assert.ok(p.flames.length >= 4 && p.sparks.length === 2, id);
        for (const s of p.sparks) {
            assert.equal(s.z, dj.z, id);
            assert.ok(Math.abs(s.x - dj.x) <= dj.w / 2 && Math.abs(s.y - dj.top) < 0.1, `${id}: spark not on the table`);
        }
    }
    for (const f of getPyroLayout('arena', 'large').flames) assert.ok(Math.hypot(f.x, f.z) > 7);
});
