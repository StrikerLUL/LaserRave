import test from 'node:test';
import assert from 'node:assert/strict';
import { getStagePlan } from '../src/stages/index.js';
import { readFileSync } from 'node:fs';
import { readAppSource } from './appSource.js';
import {
    makeLightCue, floorLightFrame, tubeFrame, floorLook, pingPong, buildChaseRate, fixtureHue,
    loadFloorSettings, saveFloorSettings, FLOOR_MODES, FLOOR_SETTINGS_KEY,
} from '../src/FloorLightShow.js';
import { getFloorRigLayout, LED_STAGE_PRESETS } from '../src/StageLayouts.js';
import { STAGE_PRESETS } from '../src/StagePresets.js';

const cue = o => makeLightCue({ playing: true, energy: 0.6, beat: 0, ...o });
const levels = (c, n = 8, opts) => Array.from({ length: n }, (_, i) => floorLightFrame(i, n, c, opts).level);

test('light cue picks the song part', () => {
    assert.equal(makeLightCue({ playing: false }).part, 'idle');
    assert.equal(cue({ isSilent: true }).part, 'silent');
    assert.equal(cue({ sectionType: 'intro' }).part, 'calm');
    assert.equal(cue({ sectionType: 'strophe' }).part, 'groove');
    assert.equal(cue({ sectionType: 'buildup' }).part, 'build');
    assert.equal(cue({ sectionType: 'strophe', buildUp: 0.6 }).part, 'build');
    assert.equal(cue({ sectionType: 'drop' }).part, 'drop');
    assert.equal(cue({ sectionType: 'strophe', isPeakDrop: true }).part, 'drop');
});

test('blackout darkens every floor light', () => {
    for (const sectionType of ['intro', 'strophe', 'buildup', 'drop']) {
        const lit = levels(cue({ sectionType, kick: 1 }));
        const dark = levels(cue({ sectionType, kick: 1, blackout: 1 }));
        assert.ok(Math.max(...lit) > 0.15, sectionType);
        assert.ok(Math.max(...dark) < 0.05, `${sectionType} still lit in blackout`);
    }
    const tube = tubeFrame(0, 4, cue({ sectionType: 'drop', kick: 1, blackout: 1 }));
    assert.ok(tube.level < 0.05);
});

test('no randomness: the same moment always gives the same picture', () => {
    const c = cue({ sectionType: 'drop', beat: 13.25, bar: 3.3, kick: 0.7, snare: 0.2 });
    assert.deepEqual(levels(c), levels(c));
    assert.deepEqual(floorLightFrame(3, 8, c), floorLightFrame(3, 8, c));
});

test('verse: one bright light that moves one step per beat (chase)', () => {
    const at = beat => {
        const l = levels(cue({ sectionType: 'strophe', beat, bar: beat / 4 }));
        return l.indexOf(Math.max(...l));
    };
    assert.equal(at(0), 0);
    assert.equal(at(1), 1);
    assert.equal(at(2.9), 2);         // stays on the beat, not in between
    assert.equal(at(7), 7);
    assert.equal(at(8), 6);           // and back again
    assert.equal(pingPong(9, 8), 5);
});

test('build-up: chase gets faster and the beams close in', () => {
    assert.equal(buildChaseRate(0.1), 1);
    assert.equal(buildChaseRate(0.6), 2);
    assert.equal(buildChaseRate(0.9), 4);
    const wide = Math.abs(floorLightFrame(0, 8, cue({ sectionType: 'buildup', buildUp: 0.1 })).pan);
    const narrow = Math.abs(floorLightFrame(0, 8, cue({ sectionType: 'buildup', buildUp: 0.95 })).pan);
    assert.ok(narrow < wide * 0.5);
    const lo = Math.max(...levels(cue({ sectionType: 'buildup', buildUp: 0.1, beat: 0.5 })));
    const hi = Math.min(...levels(cue({ sectionType: 'buildup', buildUp: 0.95, beat: 0.5 })));
    assert.ok(hi > 0.5 && hi > lo * 0.9);
});

test('drop: all lights on, brighter on the kick, odd/even in contrasting colour', () => {
    const soft = levels(cue({ sectionType: 'drop', kick: 0 }));
    const hit = levels(cue({ sectionType: 'drop', kick: 1 }));
    assert.ok(Math.min(...soft) >= 0.45);
    assert.ok(Math.min(...hit) > Math.max(...soft));
    const c = cue({ sectionType: 'drop' });
    assert.notEqual(floorLightFrame(0, 8, c).hueShift, floorLightFrame(1, 8, c).hueShift);
});

test('fixed modes and strobe', () => {
    assert.equal(floorLook(cue({ sectionType: 'drop' }), 'calm'), 'calm');
    assert.equal(floorLook(cue({ sectionType: 'strophe' }), 'fan'), 'fan');
    assert.equal(floorLook(cue({ sectionType: 'strophe', strobe: true }), 'auto'), 'strobe');
    const off = levels(cue({ strobe: true, strobeOn: false }));
    const on = levels(cue({ strobe: true, strobeOn: true }));
    assert.equal(Math.max(...off), 0);
    assert.equal(Math.min(...on), 1);
    for (const m of FLOOR_MODES) assert.ok(levels(cue({ sectionType: 'strophe', kick: 1 }), 6, { mode: m }).every(Number.isFinite));
});

test('brightness slider scales the floor lights', () => {
    const c = cue({ sectionType: 'drop', kick: 1 });
    assert.equal(levels(c, 4, { intensity: 0 }).reduce((a, b) => a + b), 0);
    assert.ok(levels(c, 4, { intensity: 2 })[0] > levels(c, 4, { intensity: 1 })[0]);
});

test('tubes fill up in the build-up and pump on the drums in the drop', () => {
    assert.ok(tubeFrame(0, 8, cue({ sectionType: 'buildup', buildUp: 0.2 })).fill < tubeFrame(0, 8, cue({ sectionType: 'buildup', buildUp: 0.9 })).fill);
    assert.ok(tubeFrame(0, 8, cue({ sectionType: 'drop', kick: 1 })).fill > tubeFrame(0, 8, cue({ sectionType: 'drop', kick: 0 })).fill);
});

test('floor lights take the cue/remote colour, else the laser colours', () => {
    assert.equal(fixtureHue(1, cue({ hue: 200 }), [10, 20]), 200);
    assert.equal(fixtureHue(1, cue({}), [10, 20]), 20);
    assert.equal(fixtureHue(0, cue({}), [10, 20], 180), 190);
    assert.equal(makeLightCue({ hue: -30 }).hue, 330);
});

test('settings survive a reload, junk falls back to defaults', () => {
    const mem = new Map();
    const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    assert.deepEqual(loadFloorSettings(store), { floorMode: 'auto', ulIntensity: 1 });
    saveFloorSettings(store, { floorMode: 'fan', ulIntensity: 1.5 });
    assert.deepEqual(loadFloorSettings(store), { floorMode: 'fan', ulIntensity: 1.5 });
    mem.set(FLOOR_SETTINGS_KEY, '{"floorMode":"disco","ulIntensity":"x"}');
    assert.deepEqual(loadFloorSettings(store), { floorMode: 'auto', ulIntensity: 1 });
});

test('floor lights stand inside every stage, never in walls or under the deck', () => {
    for (const key of Object.keys(STAGE_PRESETS)) {
        const preset = STAGE_PRESETS[key];
        for (const size of ['large', 'small']) {
            const L = getFloorRigLayout(key, size, preset);
            assert.ok(L.uplights.length >= 2, key);
            assert.ok(L.tubes.length >= 4, key);
            const b = preset.bounds || {};
            for (const p of [...L.uplights, ...L.tubes]) {
                if (preset.isIndoor && b.width) assert.ok(Math.abs(p.x) < b.width / 2, `${key}: x ${p.x} outside`);
                assert.ok(Number.isFinite(p.y) && Number.isFinite(p.z));
            }
            if (b.height) {
                for (const u of L.uplights) assert.ok(u.y + u.beamLen <= b.height + 0.01, `${key}: beam through the ceiling`);
                for (const t of L.tubes) assert.ok(t.y + t.h < b.height, `${key}: tube through the ceiling`);
                for (const q of L.bars.points) assert.ok(q.y < b.height, `${key}: LED bars above the ceiling`);
            }
            // standing on a deck or on the floor, not inside or above it
            const decks = getStagePlan(key).parts.filter(p => p.kind === 'deck');
            for (const p of [...L.uplights, ...L.tubes]) {
                const under = decks.filter(d => (d.shape === 'cyl' ? Math.hypot(p.x - d.pos[0], p.z - d.pos[2]) < d.r
                    : Math.abs(p.x - d.pos[0]) < d.size[0] / 2 && Math.abs(p.z - d.pos[2]) < d.size[2] / 2));
                const top = Math.max(0, ...under.map(d => d.pos[1] + (d.shape === 'cyl' ? d.h : d.size[1]) / 2));
                assert.ok(Math.abs(p.y - top) < 0.03, `${key}: light at ${p.y}, ground at ${top}`);
            }
        }
    }
    assert.ok(Object.keys(LED_STAGE_PRESETS).length >= 5);
    // Berghain: inside the 30 m bunker (was a 70 m row through the walls)
    assert.ok(getFloorRigLayout('berghain', 'large', STAGE_PRESETS.berghain).uplights.every(u => Math.abs(u.x) <= 13));
});

test('custom stage uses the uplights placed in the stage editor', () => {
    const L = getFloorRigLayout('custom', 'large', null, { uplights: [{ position: { x: 3, y: 0, z: -9 } }] });
    assert.deepEqual([L.uplights[0].x, L.uplights[0].z], [3, -9]);
});

test('main.js drives all lights from one light cue, and blackout reaches the heads', () => {
    const src = readAppSource();
    assert.match(src, /lightCue = makeLightCue\(/);
    assert.match(src, /floorRig\.update\((appState\.)?lightCue/);
    assert.match(src, /cue: (appState\.)?lightCue/);
    assert.match(src, /headOpacity\(hs, _headOpCtx\) \* \(1 - (appState\.)?preDropBlackoutAmt/);
    assert.doesNotMatch(src, /upLightObjects/);
    const nf = readFileSync(new URL('../src/NewFixtures.js', import.meta.url), 'utf8');
    assert.doesNotMatch(nf, /Math\.random/);
    assert.doesNotMatch(nf, /t \* 12/);
});
