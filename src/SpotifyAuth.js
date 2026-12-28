// ── Spotify login (Authorization Code with PKCE, no server, no secret) ───────
// The user creates a free app in the Spotify dashboard and enters its Client
// ID; login happens in a popup on Spotify's own page. Spotify sends the popup
// back to public/spotify-callback.html, which hands the code over through
// localStorage (the dev server's COOP header cuts window.opener).
// Tokens stay in this browser. Docs: developer.spotify.com → Web API → PKCE.

export const SPOTIFY_KEY = 'laserrave.spotify.v1';
export const CALLBACK_KEY = 'laserrave.spotify.callback';
export const CALLBACK_PAGE = 'spotify-callback.html';
const AUTHORIZE = 'https://accounts.spotify.com/authorize';
const TOKEN = 'https://accounts.spotify.com/api/token';
/** read playlists and liked songs, show top songs, save suggestions as a private playlist */
export const SCOPES = ['playlist-read-private', 'playlist-read-collaborative', 'user-library-read', 'user-top-read', 'playlist-modify-private'];

export const validClientId = id => /^[0-9a-f]{32}$/i.test(String(id || '').trim());

/**
 * The address to enter in the Spotify dashboard. Spotify refuses "localhost",
 * so 127.0.0.1 stands in for it; the callback page then returns to localhost,
 * where the user's shows are stored.
 */
export function redirectUri(loc, base = '/') {
    const host = loc.hostname === 'localhost' ? '127.0.0.1' : loc.hostname;
    return `${loc.protocol}//${host}${loc.port ? ':' + loc.port : ''}${base}${CALLBACK_PAGE}`;
}

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Everything for one login: { url, verifier, state, redirect }. */
export async function prepareLogin({ clientId, loc, base = '/', crypto = globalThis.crypto }) {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    // ".l" tells the callback page to go back to localhost
    const state = b64url(crypto.getRandomValues(new Uint8Array(16))) + (loc.hostname === 'localhost' ? '.l' : '.d');
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const redirect = redirectUri(loc, base);
    const q = new URLSearchParams({
        client_id: clientId, response_type: 'code', redirect_uri: redirect, state, scope: SCOPES.join(' '),
        code_challenge_method: 'S256', code_challenge: b64url(new Uint8Array(hash)),
    });
    return { url: `${AUTHORIZE}?${q}`, verifier, state, redirect, clientId };
}

export function createSpotifyAuth({ storage, fetch = (...a) => globalThis.fetch(...a), now = Date.now } = {}) {
    const read = () => { try { return JSON.parse(storage.getItem(SPOTIFY_KEY) || '{}') || {}; } catch (e) { return {}; } };
    const write = d => { try { storage.setItem(SPOTIFY_KEY, JSON.stringify(d)); } catch (e) { /* private mode */ } };

    async function post(body) {
        let res;
        try { res = await fetch(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) }); }
        catch (e) { throw new Error('Spotify ist nicht erreichbar. Internetverbindung prüfen.'); }
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.access_token) return data;
        const err = new Error(data.error === 'invalid_client' ? 'Spotify kennt diese Client-ID nicht. Bitte im Dashboard noch einmal kopieren.'
            : `Spotify hat die Anmeldung abgelehnt (${data.error_description || data.error || res.status}).`);
        err.code = data.error || '';
        throw err;
    }
    const keep = (data, old) => write({ ...read(), expired: false, tokens: {
        access: data.access_token, refresh: data.refresh_token || old, expires: now() + (data.expires_in || 3600) * 1000, scope: data.scope || '',
    } });

    let refreshing = null;
    /** A valid access token, or null when a new login is needed. */
    async function token({ force = false } = {}) {
        const { tokens, clientId } = read();
        if (!tokens || !clientId) return null;
        if (!force && tokens.expires - 60000 > now()) return tokens.access;
        refreshing ||= (async () => {
            try {
                const data = await post({ client_id: clientId, grant_type: 'refresh_token', refresh_token: tokens.refresh });
                if ((read().tokens || {}).refresh !== tokens.refresh) return null; // disconnected meanwhile
                keep(data, tokens.refresh);
                return data.access_token;
            } catch (e) {
                // Spotify ends every login after 6 months at the latest
                const cur = read().tokens;
                if (e.code === 'invalid_grant' && cur && cur.refresh !== tokens.refresh) return cur.access; // another tab was faster
                if (e.code === 'invalid_grant') { write({ clientId, expired: true }); return null; }
                throw e;
            } finally { refreshing = null; }
        })();
        return refreshing;
    }

    return {
        token,
        clientId: () => read().clientId || '',
        setClientId(id) {
            const v = String(id || '').trim();
            if (v !== read().clientId) write(v ? { clientId: v } : {}); // another app: the old login does not fit
        },
        state: () => { const d = read(); return { clientId: !!d.clientId, connected: !!d.tokens, expired: !!d.expired }; },
        /** Second half of the login: checks the answer of the callback page and gets the tokens. */
        async finish(login, answer) {
            if (!login || !answer || answer.state !== login.state) throw new Error('Die Anmeldung passt nicht zu diesem Fenster. Bitte noch einmal verbinden.');
            if (answer.error || !answer.code) throw new Error(answer.error === 'access_denied' ? 'Anmeldung abgebrochen.' : `Spotify meldet: ${answer.error || 'keine Antwort'}.`);
            keep(await post({ client_id: login.clientId, grant_type: 'authorization_code', code: answer.code, redirect_uri: login.redirect, code_verifier: login.verifier }));
        },
        /** Forgets the login on this computer (the Client ID stays). */
        disconnect() { const { clientId } = read(); write(clientId ? { clientId } : {}); },
    };
}
