import test from 'node:test';
import assert from 'node:assert/strict';
import {
    SHORTCUT_ACTIONS, defaultBindings, loadBindings, saveBindings, assignKey, actionForKey, keyLabel, normalizeKey,
} from '../src/Shortcuts.js';
import { TOUR_STEPS, PRO_SECTION_ANCHORS, shouldShowTour, markTourDone, loadUiLevel, saveUiLevel } from '../src/Tour.js';
import { readFileSync } from 'node:fs';

function store() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; }

test('default shortcuts are unique and cover the old keys', () => {
    const b = defaultBindings();
    const keys = Object.values(b);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(actionForKey(b, ' '), 'playpause');
    assert.equal(actionForKey(b, 'F'), 'fullscreen');
    assert.equal(actionForKey(b, 'h'), 'hideui');
    assert.equal(actionForKey(b, 'j'), null);
    assert.ok(SHORTCUT_ACTIONS.blackout.hold);
});

test('assigning a key moves it away from the old action and persists', () => {
    const s = store();
    let b = assignKey(defaultBindings(), 'drop', 'F');
    assert.equal(b.drop, 'f');
    assert.equal(b.fullscreen, '');
    assert.equal(actionForKey(b, 'f'), 'drop');
    saveBindings(s, b);
    assert.deepEqual(loadBindings(s), b);
    s.setItem('laserrave.shortcuts.v1', '{oops');
    assert.deepEqual(loadBindings(s), defaultBindings());
    assert.equal(keyLabel(' '), 'Leertaste');
    assert.equal(keyLabel('b'), 'B');
    assert.equal(normalizeKey('ArrowRight'), 'arrowright');
});

test('tour and UI level remember the choice', () => {
    const s = store();
    assert.equal(shouldShowTour(s), true);
    markTourDone(s);
    assert.equal(shouldShowTour(s), false);
    assert.equal(loadUiLevel(s), 'pro');
    saveUiLevel(s, 'simple');
    assert.equal(loadUiLevel(s), 'simple');
});

test('tour steps and pro anchors point at elements that exist', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    for (const st of TOUR_STEPS) {
        if (st.target.includes('btn-help-tour')) continue; // created at runtime
        assert.ok(st.target.some(id => html.includes(`id="${id}"`)), `tour target ${st.target}`);
    }
    for (const id of PRO_SECTION_ANCHORS) assert.ok(html.includes(`id="${id}"`), `anchor ${id}`);
});
