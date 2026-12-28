import test from 'node:test';
import assert from 'node:assert/strict';
import { WEATHER, weatherOf, weatherSky, lightningAt, strikesNear, boltPath } from '../src/WeatherMood.js';
import { skyAt, skyProgress, SKY_MODES } from '../src/ShowExtras.js';

test('unknown weather is clear, clear weather does not change the sky', () => {
    assert.equal(weatherOf('quatsch'), WEATHER.klar);
    const sky = skyAt(0.3);
    assert.deepEqual(weatherSky(sky, WEATHER.klar), sky);
});

test('clouds take colour and light out of the sunset', () => {
    const sky = skyAt(0), wet = weatherSky(sky, WEATHER.gewitter);
    const spread = c => Math.max(...c) - Math.min(...c);
    assert.ok(spread(wet.horizon) < spread(sky.horizon) * 0.6);
    assert.ok(wet.light < sky.light);
});

test('lightning: one strike exactly on the drop, dark before it', () => {
    const drops = [60];
    assert.equal(lightningAt(59.9, drops).level, 0);
    assert.ok(lightningAt(60, drops).level > 0.9);
    assert.ok(lightningAt(61.3, drops).level < 0.05);
});

test('never more than three flashes in a second', () => {
    const drops = [20, 45, 90];
    let last = 0, ups = [];
    for (let t = 0; t < 180; t += 0.01) {
        const l = lightningAt(t, drops).level;
        if (l > last + 0.2) ups.push(t);
        last = l;
    }
    assert.ok(ups.length > 8);
    for (let i = 3; i < ups.length; i++) assert.ok(ups[i] - ups[i - 3] >= 1, `t=${ups[i]}`);
    assert.ok(strikesNear(20.1, drops).length === 1);
});

test('flash protection: a slow glow instead of a flash', () => {
    let last = 0, max = 0;
    for (let t = 59.9; t < 61.5; t += 1 / 60) {
        const l = lightningAt(t, [60], { gentle: true }).level;
        max = Math.max(max, Math.abs(l - last)); last = l;
    }
    assert.ok(max < 0.05);
});

test('bolt runs from the clouds to the horizon', () => {
    const p = boltPath(12.3);
    assert.equal(p[0][1], 1);
    assert.equal(p.at(-1)[1], 0);
    assert.deepEqual(p, boltPath(12.3));
});

test('time of day: evening runs from sunset to night, dawn the other way', () => {
    assert.ok(SKY_MODES.includes('evening') && SKY_MODES.includes('dawn'));
    assert.equal(skyAt(skyProgress('evening', 0), 'evening').light, 0.55);
    assert.equal(skyAt(skyProgress('evening', 1), 'evening').light, 0);
    assert.equal(skyAt(skyProgress('dawn', 0), 'dawn').light, 0);
    assert.ok(skyAt(skyProgress('dawn', 1), 'dawn').light > 0.3);
});
