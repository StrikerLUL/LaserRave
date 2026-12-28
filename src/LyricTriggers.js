// ── Lyrics fire effects ──────────────────────────────────────────────────────
// Plain logic: words of the song text (KI-Songtext, src/LyricsText.js) start an
// effect at the moment they are sung, e.g. "fire" → flames and fireworks. The
// events go into the same timelines as the cues (src/EffectTimeline.js), so
// they also work in the video export.
// UI: src/features/lyricEffects.js

import { normalizeText } from './LyricsText.js';

/** What a word can do → label. */
export const LYRIC_EFFECTS = {
    pyro: 'Flammen',
    fireworks: 'Feuerwerk',
    co2: 'CO₂',
    confetti: 'Konfetti',
    strobe: 'Strobo',
    blackout: 'Blackout',
};

/** Seconds until the same effect may be fired by a word again. */
const REST = { pyro: 4, fireworks: 14, co2: 6, confetti: 20, strobe: 10, blackout: 12 };

export const DEFAULT_LYRIC_RULES = [
    { words: 'fire, burn, flame, feuer, brenn, flamme', effect: 'pyro' },
    { words: 'firework, sky, skies, star, himmel, stern, heaven', effect: 'fireworks' },
    { words: 'jump, spring, blow, explode', effect: 'co2' },
    { words: 'celebrate, party, love, liebe, feier', effect: 'confetti' },
    { words: 'lightning, thunder, blitz, donner', effect: 'strobe' },
    { words: 'dark, darkness, dunkel, silence, stille', effect: 'blackout' },
];

/** Checks a rule list (from storage or a file). */
export function cleanRules(data) {
    if (!Array.isArray(data)) return DEFAULT_LYRIC_RULES.map(r => ({ ...r }));
    return data.filter(r => r && typeof r.words === 'string' && Object.hasOwn(LYRIC_EFFECTS, r.effect))
        .slice(0, 24).map(r => ({ words: r.words.slice(0, 200), effect: r.effect }));
}

export function parseRules(text) {
    if (!text) return cleanRules(null);
    try { return cleanRules(JSON.parse(text)); } catch (_) { return cleanRules(null); }
}

const wordList = s => String(s).split(/[,;]/).map(normalizeText).filter(Boolean);

/** Endings a sung word may have after a rule word: burn → burning, stern → sterne. */
const ENDING = /^(s|es|e|en|er|em|n|t|st|ed|d|ing|in|y)?$/;

/** Does the sung word belong to a rule word? */
export function wordMatches(sung, rule) {
    if (sung === rule) return true;
    return rule.length >= 3 && sung.startsWith(rule) && ENDING.test(sung.slice(rule.length));
}

/** Words of a line with the time each is sung (spread over the line by length). */
export function timedWords(line) {
    const [start, stop] = line.timestamp, words = String(line.text || '').split(/\s+/).filter(Boolean);
    const total = words.reduce((s, w) => s + w.length + 1, 0) || 1;
    const end = Number.isFinite(stop) && stop > start ? stop : start + words.length * 0.4;
    let n = 0;
    return words.map(w => { const t = start + (end - start) * n / total; n += w.length + 1; return { word: normalizeText(w), t }; });
}

/**
 * Effects that the lyrics fire: [{ t, effect, word }] sorted by time.
 * Recognised lines are only roughly timed, so each hit lands on the nearest beat.
 */
export function lyricEvents(lyrics, rules, beats = []) {
    if (!Array.isArray(lyrics) || !lyrics.length) return [];
    const list = (rules || []).map(r => ({ effect: r.effect, words: wordList(r.words) })).filter(r => r.words.length);
    const last = {}, out = [];
    let b = 0;
    for (const line of lyrics) {
        if (!line || !Array.isArray(line.timestamp)) continue;
        const words = timedWords(line);
        words.forEach(({ word, t }, i) => {
            for (const r of list) {
                // a rule may hold several words in a row: "hands up"
                const hit = r.words.some(w => {
                    const parts = w.split(' ');
                    return parts.every((p, k) => words[i + k] && wordMatches(words[i + k].word, p));
                });
                if (!hit || t - (last[r.effect] ?? -Infinity) < REST[r.effect]) continue;
                last[r.effect] = t;
                while (b + 1 < beats.length && beats[b + 1].time <= t) b++;
                while (b > 0 && beats[b].time > t) b--;
                let at = t;
                if (beats.length) {
                    const near = b + 1 < beats.length && beats[b + 1].time - t < t - beats[b].time ? beats[b + 1].time : beats[b].time;
                    if (Math.abs(near - t) < 0.6) at = near;
                }
                out.push({ t: at, effect: r.effect, word });
            }
        });
    }
    return out.sort((x, y) => x.t - y.t);
}

// Events of the current song, made again when its lyrics, grid or the rules change.
const cache = new WeakMap();

/** Events of a song map with the settings in CFG (empty when switched off). */
export function songLyricEvents(map, cfg) {
    if (!map || !cfg.lyricEffects || !Array.isArray(map.songLyrics) || !map.songLyrics.length) return NONE;
    const c = cache.get(map);
    if (c && c.lyrics === map.songLyrics && c.beats === map.beats && c.rules === cfg.lyricRules) return c.events;
    const events = lyricEvents(map.songLyrics, parseRules(cfg.lyricRules), map.beats || []);
    cache.set(map, { lyrics: map.songLyrics, beats: map.beats, rules: cfg.lyricRules, events });
    return events;
}
const NONE = [];

const merged = new WeakMap();
/** The cue list plus the blackout and strobe hits of the lyrics (same array until something changes). */
export function withLyricCues(cues, events) {
    const own = events.filter(e => e.effect === 'blackout' || e.effect === 'strobe');
    if (!own.length) return cues;
    const key = cues || events, c = merged.get(key);
    if (c && c.events === events && c.n === (cues ? cues.length : 0)) return c.list;
    const list = [...(cues || []), ...own.map((e, i) => ({ id: 'lyric' + i, time: e.t, action: e.effect, value: null, beats: e.effect === 'blackout' ? 2 : 4 }))]
        .sort((a, b) => a.time - b.time);
    merged.set(key, { events, n: cues ? cues.length : 0, list });
    return list;
}
