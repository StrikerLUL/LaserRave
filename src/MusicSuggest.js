// ── Song names, matching and suggestions (pure, no DOM, no network) ──────────
// parseSongName  "01 - Avicii - Levels (Original Mix).mp3" → artist + title
// sameSong       is this file the song from the Spotify list / suggestion?
// suggestSongs   songs from src/MusicCatalog.js that fit the current one
// serviceLink    search link for a streaming service
// Used by src/features/musicFinder.js, src/LocalLibrary.js.

import { CATALOG } from './MusicCatalog.js';
import { guessGenre } from './ShowGenres.js';
import { bpmDistance } from './ShowExtras.js';

export const MOODS = {
    euphorisch: 'Euphorisch',
    hart: 'Hart',
    duester: 'Düster',
    entspannt: 'Entspannt',
};

// A different version of a song needs a different show, so these words must agree.
const VERSION_WORDS = ['remix', 'rmx', 'bootleg', 'mashup', 'live', 'acoustic', 'akustik', 'instrumental', 'karaoke', 'nightcore', 'slowed', 'sped', 'cover', 'vip', 'rework', 'flip'];
// Words that say nothing about which song it is.
const NOISE = new Set(['official', 'offizielles', 'video', 'videoclip', 'music', 'musikvideo', 'audio', 'lyric', 'lyrics', 'visualizer', 'hd', 'hq', '4k', '1080p',
    'original', 'mix', 'edit', 'radio', 'extended', 'version', 'remaster', 'remastered', 'explicit', 'clean', 'full', 'mp3', 'wav', 'free', 'download', 'the', 'with']);

/** Lower case words without accents, apostrophes and punctuation. */
export function words(s) {
    return String(s == null ? '' : s)
        .toLowerCase()
        .replace(/ß/g, 'ss').replace(/[λ/\\]+/g, ' ')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/['’`´]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim().split(' ').filter(Boolean);
}
const core = list => {
    const out = list.filter(w => !NOISE.has(w) && !VERSION_WORDS.includes(w));
    return out.length ? out : list; // a title like "The Mix" stays
};
/** "live" in the plain title ("Live Your Life") is no version, only in brackets or after a dash. */
const versionsIn = s => words(s).filter(w => VERSION_WORDS.includes(w)).map(w => (w === 'rmx' ? 'remix' : w === 'akustik' ? 'acoustic' : w));

/** "… Official 4K Video" at the end of a file name */
const TAIL = /\s+(?:official|offizielles)(?:\s+(?:4k|hd|hq|music|musikvideo|lyrics?|video|audio|visualizer|version))*\s*$/i;
const FEAT = /\s*[([]?\b(?:feat|ft|featuring)\b\.?\s.*$/i;

/** Splits a title into its core and what stands in brackets or after " - ". */
function splitTitle(raw) {
    const extras = [];
    let t = String(raw || '').replace(/[([]([^)\]]*)[)\]]/g, (_, inner) => { extras.push(inner); return ' '; });
    const dash = t.search(/\s[-–—]\s/);
    if (dash > 0) { extras.push(t.slice(dash)); t = t.slice(0, dash); }
    t = t.replace(FEAT, '').replace(TAIL, '').replace(/\s+/g, ' ').trim();
    const last = words(t).pop();
    if (last && VERSION_WORDS.includes(last) && last !== 'live' && words(t).length > 1) extras.push(last); // "Zombie Remix"
    return { title: t || String(raw || '').trim(), versions: [...new Set(extras.flatMap(versionsIn))].sort(), extras };
}

/** Artist, title and version from a file name (or "Artist - Title"). */
export function parseSongName(name) {
    let s = String(name || '')
        .replace(/\.(mp3|wav|flac|ogg|opus|m4a|aac|aiff?|webm|mp4|wma)$/i, '')
        .replace(/_/g, ' ')
        .replace(/\s+/g, ' ').trim();
    s = s.replace(/^\d{1,3}(?:\s*[-.)]\s*|\s+(?=\S+.*\s[-–—]\s))/, ''); // track number
    const m = s.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    const artist = m ? m[1].replace(FEAT, '').trim() : '';
    return { artist, ...splitTitle(m ? m[2] : s), full: s };
}

/** The single artists of "A, B & C feat. D". */
export function artistList(artist) {
    return (Array.isArray(artist) ? artist : String(artist || '').split(/\s*(?:,|&|\bfeat\b\.?|\bft\b\.?|\bx\b|\bvs\b\.?|Λ)\s*/i)).filter(a => words(a).length);
}

const containsAll = (all, part) => part.length > 0 && part.every(w => all.includes(w));

/**
 * Is `file` (from parseSongName) the song {artist, title}? The title must be
 * the same, one of the artists must fit (when the file names one), and a
 * remix never matches the original.
 */
export function sameSong(file, song) {
    const want = splitTitle(song.title);
    if (want.versions.join() !== file.versions.join()) return false;
    const title = core(words(want.title)), artists = artistList(song.artist).map(a => words(a).filter((w, i, all) => w !== 'the' || all.length === 1));
    const eq = (a, b) => a.length === b.length && containsAll(a, b);
    const hasArtist = text => artists.some(a => containsAll(text, a));
    const fileTitle = core(words(file.title));
    if (file.artist) {
        if (eq(fileTitle, title)) return hasArtist(words(file.artist + ' ' + file.extras.join(' ')));
        // "Levels - Avicii.mp3"
        return eq(core(words(file.artist)), title) && hasArtist(words(file.title));
    }
    // no " - " in the name: "avicii levels.mp3" or only "Levels.mp3"
    if (eq(fileTitle, title)) return true;
    return artists.some(a => containsAll(fileTitle, a) && eq(fileTitle.filter(w => !a.includes(w) || title.includes(w)), title));
}

/** Catalog entry of a song name, or null. */
export function findInCatalog(name, catalog = CATALOG) {
    const file = parseSongName(name);
    return (file.artist && catalog.find(c => sameSong(file, c))) || null;
}

/** What the suggestions start from: tempo, genre and mood of the current song. */
export function songSeed({ name = '', bpm = 0, genre = 'auto' } = {}) {
    const known = findInCatalog(name);
    const b = +bpm > 0 ? +bpm : known ? known.bpm : 0;
    return {
        name, bpm: b,
        genre: genre && genre !== 'auto' ? genre : known ? known.genre : b ? guessGenre(b) : '',
        mood: known ? known.mood : '',
    };
}

/** Lower = fits better. */
export function suggestionCost(song, seed) {
    let c = 0;
    if (seed.bpm) c += Math.min(6, bpmDistance(song.bpm, seed.bpm) / 3);
    if (seed.genre && song.genre !== seed.genre) c += 3;
    if (seed.mood && song.mood !== seed.mood) c += 1.5;
    return c;
}

/** Why a song is suggested, in one short line. */
export function suggestionReason(song, seed) {
    if (!seed.bpm) return MOODS[song.mood];
    const d = bpmDistance(song.bpm, seed.bpm);
    const half = d < Math.abs(song.bpm - seed.bpm);
    const tempo = d <= 1.5 ? 'gleiches Tempo' : d <= 4 ? 'ähnliches Tempo' : song.bpm > seed.bpm ? 'schneller' : 'langsamer';
    return `${tempo}${half ? ' (halb/doppelt)' : ''} · ${MOODS[song.mood]}`;
}

/**
 * Songs that fit. `genre` and `mood` are hard filters ('' = all), `exclude`
 * are names that are already in the playlist, `turn` pages on ("Andere
 * zeigen"). At most one song per artist on a page while there is choice.
 */
export function suggestSongs(seed = {}, { genre = '', mood = '', exclude = [], count = 8, turn = 0, catalog = CATALOG } = {}) {
    const taken = exclude.map(parseSongName);
    let pool = catalog
        .filter(s => (!genre || s.genre === genre) && (!mood || s.mood === mood) && !taken.some(f => sameSong(f, s)))
        .map((s, i) => ({ s, i, cost: suggestionCost(s, seed) }))
        .sort((a, b) => a.cost - b.cost || a.i - b.i);
    if (!pool.length) return [];
    if (!seed.bpm && !seed.genre && !genre) pool = spread(pool); // nothing to go by: a mix of all genres
    const pages = [];
    while (pool.length) {
        const page = [], artists = new Set(), rest = [];
        for (const p of pool) {
            if (page.length < count && !artists.has(p.s.artist)) { page.push(p); artists.add(p.s.artist); } else rest.push(p);
        }
        while (page.length < count && rest.length) page.push(rest.shift());
        pages.push(page);
        pool = rest;
    }
    return pages[((turn % pages.length) + pages.length) % pages.length].map(({ s }) => ({ ...s, reason: suggestionReason(s, seed) }));
}

function spread(pool) {
    const by = new Map();
    for (const p of pool) by.set(p.s.genre, [...(by.get(p.s.genre) || []), p]);
    const out = [];
    for (let i = 0; out.length < pool.length; i++) for (const list of by.values()) if (list[i]) out.push(list[i]);
    return out;
}

// ── Links to streaming services (a normal search page, no account needed) ────
export const SERVICES = {
    spotify: ['Spotify', q => `https://open.spotify.com/search/${q}`],
    youtube: ['YouTube', q => `https://www.youtube.com/results?search_query=${q}`],
    ytmusic: ['YouTube Music', q => `https://music.youtube.com/search?q=${q}`],
    soundcloud: ['SoundCloud', q => `https://soundcloud.com/search?q=${q}`],
    apple: ['Apple Music', q => `https://music.apple.com/de/search?term=${q}`],
    deezer: ['Deezer', q => `https://www.deezer.com/search/${q}`],
};
export function serviceLink(service, song) {
    const [, url] = SERVICES[service] || SERVICES.spotify;
    return url(encodeURIComponent(`${artistList(song.artist).join(' ')} ${song.title}`.trim()));
}
