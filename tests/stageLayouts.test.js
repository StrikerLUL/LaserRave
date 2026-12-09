import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STAGE_PRESETS, getStagePreset, applyStagePreset } from '../src/StagePresets.js';
import { LED_STAGE_PRESETS, createScreenGeometry, getPyroLayout } from '../src/StageLayouts.js';

const LED_IDS = Object.keys(LED_STAGE_PRESETS);

test('LED stages are registered presets with big screens', () => {
    assert.ok(LED_IDS.length >= 5);
    for (const id of LED_IDS) {
        const p = getStagePreset(id);
        assert.equal(p.id, id);
        assert.equal(STAGE_PRESETS[id], p);
        assert.ok(p.screensEnabled);
        assert.ok(p.layout.screens.length >= 3, id);
        const st = applyStagePreset(id, {});
        assert.equal(st.currentPreset, id);
        for (const sc of p.layout.screens) {
            const g = createScreenGeometry(sc);
            assert.ok(g.attributes.position.count > 0);
            g.computeBoundingBox();
            assert.ok(Number.isFinite(g.boundingBox.max.x));
        }
        // at least one really big screen (≥ 150 m² or a curved / pyramid wall)
        const big = p.layout.screens.some(s => s.shape || (s.w * s.h >= 150));
        assert.ok(big, `${id} needs a big LED wall`);
    }
});

test('LED stages: everything is on the stage side, the DJ stands on the deck', () => {
    for (const id of LED_IDS) {
        const L = LED_STAGE_PRESETS[id].layout;
        const deckFront = L.deck.z + L.deck.d / 2;
        const deckBack = L.deck.z - L.deck.d / 2;
        assert.ok(L.dj.z < deckFront && L.dj.z > deckBack, `${id}: DJ not on deck`);
        assert.ok(deckFront < -4, `${id}: deck reaches into the camera/crowd zone`);
    }
});

test('index.html lists every LED stage', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    for (const id of LED_IDS) assert.ok(html.includes(`value="${id}"`), id);
});

test('pyro positions: inside the room, sparks on the DJ table', () => {
    const berghain = getPyroLayout('berghain', 'large');
    for (const f of berghain.flames) assert.ok(Math.abs(f.x) < 15, 'flame inside a bunker wall');
    const basement = getPyroLayout('basement', 'large');
    for (const f of [...basement.flames, ...basement.sparks]) {
        assert.ok(Math.abs(f.x) < 4 && Math.abs(f.z) < 4, 'outside the basement');
    }
    const open = getPyroLayout('openair', 'large');
    assert.equal(open.flames.length, 6);
    for (const s of open.sparks) assert.equal(s.z, -15);
    const small = getPyroLayout('openair', 'small');
    assert.equal(small.flames.length, 2);
    for (const id of LED_IDS) {
        const p = getPyroLayout(id, 'large', STAGE_PRESETS[id]);
        assert.ok(p.flames.length >= 4 && p.sparks.length === 2, id);
        for (const s of p.sparks) assert.equal(s.z, STAGE_PRESETS[id].layout.dj.z);
    }
    for (const f of getPyroLayout('arena', 'large').flames) assert.ok(Math.hypot(f.x, f.z) > 7);
});
