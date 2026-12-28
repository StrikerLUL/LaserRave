import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShowFile, parseShowFile, validateShowFile, songMatches, gridFromSongMap, SHOW_FORMAT } from '../src/ShowFile.js';
import { generateShow, songParts, parsePartsSpec, barTable, POOLS } from '../src/ShowGenerator.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { makeGridBeats } from '../src/MusicAnalysis.js';
import { extractShow, applyShow } from '../src/ShowStore.js';

const HOP = 0.023;
/** Fake analysed song: 128 BPM, intro 8 bars, verse 16, build 8, drop 16, outro 8. */
function fakeSong({ dropShift = 0 } = {}) {
    const bpm = 128, bar = 240 / bpm, first = 0.4;
    const plan = [['intro', 8], ['strophe', 16], ['buildup', 8], ['drop', 16], ['outro', 8]];
    const total = plan.reduce((a, p) => a + p[1], 0);
    const duration = first + total * bar + 1;
    const beats = makeGridBeats(bpm, first, duration, HOP, 0);
    const N = Math.ceil(duration / HOP);
    const energyMap = new Float32Array(N), bassMap = new Float32Array(N), kickMap = new Float32Array(N), buildUpMap = new Float32Array(N);
    const sections = [];
    let b0 = 0;
    for (const [type, n] of plan) {
        const st = first + b0 * bar, en = first + (b0 + n) * bar;
        const lvl = { intro: 0.15, strophe: 0.35, buildup: 0.45, drop: 0.9, outro: 0.15 }[type];
        for (let f = Math.floor(st / HOP); f < Math.min(N, en / HOP); f++) { energyMap[f] = lvl; bassMap[f] = type === 'drop' ? 0.9 : lvl * 0.5; kickMap[f] = type === 'drop' ? 0.8 : 0.1; if (type === 'buildup') buildUpMap[f] = 0.7; }
        // the analysis' boundary can sit off the bar (dropShift bars early)
        const s = type === 'drop' ? st - dropShift * bar : st;
        sections.push({ startTime: b0 === 0 ? 0 : s, endTime: en, startFrame: Math.round(s / HOP), endFrame: Math.round(en / HOP), type, avgEnergy: lvl, isDropStart: type === 'drop' });
        b0 += n;
    }
    for (let i = 1; i < sections.length; i++) sections[i - 1].endTime = sections[i].startTime;
    return { bpm, beats, sections, energyMap, bassMap, kickMap, buildUpMap, hopSec: HOP, N, duration, dropAt: first + 32 * bar };
}

test('every pattern in the generator pools exists in the app', () => {
    for (const [type, pool] of Object.entries(POOLS)) for (const p of pool) assert.ok(ALL_PATTERN_NAMES.includes(p), `${type}: ${p}`);
});

test('generated show: looks per part, lead-in and hit at the drop, all on the grid', () => {
    const map = fakeSong();
    const { cues, parts } = generateShow(map, { seed: 1 });
    assert.deepEqual(parts.map(p => p.type), ['intro', 'strophe', 'buildup', 'drop', 'outro']);
    const beatTimes = map.beats.map(b => b.time);
    const near = t => Math.min(...beatTimes.map(b => Math.abs(b - t)));
    for (const c of cues) if (c.time > 0) assert.ok(near(c.time) < 0.01, `${c.action} at ${c.time} off grid`);
    const drop = cues.find(c => c.action === 'drop');
    assert.ok(Math.abs(drop.time - map.dropAt) < 0.01);
    const bo = cues.find(c => c.action === 'blackout' && c.time < drop.time);
    assert.ok(Math.abs(bo.time - (map.dropAt - 60 / 128)) < 0.01, 'one beat of darkness before the drop');
    assert.ok(cues.some(c => c.action === 'strobe' && c.time < drop.time && c.time > drop.time - 3));
    const dropPatterns = cues.filter(c => c.action === 'pattern' && c.time >= drop.time && c.time < parts[4].start).map(c => c.value);
    for (const p of dropPatterns) assert.ok(POOLS.drop.includes(p));
    assert.ok(dropPatterns.length >= 2, 'drop changes its look every 8 bars');
    // no two pattern cues in a row with the same look
    const pats = cues.filter(c => c.action === 'pattern').map(c => c.value);
    for (let i = 1; i < pats.length; i++) assert.notEqual(pats[i], pats[i - 1]);
    // styles: calm has no strobe
    assert.ok(!generateShow(map, { style: 'ruhig' }).cues.some(c => c.action === 'strobe'));
});

test('a drop the analysis put a bar early is moved onto the real hit', () => {
    const map = fakeSong({ dropShift: 1 });
    const parts = songParts(map);
    const d = parts.find(p => p.type === 'drop');
    assert.ok(Math.abs(d.start - map.dropAt) < 0.01, `drop at ${d.start}, expected ${map.dropAt}`);
});

test('parts can be given by hand as bar:type', () => {
    const map = fakeSong();
    const spec = parsePartsSpec('1:intro, 9:strophe,25:buildup,29:drop,41:break,49:outro');
    const { parts, cues } = generateShow(map, { parts: spec });
    assert.deepEqual(parts.map(p => p.bar), [1, 9, 25, 29, 41, 49]);
    const drop = cues.find(c => c.action === 'drop');
    assert.ok(Math.abs(drop.time - map.beats.filter(b => b.isDownbeat)[28].time) < 0.01);
    assert.throws(() => parsePartsSpec('1:intro,9:chorus'), /chorus/);
    assert.throws(() => parsePartsSpec('drop at 9'), /verstehe/);
    assert.equal(barTable(map).length, map.beats.filter(b => b.isDownbeat).length);
});

test('show file: build, validate, parse and apply round trip', () => {
    const map = fakeSong();
    const { cues, parts } = generateShow(map, { seed: 3 });
    const file = buildShowFile({ song: { name: 'track.mp3', duration: map.duration, bpm: map.bpm }, cues, grid: gridFromSongMap(map), sections: parts });
    assert.equal(file.format, SHOW_FORMAT);
    const json = JSON.parse(JSON.stringify(file));
    const v = validateShowFile(json, { patternNames: ALL_PATTERN_NAMES, duration: map.duration });
    assert.deepEqual(v.errors, []);
    const { song, show } = parseShowFile(JSON.stringify(json), { patternNames: ALL_PATTERN_NAMES });
    assert.equal(song.name, 'track.mp3');
    assert.equal(show.cues.length, cues.length);
    // onto a fresh analysis of the same song: cues + grid + drops
    const fresh = fakeSong({ dropShift: 1 });
    applyShow(fresh, show);
    assert.equal(fresh.cues.length, cues.length);
    assert.equal(fresh.gridEdited, true);
    const dropSec = fresh.sections.find(s => s.isDropStart);
    assert.ok(dropSec, 'drop restored');
    // and the drops survive storing the show again (was saving undefined)
    const again = extractShow(fresh, 'x');
    assert.ok(again.grid.drops.every(Number.isFinite));
});

test('show file validation catches the usual mistakes', () => {
    const base = { format: SHOW_FORMAT, version: 1, song: { name: 'a.mp3', duration: 100, bpm: 120 } };
    const errs = cues => validateShowFile({ ...base, cues }, { patternNames: ALL_PATTERN_NAMES }).errors;
    assert.deepEqual(errs([{ time: 0, action: 'pattern', value: 'fan' }]), []);
    assert.match(errs([{ time: 0, action: 'pattern', value: 'nope' }])[0], /unbekanntes Muster/);
    assert.match(errs([{ time: 120, action: 'drop' }])[0], /Songende/);
    assert.match(errs([{ time: 1, action: 'laserbeam' }])[0], /unbekannte Aktion/);
    assert.match(errs([{ time: 1, action: 'laser' }])[0], /Laser-Cue braucht/);
    assert.match(errs([{ time: 1, action: 'strobe', beats: 200 }])[0], /beats/);
    assert.match(errs([{ time: 1, action: 'color', value: 'rot' }])[0], /Farbton/);
    assert.equal(errs([{ time: 1, action: 'color', value: 315 }]).length, 0);
    assert.match(validateShowFile({ ...base, cues: [{ time: 0, action: 'drop' }] }, { duration: 140 }).errors[0], /lang/);
    const many = validateShowFile({ ...base, cues: [{ time: 0, action: 'pattern', value: 'fan' }, { time: 1, action: 'strobe', beats: 64 }] }, {});
    assert.ok(many.warnings.some(w => /Strobo/.test(w)));
    assert.throws(() => parseShowFile({ cues: [] }), /keine LaserRave-Show-Datei/);
    assert.throws(() => parseShowFile('{nope'), /JSON/);
});

test('songMatches compares by length, tolerates a renamed file', () => {
    const s = { name: 'Track.mp3', duration: 200 };
    assert.equal(songMatches(s, { name: 'track.wav', duration: 200.3 }).ok, true);
    assert.equal(songMatches(s, { name: 'other.mp3', duration: 200 }).sameName, false);
    assert.equal(songMatches(s, { name: 'Track.mp3', duration: 180 }).ok, false);
});

test('placeDrops moves a nearby part boundary or splits a part', async () => {
    const { placeDrops } = await import('../src/ShowStore.js');
    const secs = () => [
        { startTime: 0, endTime: 30, type: 'intro' },
        { startTime: 30, endTime: 61, type: 'strophe' },
        { startTime: 61, endTime: 100, type: 'strophe' },
    ];
    const a = placeDrops(secs(), [62.5]);
    assert.equal(a.length, 3);
    assert.equal(a[2].startTime, 62.5);
    assert.equal(a[1].endTime, 62.5);
    assert.ok(a[2].isDropStart && a[2].type === 'drop');
    const b = placeDrops(secs(), [80]);
    assert.equal(b.length, 4);
    assert.equal(b[3].startTime, 80);
    assert.equal(b[2].endTime, 80);
    assert.equal(b.filter(s => s.isDropStart).length, 1);
});

test('files of every version load: bare cue lists, version 1, newer than the app', () => {
    const cues = [{ time: 0, action: 'pattern', value: 'fan' }, { time: 10, action: 'pyro', value: '2' }];
    const list = parseShowFile(JSON.stringify(cues), { patternNames: ALL_PATTERN_NAMES, duration: 100, name: 'a.mp3' });
    assert.equal(list.show.cues.length, 2);
    assert.equal(list.song.duration, 100);
    const old = parseShowFile({ cues, song: { name: 'a.mp3', duration: 50 } });
    assert.equal(old.song.duration, 50);
    const v1 = { format: SHOW_FORMAT, version: 1, song: { name: 'a.mp3', duration: 100, bpm: 120 }, cues };
    assert.equal(parseShowFile(v1).warnings.length, 0);
    assert.equal(v1.version, 1, 'the file itself is not changed');
    const next = parseShowFile({ ...v1, version: 9, cues: [...cues, { time: 20, action: 'hologramm' }, { time: 30, action: 'pattern', value: 'zukunft' }] }, { patternNames: ALL_PATTERN_NAMES });
    assert.equal(next.show.cues.length, 3);
    assert.equal(next.show.cues[2].value, 'auto');
    assert.match(next.warnings.join(' '), /neueren App-Version.*1 unbekannte.*zukunft/);
    assert.equal(buildShowFile({ song: { name: 'a', duration: 9 }, cues }).version, 2);
});
