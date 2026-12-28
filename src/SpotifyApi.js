// ── Spotify Web API: the few calls LaserRave needs ───────────────────────────
// Only what a new "Personal" app may use (changelogs Feb/Dec 2026): search (10
// per page), own playlists, liked songs, top songs, create a playlist. Tempo
// and beat data (audio-features / audio-analysis) and recommendations are
// closed for new apps, and Spotify's rules forbid lights synchronised to a
// Spotify stream, so nothing here plays or analyses music.

const API = 'https://api.spotify.com/v1';

/** A Spotify track as { id, uri, artist, artists, title, album, cover, url, seconds }; null for podcasts and gaps. */
export function toSong(t) {
    if (!t || t.type === 'episode' || !t.name) return null;
    const images = (t.album && t.album.images) || [];
    const artists = (t.artists || []).map(a => a.name).filter(Boolean);
    return {
        id: t.id || '', uri: t.uri || '', artist: artists.join(', '), artists, title: t.name,
        album: (t.album && t.album.name) || '',
        cover: (images.filter(i => i.width >= 64).pop() || images[images.length - 1] || {}).url || '',
        url: (t.external_urls && t.external_urls.spotify) || (t.id ? `https://open.spotify.com/track/${t.id}` : ''),
        seconds: Math.round((t.duration_ms || 0) / 1000),
    };
}

export function createSpotifyApi({ auth, fetch = (...a) => globalThis.fetch(...a) }) {
    async function call(path, { method = 'GET', body = null } = {}, retried = false) {
        const token = await auth.token({ force: retried });
        if (!token) throw new Error('Nicht mit Spotify verbunden. Bitte neu verbinden.');
        let res;
        try {
            res = await fetch(API + path, {
                method,
                headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
                ...(body ? { body: JSON.stringify(body) } : {}),
            });
        } catch (e) { throw new Error('Spotify ist nicht erreichbar. Internetverbindung prüfen.'); }
        if (res.ok) return res.status === 204 ? null : res.json();
        if (res.status === 401 && !retried) return call(path, { method, body }, true);
        const data = await res.json().catch(() => ({}));
        const msg = (data.error && data.error.message) || '';
        if (res.status === 429) {
            const s = +(res.headers.get('Retry-After') || 0);
            throw new Error(`Zu viele Anfragen an Spotify. ${s ? `In ${s < 90 ? s + ' Sekunden' : Math.ceil(s / 60) + ' Minuten'}` : 'Später'} noch einmal versuchen.`);
        }
        if (res.status === 403) throw new Error(`Spotify erlaubt das nicht${msg ? ` („${msg}“)` : ''}. Der Besitzer der Spotify-App braucht Premium, und andere Konten müssen im Dashboard unter „User Management“ eingetragen sein.`);
        if (res.status === 404) throw new Error('Diese Playlist gibt Spotify nicht heraus (Playlists von Spotify selbst sind gesperrt).');
        throw new Error(`Spotify-Fehler ${res.status}${msg ? `: ${msg}` : ''}`);
    }
    // { songs, next }: next = offset of the next page or null
    const page = (data, pick, offset) => {
        const items = (data && data.items) || [];
        return { songs: items.map(i => toSong(pick(i))).filter(Boolean), total: (data && data.total) || 0, next: data && data.next ? offset + items.length : null };
    };

    return {
        me: async () => { const m = await call('/me'); return { id: m.id, name: m.display_name || m.id }; },
        search: async (q, offset = 0) => page((await call(`/search?${new URLSearchParams({ q, type: 'track', limit: 10, offset })}`)).tracks, t => t, offset),
        playlists: async (offset = 0) => {
            const d = await call(`/me/playlists?limit=50&offset=${offset}`);
            return {
                playlists: (d.items || []).filter(Boolean).map(p => ({ id: p.id, name: p.name || 'Ohne Namen', count: ((p.items || p.tracks) || {}).total || 0, url: (p.external_urls || {}).spotify || '' })),
                next: d.next ? offset + d.items.length : null,
            };
        },
        // "item" since February 2026, "track" before
        playlistSongs: async (id, offset = 0) => page(await call(`/playlists/${encodeURIComponent(id)}/items?limit=100&offset=${offset}`), i => i && (i.item || i.track), offset),
        liked: async (offset = 0) => page(await call(`/me/tracks?limit=50&offset=${offset}`), i => i && i.track, offset),
        top: async (offset = 0) => page(await call(`/me/top/tracks?time_range=medium_term&limit=50&offset=${offset}`), t => t, offset),
        /** New private playlist with these track URIs; returns its link. */
        createPlaylist: async (name, uris) => {
            const p = await call('/me/playlists', { method: 'POST', body: { name, public: false, description: 'Vorschläge aus LaserRave' } });
            for (let i = 0; i < uris.length; i += 100) await call(`/playlists/${encodeURIComponent(p.id)}/items`, { method: 'POST', body: { uris: uris.slice(i, i + 100) } });
            return (p.external_urls && p.external_urls.spotify) || `https://open.spotify.com/playlist/${p.id}`;
        },
    };
}
