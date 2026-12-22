// Drop check, video export options, cue editing, playlist memory, tidy panels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { barLevels, judgeDrop, refineDrops } from '../src/DropDetect.js';
import { EXPORT_SIZES, exportRange, exportFov, sliceAudio, pickContainer, exportFileName } from '../src/VideoExport.js';
import { makeCue, updateCue, formatCueTime, parseCueTime } from '../src/Cues.js';
import { songsToRelease, releaseSongs } from '../src/PlaylistMemory.js';
import { sanitizeTimeline, timelineHeight, DEFAULT_HEIGHTS } from '../src/TimelineLayout.js';
import { startsOpen } from '../src/UiShell.js';
import { setSky, SET_SKY_START, createFlashGuard } from '../src/ShowExtras.js';
import { partLook, DROP_GAIN } from '../src/LaserDynamics.js';

const BAR = 2, HOP = 0.1; // 120 BPM

/** Song map from [type, bars, bass level, loudness, isDropStart] parts. */
function song(parts) {
    const beats = [], kickMap = [], bassMap = [], energyMap = [], sections = [];
    let bar = 0;
    for (const [type, bars, low, energy, isDropStart = false] of parts) {
        const startTime = bar * BAR, endTime = (bar + bars) * BAR;
        sections.push({ type, isDropStart, startTime, endTime, startFrame: startTime / HOP, endFrame: endTime / HOP, avgEnergy: energy });
        for (let i = 0; i < bars * 4; i++) beats.push({ time: startTime + i * BAR / 4, isDownbeat: i % 4 === 0 });
        for (let i = 0; i < bars * BAR / HOP; i++) { kickMap.push(low); bassMap.push(low); energyMap.push(energy); }
        bar += bars;
    }
    return { map: { beats, kickMap, bassMap, energyMap, hopSec: HOP }, sections };
}
const dropStarts = s => s.filter(x => x.isDropStart).map(x => x.startTime);

test('drop check: a real drop stays, a verse with a little bass is no drop', () => {
    const { map, sections } = song([['intro', 8, 0.1, 0.3], ['drop', 8, 0.35, 0.4, true], ['strophe', 8, 0.15, 0.4], ['drop', 16, 0.9, 0.9, true], ['outro', 8, 0.1, 0.2]]);
    refineDrops(sections, map);
    assert.deepEqual(dropStarts(sections), [48]);
    assert.notEqual(sections[1].type, 'drop');
    assert.equal(sections[2].type, 'buildup');
});

test('drop check: the second half of a running drop does not start a new one', () => {
    const { map, sections } = song([['intro', 8, 0.1, 0.3], ['drop', 8, 0.9, 0.9, true], ['strophe', 2, 0.85, 0.85], ['drop', 6, 0.9, 0.9, true], ['outro', 8, 0.1, 0.2]]);
    refineDrops(sections, map);
    assert.deepEqual(dropStarts(sections), [16]);
    assert.equal(sections[2].type, 'drop');
});

test('drop check: short songs and songs where nothing would remain are left alone', () => {
    const short = song([['intro', 2, 0.1, 0.2], ['drop', 4, 0.9, 0.9, true]]);
    assert.equal(barLevels(short.map), null);
    assert.deepEqual(dropStarts(refineDrops(short.sections, short.map)), [4]);
    const flat = song([['strophe', 12, 0.5, 0.5], ['drop', 12, 0.5, 0.5, true]]);
    assert.equal(judgeDrop(barLevels(flat.map), 24).hit, false);
    assert.deepEqual(dropStarts(refineDrops(flat.sections, flat.map)), [24]);
});

test('video export: "nur der Drop" is a 30 s clip inside the song, with the build-up', () => {
    assert.deepEqual(exportRange('song', 200, 60), { start: 0, end: 200 });
    assert.deepEqual(exportRange('drop', 200, 60), { start: 52, end: 82 });
    assert.deepEqual(exportRange('drop', 200, 3), { start: 0, end: 30 });
    assert.deepEqual(exportRange('drop', 200, 195), { start: 170, end: 200 });
    assert.deepEqual(exportRange('drop', 20, 10), { start: 0, end: 20 });
    assert.deepEqual(exportRange('drop', 200, null), { start: 0, end: 30 });
});

test('video export: sizes are even, portrait is 9:16 and opens the view', () => {
    for (const s of Object.values(EXPORT_SIZES)) assert.ok(s.width % 2 === 0 && s.height % 2 === 0);
    assert.equal(EXPORT_SIZES.portrait.width / EXPORT_SIZES.portrait.height, 9 / 16);
    assert.equal(exportFov(55, 16 / 9), 55);
    const tall = exportFov(55, 9 / 16);
    assert.ok(tall > 80 && tall <= 95, String(tall));
});

test('video export: the clip gets its own sound, faded at the cut edges', () => {
    const make = (ch, length, sampleRate) => {
        const d = Array.from({ length: ch }, () => new Float32Array(length));
        return { numberOfChannels: ch, length, sampleRate, getChannelData: c => d[c] };
    };
    const src = make(2, 5000, 1000);
    for (const c of [0, 1]) src.getChannelData(c).fill(1);
    const cut = sliceAudio(src, 1, 3, make);
    assert.equal(cut.length, 2000);
    const d = cut.getChannelData(1);
    assert.equal(d[0], 0); assert.equal(d[1000], 1); assert.equal(d[1999], 0);
    assert.equal(sliceAudio(src, 0, 5, make).getChannelData(0)[0], 1); // whole song: untouched
});

test('video export: MP4 first, WebM when the device has no H.264, null without any codec', async () => {
    const size = { width: 1920, height: 1080, fps: 60 };
    assert.deepEqual(await pickContainer(async () => true, 'mp4', size), { type: 'mp4', codec: 'avc' });
    assert.deepEqual(await pickContainer(async c => c !== 'avc', 'mp4', size), { type: 'webm', codec: 'vp9' });
    assert.deepEqual(await pickContainer(async c => c === 'avc', 'webm', size), { type: 'mp4', codec: 'avc' });
    assert.equal(await pickContainer(async () => { throw new Error('no'); }, 'mp4', size), null);
});

test('video export: file name is safe on Windows', () => {
    assert.equal(exportFileName('AC/DC: Live?.mp3', { size: 'portrait', range: 'drop' }), 'AC DC Live - Lasershow Drop hochformat.mp4');
    assert.equal(exportFileName('', { ext: 'webm' }), 'LaserRave - Lasershow 4k.webm');
});

test('cues: change one, the list stays sorted and the others untouched', () => {
    const a = makeCue(1, 'pattern', 'x'), b = makeCue(5, 'color', 'rot');
    const next = updateCue([a, b], a.id, { time: 9, id: 'evil' });
    assert.deepEqual(next.map(c => c.id), [b.id, a.id]);
    assert.equal(next[1].time, 9);
    assert.equal(a.time, 1);
});

test('cues: times can be typed as 1:23.4, 1:23,4 or 83.4', () => {
    for (const t of ['1:23.4', '1:23,4', ' 83.4 ']) assert.ok(Math.abs(parseCueTime(t) - 83.4) < 1e-9, t);
    for (const t of ['', 'abc', '1:75', '-3', null]) assert.equal(parseCueTime(t), null);
    assert.equal(formatCueTime(83.45, 2), '1:23.45');
    assert.equal(formatCueTime(59.99), '1:00.0');
    assert.equal(parseCueTime(formatCueTime(83.45, 2)), 83.45);
});

test('playlist: only the songs around the current one stay decoded', () => {
    const list = Array.from({ length: 6 }, (_, i) => ({ name: i, file: {}, audioBuffer: { duration: 100 + i }, songMap: { i } }));
    list[3].file = null;       // cannot be read again
    list[4]._preparing = true; // just being decoded
    assert.deepEqual(songsToRelease(list, 0).map(x => x.name), [2]);
    assert.equal(releaseSongs(list, 0), 1);
    assert.equal(list[2].audioBuffer, null);
    assert.equal(list[2].duration, 102);
    assert.deepEqual(list[2].songMap, { i: 2 });
    assert.deepEqual(songsToRelease(list.slice(0, 3), 0), []);
});

test('timeline: small live, bigger in the studio, never over 60 % of the window', () => {
    const s = sanitizeTimeline(null);
    assert.equal(timelineHeight(s, 'live', 768), DEFAULT_HEIGHTS.live);
    assert.equal(timelineHeight(s, 'studio', 768), DEFAULT_HEIGHTS.studio);
    assert.equal(timelineHeight({ ...s, folded: true }, 'live', 768), null);
    assert.equal(timelineHeight(sanitizeTimeline({ studio: 5000 }), 'studio', 700), 420);
    assert.equal(sanitizeTimeline({ live: 'x', folded: 'ja' }).folded, false);
});

test('panels: only lasers and the cue list start open', () => {
    assert.ok(startsOpen('Laser'));
    assert.ok(startsOpen('Cue-Liste (Show programmieren)'));
    assert.ok(!startsOpen('Pyrotechnik'));
    assert.ok(!startsOpen('Laser & Musik'));
});

test('look: dark sky from the first song on, drop brighter than every other part', () => {
    assert.equal(setSky(0), SET_SKY_START);
    assert.equal(setSky(1), 1);
    assert.ok(SET_SKY_START >= 0.5);
    const gain = o => partLook(o).gain;
    for (const o of [{ sectionType: 'intro' }, { sectionType: 'strophe', energy: 1 }, { sectionType: 'buildup', buildUp: 1 }]) assert.ok(gain({ sectionType: 'drop' }) > gain(o) * 1.3);
    assert.equal(gain({ sectionType: 'drop' }), DROP_GAIN);
});

test('flash guard: works again right after jumping back in the song', () => {
    const g = createFlashGuard(3);
    assert.ok(g.allow(100));
    assert.ok(!g.allow(100.1));
    assert.ok(g.allow(20));
});
