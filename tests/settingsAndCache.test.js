import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, saveSettings, SETTINGS_KEY } from '../src/Settings.js';
import { fingerprintAudio, getCachedAnalysis, putCachedAnalysis, ANALYSIS_VERSION } from '../src/AnalysisCache.js';

function fakeStorage() {
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
}

test('settings survive a reload', () => {
    const st = fakeStorage();
    saveSettings(st, { syncOffsetMs: 120, preDropBlackout: false, other: 1 });
    const cfg = { syncOffsetMs: 0, preDropBlackout: true, other: 5 };
    assert.equal(loadSettings(st, cfg), true);
    assert.equal(cfg.syncOffsetMs, 120);
    assert.equal(cfg.preDropBlackout, false);
    assert.equal(cfg.other, 5, 'only whitelisted keys are restored');
});

test('broken or wrongly typed stored settings are ignored', () => {
    const st = fakeStorage();
    st.setItem(SETTINGS_KEY, '{not json');
    const cfg = { syncOffsetMs: 10 };
    assert.equal(loadSettings(st, cfg), false);
    st.setItem(SETTINGS_KEY, JSON.stringify({ syncOffsetMs: 'lots' }));
    loadSettings(st, cfg);
    assert.equal(cfg.syncOffsetMs, 10);
    assert.equal(loadSettings(null, cfg), false);
    assert.equal(saveSettings({ setItem() { throw new Error('quota'); } }, cfg), false);
});

test('audio fingerprint is stable and changes with the content', () => {
    const a = new Float32Array(100000).map((_, i) => Math.sin(i / 50));
    const b = Float32Array.from(a); b[5000] = 0.9;
    assert.equal(fingerprintAudio(a, 44100, 'x.mp3'), fingerprintAudio(Float32Array.from(a), 44100, 'x.mp3'));
    assert.notEqual(fingerprintAudio(a, 44100, 'x.mp3'), fingerprintAudio(a, 48000, 'x.mp3'));
    assert.notEqual(fingerprintAudio(a, 44100, 'x.mp3'), fingerprintAudio(a, 44100, 'y.mp3'));
    assert.ok(fingerprintAudio(a, 44100).startsWith(`v${ANALYSIS_VERSION}:`));
    // a sample on the sampling stride changes the hash
    const step = Math.floor(a.length / 4096);
    const c = Float32Array.from(a); c[step * 10] = -0.5;
    assert.notEqual(fingerprintAudio(a, 44100), fingerprintAudio(c, 44100));
});

test('cache is a no-op without IndexedDB', async () => {
    assert.equal(await getCachedAnalysis('k', null), null);
    assert.equal(await putCachedAnalysis('k', { beats: [] }, null), false);
});
