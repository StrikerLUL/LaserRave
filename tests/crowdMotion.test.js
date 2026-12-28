import test from 'node:test';
import assert from 'node:assert/strict';
import { crowdPose, jumpCurve, armsShare, dropDistance, DUCK_BEATS } from '../src/CrowdMotion.js';

const people = Array.from({ length: 100 }, (_, i) => ({ rank: i / 100, phase: i * 1.7, x: -30 + i * 0.6, jumpHeight: 0.5 }));
const mean = (m, f) => people.reduce((a, p) => a + f(crowdPose(p, m)), 0) / people.length;

test('feet are on the floor on the beat and highest in between', () => {
    assert.equal(jumpCurve(7), 0);
    assert.equal(jumpCurve(7.5), 1);
});

test('the crowd jumps together after the drop and higher than in the groove', () => {
    const drop = { part: 'drop', beat: 0.5, energy: 0.9, sinceDrop: 0.5 };
    const ys = people.map(p => crowdPose(p, drop).y);
    assert.ok(Math.min(...ys) > 0.6, 'nobody stays on the floor');
    assert.ok(mean(drop, r => r.y) > 2.5 * mean({ part: 'groove', beat: 0.5, energy: 0.6 }, r => r.y));
    // on the beat (almost) everybody has landed
    assert.ok(mean({ ...drop, beat: 1 }, r => r.y) < 0.15);
});

test('ducks in the bar before the drop, never outside of it', () => {
    const m = { part: 'build', beat: 3, buildUp: 0.9, energy: 0.6 };
    assert.ok(mean({ ...m, beatsToDrop: 1 }, r => r.y) < -0.25);
    assert.ok(mean({ ...m, beatsToDrop: DUCK_BEATS + 1 }, r => r.y) >= 0);
});

test('arms: few in the verse, more in the build-up, nearly all in the drop', () => {
    const up = m => people.filter(p => crowdPose(p, { beat: 0, energy: 0.5, ...m }).armsUp).length;
    const calm = up({ part: 'calm' }), build = up({ part: 'build', buildUp: 1 }), drop = up({ part: 'drop', sinceDrop: 1 });
    assert.ok(calm < build && build < drop && drop >= 90, `${calm} ${build} ${drop}`);
    assert.ok(armsShare({ part: 'idle' }) < 0.1);
});

test('no NaN without a grid', () => {
    for (const part of ['idle', 'silent', 'calm', 'groove', 'build', 'drop', undefined]) {
        const r = crowdPose(people[3], { part, beat: NaN });
        assert.ok(Number.isFinite(r.y) && Number.isFinite(r.lean));
    }
});

test('distance to the drops in beats', () => {
    assert.deepEqual(dropDistance(11, [10, 20], 120), { sinceDrop: 2, beatsToDrop: 18 });
    assert.equal(dropDistance(5, [], 120).beatsToDrop, Infinity);
});
