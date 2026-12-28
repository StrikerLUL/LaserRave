import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPyroSafety, planDistance, safetyReport } from '../src/PyroSafety.js';
import { getTemplateLayout } from '../src/StageBuilder.js';

const dev = (type, x, y, z, ry = 0, id = `${type}${x}${z}`) => ({ id, type, position: { x, y, z }, rotation: { x: 0, y: ry, z: 0 } });

test('a flame in the open is fine', () => {
    const [r] = checkPyroSafety([dev('flame', 0, 0, -8), dev('laser', 5, 0, -8)]);
    assert.ok(r.ok);
    assert.ok(safetyReport([r]).ok);
});

test('too close to the crowd', () => {
    const [near, inside] = checkPyroSafety([dev('flame', 0, 0, 11), dev('flame', 3, 0, 20)]);
    assert.match(near.problems[0].text, /nur 4,0 m bis zum Publikum/);
    assert.match(inside.problems[0].text, /im Publikum/);
});

test('truss above the flame, but only when it hangs in the fire', () => {
    const under = checkPyroSafety([dev('flame', 1.5, 0, -8), dev('truss', 0, 5, -8)])[0];
    assert.match(under.problems[0].text, /Truss hängt 4,8 m darüber/);
    assert.ok(checkPyroSafety([dev('flame', 1.5, 0, -8), dev('truss', 0, 9, -8)])[0].ok, 'high enough');
    assert.ok(checkPyroSafety([dev('flame', 1.5, 0, -8), dev('truss', 0, 5, -8, Math.PI / 2)])[0].ok, 'turned away');
});

test('devices next to it, units among themselves are fine', () => {
    const r = checkPyroSafety([dev('flame', 0, 0, -8), dev('flame', 1, 0, -8), dev('movinghead', 0, 0.5, -6.5)]);
    assert.equal(r[0].ok, false);
    assert.match(r[0].problems[0].text, /Moving Head nur 1,0 m/);
    assert.equal(r[0].problems.length, 1);
});

test('distance follows the turned and stretched device', () => {
    const t = dev('truss', 0, 0, 0, Math.PI / 2);
    assert.ok(Math.abs(planDistance(0, 3, t) - 1) < 1e-9);
    assert.ok(Math.abs(planDistance(3, 0, { ...t, rotation: { y: 0 }, scale: { x: 4 } })) < 1e-9);
});

test('the built-in template keeps its distances', () => {
    assert.ok(checkPyroSafety(getTemplateLayout('Large Festival').fixtures).every(r => r.ok));
    assert.deepEqual(checkPyroSafety(null), []);
});
