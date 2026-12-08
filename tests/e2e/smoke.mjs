// Browser smoke test: builds nothing itself, expects `vite preview` (or dev)
// on BASE_URL. Loads the app, feeds it a generated song, plays it and fails
// on any uncaught page error. Run with `npm run test:e2e`.
//
// CHROMIUM_PATH can point at a preinstalled Chromium; otherwise Playwright's
// own browser is used (CI installs it with `npx playwright install chromium`).
import { chromium } from 'playwright';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4173/';

/** 16-bit mono WAV: a 128 BPM kick/hat loop with a louder "drop" half. */
function makeWav(seconds = 20, sr = 22050) {
    const n = seconds * sr;
    const data = new Int16Array(n);
    const beat = 60 / 128;
    for (let i = 0; i < n; i++) {
        const t = i / sr;
        const tb = t % beat;
        const loud = t > seconds / 2 ? 1 : 0.5;
        const kick = tb < 0.12 ? Math.sin(2 * Math.PI * (60 + 90 * (0.12 - tb)) * tb) * Math.exp(-tb * 25) : 0;
        const th = (t + beat / 2) % beat;
        const hat = th < 0.03 ? (Math.random() * 2 - 1) * Math.exp(-th * 120) * 0.3 : 0;
        const pad = Math.sin(2 * Math.PI * 220 * t) * 0.05;
        data[i] = Math.max(-1, Math.min(1, (kick + hat + pad) * loud)) * 32767;
    }
    const buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
    buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
    buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
    Buffer.from(data.buffer).copy(buf, 44);
    return buf;
}

const fail = msg => { console.error('✗ ' + msg); process.exitCode = 1; };

const dir = mkdtempSync(join(tmpdir(), 'lr-e2e-'));
const wav = join(dir, 'smoke-song.wav');
writeFileSync(wav, makeWav());

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
let analysed = false;
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.text().includes('[Audio Analysis]') && m.text().includes('BPM')) analysed = true; });
try {
    await page.addInitScript(() => { try { localStorage.setItem('laserrave.tour.v1', 'done'); } catch (e) {} });
    await page.goto(BASE_URL, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__laserrave && window.__laserrave.renderer, null, { timeout: 60000 });
    console.log('✓ app loaded');

    await page.setInputFiles('#audio-upload', wav);
    const t0 = Date.now();
    while (!analysed && Date.now() - t0 < 90000) await page.waitForTimeout(500);
    if (!analysed) fail('song analysis did not finish within 90 s');
    else console.log('✓ song analysed');

    const bpm = await page.textContent('#tl-bpm').catch(() => '');
    console.log('  timeline:', (bpm || '').trim());

    // Loading starts playback; make sure play/pause toggles both ways.
    const before = await page.evaluate(() => window.__laserrave.playing);
    await page.click('#btn-play-pause');
    await page.waitForTimeout(1000);
    const after = await page.evaluate(() => window.__laserrave.playing);
    if (before === after) fail(`play/pause did not toggle (stayed ${before})`);
    else console.log('✓ play/pause toggles');

    const info = await page.evaluate(() => window.__laserrave.info);
    if (!info || !info.drawCalls) fail('renderer drew nothing');
    else console.log(`✓ rendering (${info.drawCalls} draw calls)`);
} catch (e) {
    fail(e.message);
} finally {
    if (errors.length) fail('page errors:\n  ' + errors.slice(0, 5).join('\n  '));
    await browser.close();
}
if (!process.exitCode) console.log('✓ smoke test passed');
