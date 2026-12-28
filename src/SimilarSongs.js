// ── Similar songs from Last.fm (optional, needs a free API key) ──────────────
// The built-in list (src/MusicCatalog.js) is short; Last.fm knows what people
// play next to almost any song. Key: https://www.last.fm/api/account/create
// Call: track.getSimilar, https://www.last.fm/api/show/track.getSimilar

export const LASTFM_KEY = 'laserrave.lastfm.v1';
export const validLastfmKey = k => /^[0-9a-f]{32}$/i.test(String(k || '').trim());

const ERRORS = {
    6: 'Last.fm kennt diesen Song nicht.',
    10: 'Last.fm kennt diesen API-Key nicht. Bitte noch einmal kopieren.',
    26: 'Last.fm hat diesen API-Key gesperrt.',
    29: 'Zu viele Anfragen an Last.fm. Kurz warten.',
};

/** Up to `limit` songs people also listen to: [{ artist, title, url, match 0..1 }]. */
export async function similarSongs({ artist, title }, key, { limit = 20, fetch = (...a) => globalThis.fetch(...a) } = {}) {
    const q = new URLSearchParams({ method: 'track.getsimilar', artist, track: title, autocorrect: 1, limit, api_key: key, format: 'json' });
    let data;
    try { data = await (await fetch(`https://ws.audioscrobbler.com/2.0/?${q}`)).json(); }
    catch (e) { throw new Error('Last.fm ist nicht erreichbar. Internetverbindung prüfen.'); }
    if (data.error) throw new Error(ERRORS[data.error] || `Last.fm meldet: ${data.message || data.error}`);
    const list = (data.similartracks && data.similartracks.track) || [];
    return (Array.isArray(list) ? list : [list])
        .filter(t => t && t.name && t.artist)
        .map(t => ({ artist: t.artist.name || '', title: t.name, url: /^https?:\/\/www\.last\.fm\//.test(t.url) ? t.url : '', match: Math.max(0, Math.min(1, +t.match || 0)) }));
}
