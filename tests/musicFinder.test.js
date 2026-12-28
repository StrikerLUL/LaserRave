import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CATALOG } from '../src/MusicCatalog.js';
import { MOODS, SERVICES, findInCatalog, parseSongName, sameSong, serviceLink, songSeed, suggestSongs } from '../src/MusicSuggest.js';
import { GENRES } from '../src/ShowGenres.js';
import { createLibrary } from '../src/LocalLibrary.js';
import { SPOTIFY_KEY, createSpotifyAuth, prepareLogin, redirectUri, validClientId } from '../src/SpotifyAuth.js';
import { createSpotifyApi, toSong } from '../src/SpotifyApi.js';
import { similarSongs } from '../src/SimilarSongs.js';
import { evaluateChecks } from '../src/SetupChecks.js';

const ID = 'a'.repeat(32);
const same = (file, artist, title) => sameSong(parseSongName(file), { artist, title });

test('song list: known genres and moods, plausible tempo, no doubles', () => {
    const seen = new Set();
    for (const s of CATALOG) {
        assert.ok(GENRES[s.genre], s.title);
        assert.ok(MOODS[s.mood], s.title);
        assert.ok(s.bpm >= 60 && s.bpm <= 200, s.title);
        const k = `${s.artist}|${s.title}`;
        assert.ok(!seen.has(k), k);
        seen.add(k);
    }
    for (const g of Object.keys(GENRES)) assert.ok(CATALOG.filter(s => s.genre === g).length >= 6, g);
});

test('file names: artist, title and version', () => {
    const p = parseSongName('Swedish House Mafia ft. John Martin - Dont You Worry Child Official Video.mp3');
    assert.equal(p.artist, 'Swedish House Mafia');
    assert.equal(p.title, 'Dont You Worry Child');
    assert.equal(parseSongName('Rammstein - Du Hast Official 4K Video.mp3').title, 'Du Hast');
    assert.equal(parseSongName('01 - Avicii - Levels (Original Mix).mp3').artist, 'Avicii');
    assert.deepEqual(parseSongName('Avicii - Levels (Skrillex Remix).mp3').versions, ['remix']);
    assert.equal(parseSongName('99 Problems.mp3').title, '99 Problems');
    assert.deepEqual(parseSongName('Live Your Life.mp3').versions, []);
});

test('matching: same song in other spellings, never a remix or another song', () => {
    assert.ok(same('Avicii - Levels.mp3', 'Avicii', 'Levels - Radio Edit'));
    assert.ok(same('Avicii_-_Levels_(Original_Mix).mp3', ['Avicii'], 'Levels'));
    assert.ok(same('Levels - Avicii.wav', 'Avicii', 'Levels'));
    assert.ok(same('avicii levels.mp3', 'Avicii', 'Levels'));
    assert.ok(same('Levels.mp3', 'Avicii', 'Levels'));
    assert.ok(same('Prodigy - Firestarter.mp3', 'The Prodigy', 'Firestarter'));
    assert.ok(same('Tiesto - Adagio for Strings.mp3', 'Tiësto', 'Adagio For Strings'));
    assert.ok(same('Swedish House Mafia ft. John Martin - Dont You Worry Child Official Video.mp3', ['Swedish House Mafia', 'John Martin'], "Don't You Worry Child (feat. John Martin) - Radio Edit"));
    assert.ok(same('Avicii - Levels (Skrillex Remix).mp3', 'Avicii, Skrillex', 'Levels - Skrillex Remix'));
    assert.ok(!same('Avicii - Levels (Skrillex Remix).mp3', 'Avicii', 'Levels'));
    assert.ok(!same('Avicii - Levels.mp3', 'Avicii', 'Levels - Skrillex Remix'));
    assert.ok(!same('Nick Jonas - Levels.mp3', 'Avicii', 'Levels'));
    assert.ok(!same('Avicii - The Nights.mp3', 'Avicii', 'Levels'));
    assert.ok(!same('Daft Punk - One More Time.mp3', 'Swedish House Mafia', 'One'));
});

test('suggestions follow tempo, genre and mood and leave out the playlist', () => {
    const seed = songSeed({ name: 'Avicii - Levels.mp3', bpm: 126 });
    assert.equal(seed.genre, 'house');
    const list = suggestSongs(seed, { exclude: ['Avicii - Levels.mp3'], count: 8 });
    assert.equal(list.length, 8);
    assert.ok(list.every(s => s.title !== 'Levels' && s.genre === 'house' && Math.abs(s.bpm - 126) <= 5));
    assert.match(list[0].reason, /gleiches Tempo/);
    assert.equal(new Set(list.map(s => s.artist)).size, 8);
    const next = suggestSongs(seed, { exclude: ['Avicii - Levels.mp3'], count: 8, turn: 1 });
    assert.ok(next.every(s => !list.some(l => l.title === s.title)));
    // an unknown song: genre from the tempo; half time counts as the same tempo
    assert.ok(suggestSongs(songSeed({ name: 'x.mp3', bpm: 174 })).every(s => s.genre === 'dnb'));
    assert.match(suggestSongs({ bpm: 87, genre: 'dnb' })[0].reason, /halb\/doppelt/);
    // filters are strict, nothing loaded gives a mix
    assert.ok(suggestSongs({}, { genre: 'hardstyle', mood: 'duester' }).every(s => s.title === 'Zombie'));
    assert.ok(new Set(suggestSongs({}).map(s => s.genre)).size >= 5);
    assert.equal(findInCatalog('Levels.mp3'), null); // a title alone is not enough
});

test('links go to the chosen service with an encoded search', () => {
    assert.equal(serviceLink('spotify', { artist: 'Chase & Status', title: 'Baddadan' }), 'https://open.spotify.com/search/Chase%20Status%20Baddadan');
    for (const k of Object.keys(SERVICES)) assert.equal(new URL(serviceLink(k, { artist: 'A', title: 'B?&#/' })).protocol, 'https:');
});

test('own files: finds the song and the newest show file for it', () => {
    const lib = createLibrary();
    const f = (name, lastModified = 1) => ({ name, lastModified });
    const n = lib.add([f('Avicii - Levels.mp3'), f('cover.jpg'), f('.hidden.mp3'), f('Avicii - Levels.laserrave-show.json', 1), f('Avicii - Levels (Echt + Kamera + Pyro).laserrave-show.json', 5), f('notes.json')]);
    assert.deepEqual(n, { songs: 1, shows: 2 });
    assert.equal(lib.findSong({ artist: 'Avicii', title: 'Levels' }).name, 'Avicii - Levels.mp3');
    assert.equal(lib.findSong({ artist: 'Avicii', title: 'The Nights' }), null);
    assert.match(lib.findShow('Avicii - Levels.mp3').name, /Pyro/);
    assert.equal(lib.findShow('Avicii - Levels (Skrillex Remix).mp3'), null);
});

// ── Spotify ──────────────────────────────────────────────────────────────────
function memory() { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; }
const answer = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers });

test('Spotify login: loopback address, PKCE challenge, state', async () => {
    const loc = { protocol: 'http:', hostname: 'localhost', port: '5173' };
    assert.equal(redirectUri(loc), 'http://127.0.0.1:5173/spotify-callback.html');
    assert.equal(redirectUri({ protocol: 'https:', hostname: 'show.example', port: '' }, '/app/'), 'https://show.example/app/spotify-callback.html');
    const l = await prepareLogin({ clientId: ID, loc }), q = new URL(l.url).searchParams;
    assert.equal(q.get('code_challenge'), createHash('sha256').update(l.verifier).digest('base64url'));
    assert.ok(l.verifier.length >= 43 && l.verifier.length <= 128);
    assert.equal(q.get('redirect_uri'), 'http://127.0.0.1:5173/spotify-callback.html');
    assert.match(l.state, /\.l$/);
    assert.ok(!l.url.includes(l.verifier));
    assert.ok(validClientId(ID) && !validClientId('abc'));
});

test('Spotify login: wrong state is refused, tokens are refreshed once and dropped when expired', async () => {
    const storage = memory(), calls = [];
    let t = 0, next;
    const auth = createSpotifyAuth({ storage, now: () => t, fetch: async (url, o) => { calls.push(Object.fromEntries(o.body)); return next(); } });
    auth.setClientId(ID);
    const login = { clientId: ID, state: 's', verifier: 'v', redirect: 'r' };
    await assert.rejects(auth.finish(login, { state: 'other', code: 'c' }), /passt nicht/);
    await assert.rejects(auth.finish(login, { state: 's', error: 'access_denied' }), /abgebrochen/);
    assert.equal(calls.length, 0);
    next = () => answer(200, { access_token: 'A1', refresh_token: 'R1', expires_in: 3600 });
    await auth.finish(login, { state: 's', code: 'c' });
    assert.equal(calls[0].code_verifier, 'v');
    assert.equal(await auth.token(), 'A1');
    t = 3600e3;
    next = () => answer(200, { access_token: 'A2', expires_in: 3600 });
    assert.deepEqual(await Promise.all([auth.token(), auth.token()]), ['A2', 'A2']);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].refresh_token, 'R1');
    t = 9e6; // the old refresh token was kept
    next = () => answer(500, {});
    await assert.rejects(auth.token());
    assert.ok(auth.state().connected, 'a server error does not log out');
    next = () => answer(400, { error: 'invalid_grant' });
    assert.equal(await auth.token(), null);
    assert.deepEqual(auth.state(), { clientId: true, connected: false, expired: true });
    auth.disconnect();
    assert.deepEqual(JSON.parse(storage.getItem(SPOTIFY_KEY)), { clientId: ID });
});

test('Spotify calls: new endpoints and fields, retry after 401, German errors', async () => {
    const seen = [];
    let reply;
    const auth = { token: async ({ force } = {}) => (force ? 'NEW' : 'OLD') };
    const api = createSpotifyApi({ auth, fetch: async (url, o) => { seen.push([o.method, url.replace('https://api.spotify.com/v1', ''), o.headers.Authorization, o.body]); return reply(o, seen.length); } });
    const track = { id: 't1', uri: 'spotify:track:t1', name: 'Levels', type: 'track', duration_ms: 200000, artists: [{ name: 'Avicii' }], album: { name: 'L', images: [{ url: 'big', width: 640 }, { url: 'small', width: 64 }] }, external_urls: { spotify: 'https://open.spotify.com/track/t1' } };
    reply = () => answer(200, { items: [{ item: track }, { track }, { item: null }, { item: { ...track, type: 'episode' } }], total: 200, next: 'x' });
    const p = await api.playlistSongs('pl', 100);
    assert.equal(p.songs.length, 2);
    assert.equal(p.next, 104);
    assert.equal(p.songs[0].cover, 'small');
    assert.match(seen[0][1], /^\/playlists\/pl\/items\?/);
    reply = o => (o.headers.Authorization === 'Bearer OLD' ? answer(401, {}) : answer(200, { tracks: { items: [track], next: null } }));
    assert.equal((await api.search('levels')).songs[0].artist, 'Avicii');
    assert.match(seen.at(-1)[1], /limit=10/);
    reply = () => answer(401, {});
    await assert.rejects(api.me(), /401/);
    reply = () => answer(429, {}, { 'Retry-After': '30' });
    await assert.rejects(api.liked(), /30 Sekunden/);
    reply = () => answer(403, { error: { message: 'x' } });
    await assert.rejects(api.top(), /Premium/);
    reply = () => answer(201, { id: 'new' });
    assert.equal(await api.createPlaylist('N', ['spotify:track:t1']), 'https://open.spotify.com/playlist/new');
    const [create, add] = seen.slice(-2);
    assert.equal(create[1], '/me/playlists');
    assert.equal(JSON.parse(create[3]).public, false);
    assert.equal(add[1], '/playlists/new/items');
    assert.equal(toSong(null), null);
});

test('Last.fm: similar songs and readable errors', async () => {
    let url;
    const ok = { similartracks: { track: [{ name: 'Animals', match: 0.8, url: 'https://www.last.fm/music/x', artist: { name: 'Martin Garrix' } }, { name: 'Y', match: '2', url: 'javascript:alert(1)', artist: { name: 'Z' } }] } };
    const list = await similarSongs({ artist: 'Avicii', title: 'Levels' }, ID, { fetch: async u => { url = new URL(u); return answer(200, ok); } });
    assert.equal(url.searchParams.get('track'), 'Levels');
    assert.deepEqual(list[0], { artist: 'Martin Garrix', title: 'Animals', url: 'https://www.last.fm/music/x', match: 0.8 });
    assert.equal(list[1].url, '');
    await assert.rejects(similarSongs({}, ID, { fetch: async () => answer(403, { error: 10 }) }), /API-Key/);
});

test('checklist shows how to set up Spotify and when the login ran out', () => {
    const get = spotify => evaluateChecks({ spotify }).find(c => c.id === 'spotify');
    assert.equal(get({ redirectUri: 'http://127.0.0.1:5173/spotify-callback.html' }).cmd, 'http://127.0.0.1:5173/spotify-callback.html');
    assert.equal(get(undefined).status, 'optional');
    assert.equal(get({ clientId: true, connected: true }).status, 'ok');
    assert.equal(get({ clientId: true, expired: true }).status, 'todo');
});
