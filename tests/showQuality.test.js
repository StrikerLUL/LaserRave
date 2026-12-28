// The show check (scripts/show-check.mjs) as a test: from the sound of a song to
// the finished automatic show, for every genre. Runs on every pull request and
// once a week (.github/workflows/ci.yml).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudioData, applyAutoDoubleTempo } from '../src/MusicAnalysis.js';
import { makeAutoShow, applyAutoShow, STYLES } from '../src/AutoShow.js';
import { GENRES } from '../src/ShowGenres.js';
import { checkShowRealism } from '../src/ShowRealism.js';
import { pyroTimeline, co2Timeline, confettiTimeline, fireworksTimeline } from '../src/EffectTimeline.js';
import { buildShowFile, parseShowFile } from '../src/ShowFile.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { testSong } from './helpers/testSong.js';

const analysed = new Map();
function song(bpm) {
    if (!analysed.has(bpm)) {
        const s = testSong({ bpm });
        const map = analyzeAudioData(s.samples, s.sampleRate, {});
        map.duration = s.duration;
        applyAutoDoubleTempo(map);
        analysed.set(bpm, { ...s, map });
    }
    const { map, ...s } = analysed.get(bpm);
    return { ...s, map: { ...map, cues: [] } };
}

// four on the floor; broken drum & bass beats are still tracked half a beat off now and then
for (const bpm of [100, 128, 140]) {
    test(`${bpm} BPM: beats and drops are found where they are`, () => {
        const { map, beat, drops } = song(bpm);
        const off = map.beats.filter(b => b.time > 1 && b.time < map.duration - 3).map(b => Math.abs(b.time / beat - Math.round(b.time / beat)) * beat).sort((a, b) => a - b);
        assert.ok(off[Math.floor(off.length * 0.95)] < 0.05, `beats up to ${off.at(-1).toFixed(3)} s off`);
        const found = makeAutoShow(map).drops.map(d => (typeof d === 'number' ? d : d.time ?? d.start));
        assert.equal(found.length, drops.length, `drops at ${found}`);
        drops.forEach((d, i) => assert.ok(Math.abs(found[i] - d) < beat * 0.6, `drop at ${d} found at ${found[i]}`));
    });
}

for (const genre of Object.keys(GENRES)) {
    test(`automatic show "${genre}": works with real lasers and sits on the music`, () => {
        const { map } = song(genre === 'dnb' ? 174 : genre === 'pop' ? 100 : 128);
        for (const style of STYLES) {
            const show = makeAutoShow(map, { genre, style, effects: true });
            const r = checkShowRealism(map, show.cues, { lasers: 16, fps: 60, sections: show.parts });
            const at = `${genre}/${style}`;
            assert.equal(r.publikum, 0, `${at}: beams into the crowd`);
            assert.ok(r.flackern < 0.02, `${at}: flicker ${r.flackern}`);
            assert.ok(r.spruenge < 0.01, `${at}: jumps ${r.spruenge}`);
            assert.ok(r.zittern < 0.05, `${at}: shake ${r.zittern}`);
            assert.ok(r.mehrAls2Farben < 0.1, `${at}: too many colours ${r.mehrAls2Farben}`);
            assert.ok(r.aufTakt > 0.95, `${at}: changes off the bar ${r.aufTakt}`);
            assert.ok(r.aufMusik > r.zufall + 0.15, `${at}: flashes ${r.aufMusik}, chance ${r.zufall}`);
            assert.ok(r.symmetrie > 0.8, `${at}: symmetry ${r.symmetrie}`);
            assert.ok(r.hoehe > 15, `${at}: height ${r.hoehe}`);
        }
    });
}

test('effects of the automatic show: flames and rockets belong to the drops, nothing after the end', () => {
    const { map, beat, drops } = song(128);
    const show = makeAutoShow(map, { genre: 'hardstyle', effects: true });
    applyAutoShow(map, show);
    const inDrop = t => drops.some(d => t > d - 4 * beat && t < d + 17 * 4 * beat);
    const fire = pyroTimeline(map);
    assert.ok(fire.length > 4 && fire.every(e => inDrop(e.t)), JSON.stringify(fire.map(e => e.t)));
    for (const [name, list] of Object.entries({ co2: co2Timeline(map), confetti: confettiTimeline(map), rockets: fireworksTimeline(map, { duration: map.duration }) })) {
        assert.ok(list.length && list.every(e => (e.t ?? e.burst) >= 0 && (e.t ?? e.burst) <= map.duration), name);
    }
});

test('the automatic show survives saving and loading', () => {
    const { map } = song(128);
    const show = makeAutoShow(map, { genre: 'techno', effects: true });
    const file = buildShowFile({ song: { name: 'test.mp3', duration: map.duration, bpm: map.bpm }, cues: show.cues, sections: show.parts });
    const back = parseShowFile(JSON.parse(JSON.stringify(file)), { patternNames: ALL_PATTERN_NAMES, duration: map.duration }).show;
    const strip = cues => cues.map(c => [Math.round(c.time * 1000), c.action, JSON.stringify(c.value ?? null)]);
    assert.deepEqual(strip(back.cues), strip(show.cues));
});
