import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRules, DEFAULT_LYRIC_RULES, lyricEvents, parseRules, songLyricEvents, timedWords, withLyricCues, wordMatches } from '../src/LyricTriggers.js';
import { fireworksTimeline, withLyrics } from '../src/EffectTimeline.js';
import { cueStateAt } from '../src/Cues.js';

const beats = Array.from({ length: 200 }, (_, i) => ({ time: i * 0.5 }));
const line = (a, b, text) => ({ timestamp: [a, b], text });

test('a word fires at the moment it is sung, on the beat', () => {
    const e = lyricEvents([line(10, 14, 'We are on Fire!')], DEFAULT_LYRIC_RULES, beats);
    assert.equal(e.length, 1);
    assert.equal(e[0].effect, 'pyro');
    assert.ok(e[0].t >= 12 && e[0].t <= 13.5 && e[0].t % 0.5 === 0);
    const w = timedWords(line(0, 4, 'one two'));
    assert.deepEqual(w.map(x => x.word), ['one', 'two']);
});

test('word forms count, longer other words do not', () => {
    assert.ok(wordMatches('burning', 'burn') && wordMatches('sterne', 'stern') && wordMatches('skies', 'skies'));
    assert.ok(!wordMatches('firewall', 'fire') && !wordMatches('darkroom', 'dark'));
});

test('no salvo when a word is repeated, several words in a row work', () => {
    const e = lyricEvents([line(0, 2, 'fire fire fire'), line(3, 4, 'fire'), line(9, 10, 'fire')], DEFAULT_LYRIC_RULES, beats);
    assert.equal(e.length, 2);
    const up = lyricEvents([line(0, 2, 'put your hands up'), line(20, 22, 'hands down')], [{ words: 'hands up', effect: 'co2' }], beats);
    assert.equal(up.length, 1);
});

test('rules from storage are checked', () => {
    assert.deepEqual(parseRules(''), DEFAULT_LYRIC_RULES);
    assert.deepEqual(parseRules('kaputt'), DEFAULT_LYRIC_RULES);
    assert.deepEqual(cleanRules([{ words: 'a', effect: 'bomb' }, { words: 'x', effect: 'co2', y: 1 }, null]), [{ words: 'x', effect: 'co2' }]);
});

test('events join the shots of the song', () => {
    const map = { bpm: 120, beats, cues: [{ time: 50, action: 'blackout', beats: 4 }], sections: [], songLyrics: [line(10, 11, 'fire'), line(30, 31, 'sky'), line(40, 41, 'darkness')] };
    assert.equal(songLyricEvents(map, { lyricEffects: false }).length, 0);
    const cfg = { lyricEffects: true, lyricRules: '' }, ev = songLyricEvents(map, cfg);
    assert.equal(ev, songLyricEvents(map, cfg), 'same list while nothing changes');
    assert.equal(withLyrics([{ t: 10.2 }], ev, 'pyro', {}).length, 1, 'nothing twice');
    assert.equal(withLyrics([], ev, 'pyro', { dur: 1 })[0].dur, 1);
    assert.ok(fireworksTimeline(map, { lyrics: ev }).some(r => Math.abs(r.burst - 30) < 0.01));
    const cues = withLyricCues(map.cues, ev);
    assert.equal(cues, withLyricCues(map.cues, ev));
    assert.ok(cueStateAt(cues, 40.2).blackout && cueStateAt(cues, 50.2).blackout && !cueStateAt(cues, 45).blackout);
    assert.equal(withLyricCues(map.cues, []), map.cues);
});
