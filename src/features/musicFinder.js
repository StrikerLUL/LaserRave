// ── Feature: Musik finden (Vorschläge + Spotify) ─────────────────────────────
// Button „🎧 Musik finden & Spotify“ in the song card opens a panel on the right:
//  • Vorschläge: songs that fit the current one by tempo, genre and mood
//    (built-in list, works offline), on request similar songs from Last.fm
//  • Spotify: search, own playlists, liked and top songs (own Client ID)
//  • Eigene Musik: a music folder; every listed song that is in it can be
//    played with its show file, its saved show or a new auto show
// Spotify gives web apps neither sound to analyse nor beat data, and its rules
// forbid light shows synchronised to a stream: shows always run on own files.
// Logic: src/MusicSuggest.js, LocalLibrary.js, SpotifyAuth.js, SpotifyApi.js,
// SimilarSongs.js. DOM: src/MusicFinderView.js, styles: src/music.css.

import { extras, setExtra, switchRow } from '../ExtrasUi.js';
import { SERVICES, parseSongName, serviceLink, songSeed, suggestSongs } from '../MusicSuggest.js';
import { createLibrary } from '../LocalLibrary.js';
import { CALLBACK_KEY, createSpotifyAuth, prepareLogin, redirectUri, validClientId } from '../SpotifyAuth.js';
import { createSpotifyApi } from '../SpotifyApi.js';
import { LASTFM_KEY, similarSongs, validLastfmKey } from '../SimilarSongs.js';
import { btn, el, genreOptions, moodOptions, select, serviceOptions, songList, songRow, spotifyMark, spotifySetup } from '../MusicFinderView.js';

export const id = 'music-finder';

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

export function init(host) {
    const open = document.getElementById('btn-music-finder');
    if (!open) return {};
    const CFG = extras(host.CFG);
    const base = (import.meta.env && import.meta.env.BASE_URL) || '/';
    const lib = createLibrary();
    const auth = createSpotifyAuth({ storage: localStorage });
    const api = createSpotifyApi({ auth });

    // ── Panel ──
    const status = el('p', { id: 'mf-status', role: 'status' });
    const say = t => { status.textContent = t; };
    const tabs = {};
    const pages = { suggest: el('div', { id: 'mf-suggest' }), spotify: el('div', { id: 'mf-spotify', hidden: true }) };
    const tabBar = el('div', { className: 'mf-tabs' });
    for (const [key, label] of [['suggest', 'Vorschläge'], ['spotify', 'Spotify']]) {
        tabs[key] = btn(label, () => showTab(key), { className: key === 'suggest' ? 'active' : '', id: `mf-tab-${key}` });
        tabBar.append(tabs[key]);
    }
    const own = el('div', { className: 'mf-own' });
    const panel = el('aside', { id: 'music-panel', hidden: true, ariaLabel: 'Musik finden' },
        el('header', {}, el('h2', { textContent: '🎧 Musik finden' }), btn('✕', () => toggle(false), { ariaLabel: 'Schließen', className: 'btn mf-close' })),
        own, tabBar, el('div', { className: 'mf-body' }, pages.suggest, pages.spotify), status);
    document.body.append(panel);
    let tab = 'suggest';
    function showTab(key) {
        tab = key;
        for (const k of Object.keys(tabs)) { tabs[k].classList.toggle('active', k === key); pages[k].hidden = k !== key; }
        render();
    }
    function toggle(on = panel.hidden) {
        panel.hidden = !on;
        if (on) render(); else open.focus();
    }
    open.addEventListener('click', () => toggle());
    panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); toggle(false); } });

    // ── Own files ──
    const files = (props, onFiles) => el('input', { type: 'file', multiple: true, hidden: true, ...props, onchange: e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) onFiles(f); } });
    const addFiles = list => {
        const n = lib.add(list);
        say(n.songs || n.shows ? `${n.songs} neue Songs${n.shows ? ` und ${n.shows} Show-Dateien` : ''} gefunden.` : 'Keine neuen Audiodateien dabei.');
        render();
    };
    const folderInput = files({ webkitdirectory: true, id: 'mf-folder' }, addFiles);
    const filesInput = files({ accept: 'audio/*,.json', id: 'mf-files' }, addFiles);
    let wanted = null; // the song „Datei …“ was clicked for
    const oneInput = files({ accept: 'audio/*', multiple: false, id: 'mf-one' }, ([f]) => { lib.add([f]); play(wanted, { file: f, name: f.name }); });
    const count = el('span', { id: 'mf-count' });
    own.append(folderInput, filesInput, oneInput,
        el('div', { className: 'mf-line' }, count, btn('Musikordner wählen', () => folderInput.click()), btn('Dateien', () => filesInput.click(), { title: 'Audiodateien und .laserrave-show.json auswählen' })),
        switchRow(CFG, { id: 'mf-auto-show', key: 'musicAutoShow', label: 'Auto-Show erstellen, wenn es keine fertige Show gibt', title: 'Songs mit Show-Datei oder gespeicherter Show behalten ihre.' }));

    // ── Playing ──
    const wantsShow = new WeakSet(); // playlist items from here: auto show once they run and are analysed
    function autoShow() {
        // after the show-file feature had its turn (it runs later in the list)
        setTimeout(() => {
            const item = host.playlist.get()[host.playlist.index()], map = host.song.map();
            if (!item || !wantsShow.has(item) || !map || map.isPlaceholder || item.songMap !== map) return;
            wantsShow.delete(item);
            if (CFG.musicAutoShow && !(map.cues && map.cues.length)) host.show.autoCreate();
        }, 0);
    }
    /** Puts a file into the playlist (once) with its show file; returns the index. */
    async function enqueue(entry) {
        const list = host.playlist.get();
        let i = list.findIndex(it => it.name === entry.name);
        if (i < 0) {
            list.push({ file: entry.file, name: entry.name, audioBuffer: null, songMap: null });
            i = list.length - 1;
            const show = lib.findShow(entry.name);
            if (show) {
                try { await host.show.queueFile(entry.name, show.file); }
                catch (e) { say(`Show-Datei „${show.name}“ ist nicht lesbar: ${e.message}`); }
            }
        }
        return i;
    }
    async function play(song, entry) {
        say(`„${entry.name}“ wird geladen …`);
        const i = await enqueue(entry);
        wantsShow.add(host.playlist.get()[i]);
        host.playlist.refresh();
        await host.playlist.play(i);
        say(`„${entry.name}“ läuft${lib.findShow(entry.name) ? ' mit eigener Show' : ''}.`);
        render();
    }
    async function addAll(songs) {
        const found = songs.map(s => lib.findSong(s)).filter(Boolean), before = host.playlist.get().length;
        for (const f of found) {
            const n = host.playlist.get().length, i = await enqueue(f);
            if (i === n) wantsShow.add(host.playlist.get()[i]);
        }
        host.playlist.refresh();
        const added = host.playlist.get().length - before;
        say(found.length ? `${added} Songs in die Playlist gelegt (${songs.length - found.length} ohne Datei).` : 'Zu keinem dieser Songs gibt es eine Datei. Wähl oben deinen Musikordner.');
        render();
    }
    const actions = {
        play: (song, entry) => play(song, entry).catch(e => say('Fehler: ' + e.message)),
        pick: song => { wanted = song; oneInput.click(); },
    };
    const row = (song, opts = {}) => {
        const have = lib.findSong(song);
        const [name] = SERVICES[CFG.musicService] || SERVICES.spotify;
        return songRow(song, { have, show: have && lib.findShow(have.name), href: serviceLink(CFG.musicService, song), hrefTitle: `Bei ${name} suchen`, actions, ...opts });
    };
    const addAllBtn = songs => btn('Alle mit Datei in die Playlist', () => addAll(songs), { disabled: !songs.some(s => lib.findSong(s)) });

    // ── Suggestions ──
    const pick = { genre: '', mood: '', turn: 0 };
    let similar = null; // { name, songs } from Last.fm
    function seedNow() {
        const live = host.song.live(), map = host.song.map();
        const ready = map && !map.isPlaceholder;
        return songSeed({ name: live ? '' : host.song.name(), bpm: live ? host.song.bpm() : ready ? map.bpm : 0, genre: CFG.autoShowGenre });
    }
    const busy = async (button, fn) => {
        button.disabled = true;
        try { await fn(); } catch (e) { say(e.message); } finally { button.disabled = false; }
    };
    function renderSuggest() {
        const seed = seedNow();
        const songs = suggestSongs(seed, { ...pick, exclude: host.playlist.get().map(i => i.name) });
        const set = (k, v) => { pick[k] = v; pick.turn = 0; renderSuggest(); };
        const { artist, title } = parseSongName(seed.name);
        const head = seed.bpm ? `Passend zu ${title ? `„${title}“` : 'deiner Live-Musik'} (${Math.round(seed.bpm)} BPM)` : 'Kein Song geladen: eine Mischung aus allen Genres';
        pages.suggest.replaceChildren(
            el('div', { className: 'mf-filters' },
                select('mf-genre', 'Genre', genreOptions(), pick.genre, v => set('genre', v)),
                select('mf-mood', 'Stimmung', moodOptions(), pick.mood, v => set('mood', v)),
                select('mf-service', 'Link ↗ öffnet', serviceOptions(), CFG.musicService, v => { setExtra(CFG, 'musicService', v); renderSuggest(); })),
            el('h3', { textContent: head }),
            songs.length ? songList(songs.map(s => row(s))) : el('p', { className: 'mf-hint', textContent: 'Keine Songs mit diesen Filtern.' }),
            el('div', { className: 'mf-line' },
                btn('↻ Andere zeigen', () => { pick.turn++; renderSuggest(); }, { id: 'mf-more' }),
                auth.state().connected ? btn('Als Spotify-Playlist speichern', e => busy(e.currentTarget, () => saveToSpotify(songs))) : null),
            ...similarPart(artist, title));
    }
    function similarPart(artist, title) {
        const key = localStorage.getItem(LASTFM_KEY) || '';
        const head = el('h3', { textContent: 'Ähnliche Songs von Last.fm' });
        if (!key) {
            const input = el('input', { type: 'text', id: 'mf-lastfm-key', placeholder: 'API-Key (32 Zeichen)', autocomplete: 'off', spellcheck: false });
            return [el('details', {}, el('summary', { textContent: 'Mehr Vorschläge: ähnliche Songs von Last.fm' }),
                el('p', { className: 'mf-hint' }, 'Findet zu fast jedem Song ähnliche. Dafür einmal einen kostenlosen ', el('a', { href: 'https://www.last.fm/api/account/create', target: '_blank', rel: 'noopener noreferrer', textContent: 'Last.fm-API-Key anlegen' }), ' und hier einfügen.'),
                el('div', { className: 'mf-copy' }, input, btn('Speichern', () => {
                    if (!validLastfmKey(input.value)) { say('Das ist kein Last.fm-API-Key (32 Zeichen, 0–9 und a–f).'); return; }
                    localStorage.setItem(LASTFM_KEY, input.value.trim());
                    renderSuggest();
                })))];
        }
        const name = `${artist} – ${title}`;
        const load = btn(`Ähnliche zu „${title || '…'}“ suchen`, e => busy(e.currentTarget, async () => {
            say('Last.fm wird gefragt …');
            similar = { name, songs: await similarSongs({ artist, title }, key) };
            say(similar.songs.length ? `${similar.songs.length} ähnliche Songs gefunden.` : 'Last.fm hat zu diesem Song keine ähnlichen.');
            renderSuggest();
        }), { disabled: !artist || !title, title: artist ? '' : 'Dafür muss der Dateiname „Künstler - Titel“ heißen.' });
        const forget = btn('Key löschen', () => { localStorage.removeItem(LASTFM_KEY); similar = null; renderSuggest(); });
        const hits = similar && similar.name === name ? similar.songs : [];
        return [head, el('div', { className: 'mf-line' }, load, forget),
            hits.length ? songList(hits.map(s => row(s, s.url ? { href: s.url, hrefTitle: 'Bei Last.fm ansehen' } : {}))) : null].filter(Boolean);
    }
    async function saveToSpotify(songs) {
        say('Songs werden bei Spotify gesucht …');
        const uris = [];
        for (const s of songs) {
            const { songs: hits } = await api.search(`track:"${s.title}" artist:"${s.artist}"`);
            if (hits[0]) uris.push(hits[0].uri);
        }
        if (!uris.length) { say('Spotify hat keinen dieser Songs gefunden.'); return; }
        const url = await api.createPlaylist(`LaserRave ${new Date().toLocaleDateString('de-DE')}`, uris);
        say(`Private Playlist mit ${uris.length} Songs angelegt. `);
        status.append(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: 'In Spotify öffnen' }));
    }

    // ── Spotify ──
    const sp = { name: '', playlists: null, source: 'search', query: '', songs: [], next: null };
    let login = null, loginTimer = 0;

    function copy(text, button) {
        navigator.clipboard.writeText(text).then(() => { button.textContent = '✓ Kopiert'; }, () => { button.textContent = 'Bitte markieren'; });
    }
    async function connect(rawId) {
        const clientId = rawId.trim();
        if (!validClientId(clientId)) { say('Das ist keine Client-ID (32 Zeichen, 0–9 und a–f). Du findest sie im Spotify-Dashboard in deiner App.'); return; }
        if (!globalThis.crypto || !crypto.subtle) { say('Die Anmeldung geht nur über https:// oder auf diesem Computer (localhost).'); return; }
        // open the window right in the click, otherwise the browser blocks it
        const win = window.open('', 'laserrave-spotify', 'width=480,height=760');
        if (!win) { say('Der Browser hat das Anmelde-Fenster blockiert. Bitte Pop-ups für diese Seite erlauben.'); return; }
        auth.setClientId(clientId);
        localStorage.removeItem(CALLBACK_KEY);
        login = await prepareLogin({ clientId, loc: location, base });
        win.location.href = login.url;
        say('Im neuen Fenster bei Spotify anmelden und zustimmen …');
        const until = Date.now() + LOGIN_TIMEOUT_MS;
        clearInterval(loginTimer);
        loginTimer = setInterval(() => {
            if (localStorage.getItem(CALLBACK_KEY)) answer();
            else if (Date.now() > until) { clearInterval(loginTimer); login = null; say('Keine Antwort von Spotify. Bitte noch einmal verbinden.'); }
        }, 700);
    }
    async function answer() {
        clearInterval(loginTimer);
        const raw = localStorage.getItem(CALLBACK_KEY), mine = login;
        login = null;
        localStorage.removeItem(CALLBACK_KEY);
        try {
            await auth.finish(mine, JSON.parse(raw));
            say('Mit Spotify verbunden.');
            await loadAccount();
        } catch (e) { say(e.message); }
        render();
    }
    async function loadAccount() {
        sp.playlists = [];
        sp.name = (await api.me()).name;
        for (let next = 0; next !== null && sp.playlists.length < 500;) {
            const d = await api.playlists(next);
            sp.playlists.push(...d.playlists);
            next = d.next;
        }
    }
    function disconnect() {
        auth.disconnect();
        Object.assign(sp, { name: '', playlists: null, source: 'search', query: '', songs: [], next: null });
        say('Getrennt, die Anmeldung ist auf diesem Computer gelöscht. Ganz entziehen kannst du den Zugriff in deinem Spotify-Konto unter „Apps“.');
        renderSpotify();
    }
    let loadNo = 0; // answers of an older request are dropped
    async function loadSongs(more = false) {
        const no = ++loadNo, offset = more ? sp.next : 0;
        if (!more) { sp.songs = []; sp.next = null; }
        if (sp.source === 'search' && !sp.query.trim()) { renderSpotify(); return; }
        say('Spotify lädt …');
        try {
            const d = sp.source === 'search' ? await api.search(sp.query.trim(), offset)
                : sp.source === 'liked' ? await api.liked(offset)
                    : sp.source === 'top' ? await api.top(offset)
                        : await api.playlistSongs(sp.source.slice(2), offset);
            if (no !== loadNo) return;
            sp.songs.push(...d.songs);
            sp.next = d.next;
            const have = sp.songs.filter(s => lib.findSong(s)).length;
            say(sp.songs.length ? `${sp.songs.length} Songs${d.total > sp.songs.length ? ` von ${d.total}` : ''}, zu ${have} gibt es eine Datei.` : 'Nichts gefunden.');
        } catch (e) { if (no === loadNo) say(e.message); }
        if (no === loadNo) renderSpotify();
    }
    function renderSpotify() {
        const st = auth.state();
        const note = el('p', { className: 'mf-hint', textContent: 'Gut zu wissen: Spotify gibt Apps weder den Ton noch Beat-Daten und erlaubt keine Lichtshow zu gestreamter Musik. Die Show läuft deshalb immer auf deiner eigenen Datei; aus Spotify kommen Playlists, Suche und Songinfos.' });
        if (!st.connected) {
            pages.spotify.replaceChildren(spotifySetup({ redirect: redirectUri(location, base), clientId: auth.clientId(), expired: st.expired, copy, connect: v => connect(v).catch(e => say(e.message)) }), note);
            return;
        }
        if (!sp.playlists) loadAccount().then(renderSpotify, e => { say(e.message); if (!auth.state().connected) renderSpotify(); });
        const sources = { search: 'Suche', liked: 'Lieblingssongs', top: 'Meistgehört', ...Object.fromEntries((sp.playlists || []).map(p => ['p:' + p.id, `${p.name} (${p.count})`])) };
        const search = el('input', { type: 'search', id: 'mf-search', value: sp.query, placeholder: 'Song oder Künstler', ariaLabel: 'Bei Spotify suchen' });
        const go = e => { e.preventDefault(); sp.query = search.value; loadSongs(); };
        pages.spotify.replaceChildren(
            el('div', { className: 'mf-line' }, spotifyMark(sp.name ? `Verbunden als ${sp.name}` : 'Verbunden'), btn('Trennen', disconnect, { id: 'mf-disconnect' })),
            select('mf-source', 'Anzeigen', sources, sp.source, v => { sp.source = v; loadSongs(); }),
            ...(sp.source === 'search' ? [el('form', { className: 'mf-copy', onsubmit: go }, search, el('button', { type: 'submit', className: 'btn', textContent: 'Suchen' }))] : []),
            songList(sp.songs.map(s => row(s, { href: s.url, hrefTitle: 'In Spotify öffnen' }))),
            el('div', { className: 'mf-line' },
                sp.songs.length ? addAllBtn(sp.songs) : '',
                sp.next !== null ? btn('Mehr laden', e => busy(e.currentTarget, () => loadSongs(true)), { id: 'mf-load-more' }) : ''),
            sp.songs.length ? spotifyMark() : '', note);
    }

    function render() {
        if (panel.hidden) return;
        lib.add(host.playlist.get().map(i => i.file).filter(Boolean));
        count.textContent = lib.size ? `Eigene Musik: ${lib.size} Songs${lib.showCount ? `, ${lib.showCount} Shows` : ''}` : 'Eigene Musik: noch keine';
        if (tab === 'spotify') renderSpotify(); else renderSuggest();
    }

    // the playlist is redrawn whenever the song changes: new suggestions then
    let timer = 0, shownFor = '';
    function songChanged() {
        clearTimeout(timer);
        timer = setTimeout(() => {
            const map = host.song.map();
            const key = `${host.song.name()}|${map && !map.isPlaceholder ? Math.round(map.bpm) : 0}|${host.playlist.get().length}`;
            if (key === shownFor || panel.hidden || tab !== 'suggest') return;
            shownFor = key;
            pick.turn = 0;
            render();
        }, 300);
    }
    return {
        open: () => toggle(true),
        // also after a crossfade, which only redraws the playlist
        decoratePlaylistItem() { songChanged(); autoShow(); },
        songPrepared() { songChanged(); autoShow(); },
    };
}
