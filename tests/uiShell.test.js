import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeText, matchesQuery, sliderPercent, formatSliderValue, sectionKey } from '../src/UiShell.js';

test('normalizeText handles umlauts, emoji and case', () => {
    assert.equal(normalizeText('🔥 Größe & Bühne'), 'groesse buehne');
    assert.equal(normalizeText(null), '');
});

test('matchesQuery needs every word, ignores umlaut spelling', () => {
    assert.ok(matchesQuery('Moving-Head-Helligkeit', 'helligkeit'));
    assert.ok(matchesQuery('🏟️ Bühne & Aufbau', 'buehne'));
    assert.ok(matchesQuery('🏟️ Bühne & Aufbau', 'bühne auf'));
    assert.ok(!matchesQuery('Nebel', 'laser'));
    assert.ok(matchesQuery('anything', '   '));
});

test('search finds a setting by another word for it', () => {
    assert.ok(matchesQuery('Nebeldichte', 'rauch'));
    assert.ok(matchesQuery('Video-Export', 'aufnahme mp4'));
    assert.ok(matchesQuery('Tasten belegen', 'Shortcut'));
    assert.ok(!matchesQuery('Nebeldichte', 'kamera'));
});

test('sliderPercent clamps and guards bad ranges', () => {
    assert.equal(sliderPercent(0, 100, 25), 25);
    assert.equal(sliderPercent(-300, 300, 0), 50);
    assert.equal(sliderPercent(0, 10, 99), 100);
    assert.equal(sliderPercent(5, 5, 5), 0);
    assert.equal(sliderPercent('a', 1, 1), 0);
});

test('formatSliderValue follows the step decimals', () => {
    assert.equal(formatSliderValue('1', '0.1'), '1.0');
    assert.equal(formatSliderValue('180', '2'), '180');
    assert.equal(formatSliderValue('1.25', 'any'), '1');
    assert.equal(formatSliderValue('x', '1'), '');
});

test('sectionKey matches the stored format', () => {
    assert.equal(sectionKey('  ⚡ Laser  '), '⚡ Laser');
    assert.equal(sectionKey('x'.repeat(80)).length, 60);
});

test('sidebar sections are label + grid pairs and every grid has a label', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const labels = html.match(/class="controls-section-label/g) || [];
    assert.ok(labels.length >= 12, 'expected the settings to be grouped in sections');
    // each label must be directly followed by its grid (collapse, simple mode and search rely on it)
    const pairs = html.match(/class="controls-section-label[^"]*">[^<]*<\/div>\s*<div class="controls-grid/g) || [];
    assert.equal(pairs.length, labels.length);
    assert.ok(html.includes('<link rel="stylesheet" href="/src/ui.css">'));
});
