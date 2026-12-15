import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sectionStyle, groupsFor, GROUPS } from '../src/UiSections.js';

test('every sidebar section gets a colour, an icon and a group', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const titles = [...html.matchAll(/class="controls-section-label">([^<]+)</g)].map(m => m[1].replace(/&amp;/g, '&'));
    assert.ok(titles.length >= 15);
    for (const t of titles) assert.notEqual(sectionStyle(t).icon, '•', `no style for „${t}“`);
    assert.equal(sectionStyle('Laser & Musik').icon, '🎵');
    assert.equal(sectionStyle('Laser').group, 'laser');
    assert.equal(sectionStyle('Kamerafahrt (Live & Video-Export)').group, 'show');
    assert.equal(sectionStyle('Bühnenlicht').group, 'light');
    assert.equal(sectionStyle('Bühne & Aufbau').group, 'stage');
    assert.equal(sectionStyle('irgendwas').group, 'tech');
});

test('neighbouring groups have different colours', () => {
    const colors = Object.values(GROUPS).map(g => g.color);
    assert.equal(new Set(colors).size, colors.length);
    assert.deepEqual(groupsFor(['Laser', 'Pyrotechnik', 'Laser-Schreiben']), ['laser', 'pyro']);
});
