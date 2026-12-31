// What the crowd does: arms, phones, moshpit, places (src/CrowdGestures.js, Moshpit.js, Crowd.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { armPose, handOffset, BODY } from '../src/CrowdGestures.js';
import { crowdArea, isHardSong, pitOffset, pitState, pitWanted, planPit, PIT_MODES, OPEN_BEATS } from '../src/Moshpit.js';
import { createCrowdLayout, makeCrowdMember, CrowdInstances } from '../src/Crowd.js';
import { STAGE_PRESETS } from '../src/StagePresets.js';
import { EXTRAS_DEFAULTS, phoneShare } from '../src/ShowExtras.js';

const random = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const person = (o = {}) => ({ rank: 0.2, style: 0.5, phase: 0, ...o });
const top = arms => Math.max(handOffset(arms)[1], handOffset(arms, false)[1]);
const HEAD = 0.8; // top of the head above the middle of the figure

test('arms: hands over the head in the drop, down in calm parts', () => {
    for (let s = 0.05; s < 1; s += 0.1) {
        assert.ok(top(armPose(person({ style: s }), { part: 'drop', beat: 4.5 }, true)) > HEAD, `drop, style ${s}`); // in the air
        for (let beat = 4; beat < 5; beat += 0.1) {
            assert.ok(top(armPose(person({ style: s }), { part: 'calm', beat }, false)) < 0.4, `calm, style ${s}`);
        }
    }
});

test('build-up: people clap over their heads, exactly on the beat', () => {
    const gap = beat => { const a = armPose(person(), { part: 'build', beat }, true); return handOffset(a)[0] - handOffset(a, false)[0]; };
    assert.ok(gap(8) < 0.12, `hands meet on the beat (${gap(8)})`);
    assert.ok(gap(8.6) > 0.4, 'and are apart in between');
});

test('phones: only the right hand is up, and it stays quiet', () => {
    const ys = [];
    for (let beat = 0; beat < 8; beat += 0.25) {
        const a = armPose(person({ phone: true }), { part: 'calm', beat, time: beat / 2 }, false);
        assert.ok(handOffset(a, false)[1] < 0);
        ys.push(handOffset(a)[1]);
    }
    assert.ok(Math.min(...ys) > HEAD && Math.max(...ys) - Math.min(...ys) < 0.1);
    assert.ok(phoneShare('calm') > 0.3 && phoneShare('drop') === 0);
});

test('no NaN and no arm longer than an arm, in any part', () => {
    const reach = BODY.upper + BODY.fore + 1e-9;
    for (const part of ['idle', 'silent', 'calm', 'groove', 'build', 'drop', undefined]) for (const up of [true, false]) for (const pit of [0, 1]) {
        const a = armPose(person({ pit }), { part, beat: NaN }, up);
        assert.ok(a.every(Number.isFinite));
        const [x, y] = handOffset(a);
        assert.ok(Math.hypot(x - BODY.shoulderX, y - BODY.shoulderY) <= reach);
    }
});

test('moshpit: goes by the band, or by the setting', () => {
    for (const n of ['Rammstein - Du Hast (Official 4K Video).mp3', 'metallica_enter_sandman.mp3', 'AC/DC - Thunderstruck.mp3', 'Korn - Blind.wav', 'Best of Hard Rock.flac']) assert.ok(isHardSong(n), n);
    for (const n of ['Avicii - Levels.mp3', 'Martin Garrix - Animals.mp3', 'Unicorn - Popcorn.mp3', "Deadmau5 - Ghosts 'n' Stuff.mp3", 'Ella Henderson - Ghost.mp3', '', undefined]) assert.ok(!isHardSong(n), String(n));
    assert.ok(pitWanted('auto', 'Rammstein - Sonne.mp3') && !pitWanted('aus', 'Rammstein - Sonne.mp3'));
    assert.ok(pitWanted('immer', 'Avicii - Levels.mp3') && !pitWanted('auto', 'Avicii - Levels.mp3'));
    assert.ok(EXTRAS_DEFAULTS.crowdPit in PIT_MODES);
});

test('moshpit: a circle opens before the drop, in the drop everybody runs in, then home again', () => {
    const people = createCrowdLayout('openair', random()).map((p, i) => ({ ...p, i, phase: i * 1.3 }));
    const pit = planPit(crowdArea(people));
    const at = m => people.map(p => { const o = pitOffset(p, pit, pitState(m), m.beat); return Math.hypot(p.x + o.dx - pit.x, p.z + o.dz - pit.z); });
    const inside = rs => rs.filter(r => r < pit.r * 0.95).length;
    const home = inside(at({ part: 'groove', beat: 10 }));
    assert.ok(home > 20, `enough people around (${home})`);
    assert.equal(inside(at({ part: 'build', beat: 40, beatsToDrop: 4 })), 0, 'the circle is empty');
    const mosh = inside(at({ part: 'drop', beat: 50, sinceDrop: 6 }));
    assert.ok(mosh > home * 0.6, `they run in (${mosh} of ${home})`);
    for (const m of [{ part: 'calm' }, { part: 'idle' }, { part: 'build', beatsToDrop: OPEN_BEATS + 1 }]) assert.deepEqual(pitState(m), { open: 0, mosh: 0 });
});

test('moshpit: everybody stays in the area of the crowd, on every stage', () => {
    for (const id of Object.keys(STAGE_PRESETS)) {
        const people = createCrowdLayout(id, random(5));
        const area = crowdArea(people, id === 'arena'), pit = planPit(area);
        if (id === 'basement') { assert.equal(pit, null, 'no room for it'); continue; }
        if (!pit) continue;
        const wall = pit.r * 1.45;
        if (area.ring) assert.ok(pit.z - wall > area.ring.r0 - 0.5 && pit.z + pit.r < area.ring.r1, id);
        else assert.ok(pit.z - pit.r >= area.z0 - 0.01 && pit.z + wall < area.z1 + 0.5 && Math.abs(pit.x) + wall < area.x1 + 0.5, id);
    }
});

test('crowd: dense at the front, looser at the back, not inside each other', () => {
    const people = createCrowdLayout('openair', random(3));
    const share = f => people.filter(f).length / people.length;
    assert.ok(share(p => p.z < 28.7) > 0.5, 'more people in the front half');
    assert.ok(share(p => Math.abs(p.x) < 24) > 0.55, 'and in the middle');
    let close = 0;
    for (let i = 0; i < people.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(people[i].x - people[j].x, people[i].z - people[j].z) < 0.35) close++;
    assert.ok(close < people.length * 0.02, `${close} pairs too close`);
    assert.ok(createCrowdLayout('openair', random(3), 0.3).length < people.length * 0.35, 'slider „Menge“');
});

test('people turn to the camera: back from the audience, face from the stage, phone in the hand', () => {
    const c = makeCrowdMember({ x: 2, z: 20, rotY: 0, jumpHeight: 0.4 }, 0x1a1824, random());
    c.phone = true;
    armPose(c, { part: 'calm', beat: 0 }, false, c.arms);
    const ci = new CrowdInstances(new THREE.Scene(), 4);
    const face = eye => { ci.sync([c], eye); return ci.people.geometry.attributes.aLook.getY(0); };
    assert.equal(face({ x: 0, y: 5, z: 45 }), 0);
    const fromBack = c.hand.clone();
    assert.equal(face({ x: 0, y: 5, z: 0 }), 1);
    assert.ok(c.hand.y > 1.7 && Math.hypot(c.hand.x - 2, c.hand.z - 20) < 0.8);
    assert.ok(Math.sign(c.hand.x - 2) === Math.sign(fromBack.x - 2), 'the same hand from both sides');
    const m = new THREE.Matrix4(); ci.people.getMatrixAt(0, m);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(m);
    assert.ok(n.dot(new THREE.Vector3(-2, 0, -20).normalize()) > 0.999, 'the card faces the camera');
    assert.ok(m.determinant() > 0);
});
