// ── DOM helpers for the „Musik finden“ panel (src/features/musicFinder.js) ───
// Names from Spotify, Last.fm and files are always set as text, never as HTML.

import { MOODS, SERVICES } from './MusicSuggest.js';
import { GENRE_LABELS } from './ShowGenres.js';

/** el('div', { className, title, onclick … }, children) */
export function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'dataset') Object.assign(e.dataset, v);
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e[k] = v;
    }
    e.append(...children.filter(c => c !== null && c !== undefined && c !== false));
    return e;
}
export const btn = (text, onclick, props = {}) => el('button', { type: 'button', className: 'btn', textContent: text, onclick, ...props });

export function select(id, label, options, value, onchange) {
    const sel = el('select', { id });
    for (const [v, text] of Object.entries(options)) sel.append(new Option(text, v));
    sel.value = value;
    sel.addEventListener('change', () => onchange(sel.value));
    return el('label', { className: 'mf-field' }, el('span', { textContent: label }), sel);
}

const link = (href, props, ...children) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', ...props }, ...children);

/** The Spotify icon (from the simple-icons package, CC0). Spotify asks for it next to its content. */
export function spotifyMark(text = 'Inhalte von Spotify') {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z');
    svg.append(path);
    return el('span', { className: 'mf-spotify' }, svg, el('span', { textContent: text }));
}

/**
 * One song. `have` = entry of the library or null, `show` = show file or null.
 * actions: { play(song, entry), pick(song) }
 */
export function songRow(song, { have, show, href, hrefTitle, actions }) {
    const meta = [song.bpm ? `ca. ${song.bpm} BPM` : '', song.reason || '', song.genre ? GENRE_LABELS[song.genre] : ''].filter(Boolean).join(' · ');
    const main = have
        ? btn('▶', () => actions.play(song, have), { className: 'btn mf-play', title: `„${have.name}“ abspielen`, ariaLabel: `${song.title} abspielen` })
        : btn('Datei …', () => actions.pick(song), { title: 'Keine Datei zu diesem Song gefunden. Hier die Audiodatei von deinem Computer auswählen.' });
    return el('li', { className: 'mf-song' + (have ? ' has-file' : '') },
        song.cover ? el('img', { src: song.cover, alt: '', width: 40, height: 40, loading: 'lazy', referrerPolicy: 'no-referrer' }) : null,
        el('div', { className: 'mf-text' },
            el('b', { textContent: song.title, title: song.title }),
            el('span', { textContent: song.artist, title: song.artist }),
            meta ? el('small', { textContent: meta }) : null),
        show ? el('span', { className: 'mf-tag', textContent: 'Show', title: `Fertige Show: ${show.name}` }) : null,
        main,
        link(href, { className: 'btn mf-link', title: hrefTitle, ariaLabel: `${song.title}: ${hrefTitle}`, textContent: '↗' }));
}

export const songList = rows => el('ul', { className: 'mf-list' }, ...rows);
export const serviceOptions = () => Object.fromEntries(Object.entries(SERVICES).map(([k, [name]]) => [k, name]));
export const genreOptions = () => ({ '': 'Passend zum Song', ...Object.fromEntries(Object.entries(GENRE_LABELS).filter(([k]) => k !== 'auto')) });
export const moodOptions = () => ({ '': 'Alle', ...MOODS });

/** Set-up steps for Spotify; `ui` = { redirect, clientId, connect(id), copy(text, button) }. */
export function spotifySetup({ redirect, clientId, expired, connect, copy }) {
    const input = el('input', { type: 'text', id: 'mf-client-id', value: clientId, placeholder: 'Client-ID (32 Zeichen)', autocomplete: 'off', spellcheck: false });
    const code = el('code', { textContent: redirect });
    return el('div', { className: 'mf-setup' },
        expired ? el('p', { className: 'mf-warn', textContent: 'Die Anmeldung ist abgelaufen. Bitte neu verbinden.' }) : null,
        el('details', { open: !clientId },
            el('summary', { textContent: 'Einmalig einrichten (etwa 5 Minuten, Spotify Premium nötig)' }),
            el('ol', {},
                el('li', {}, link('https://developer.spotify.com/dashboard', { textContent: 'Spotify-Dashboard öffnen' }), ', mit deinem Konto anmelden und „Create app“ klicken. Name und Beschreibung sind egal.'),
                el('li', {}, 'Bei „Redirect URIs“ genau diese Adresse eintragen:', el('div', { className: 'mf-copy' }, code, btn('Kopieren', e => copy(redirect, e.currentTarget)))),
                el('li', {}, 'Bei den APIs „Web API“ ankreuzen und speichern.'),
                el('li', {}, 'Die „Client ID“ kopieren und hier einfügen. Das „Client Secret“ wird nicht gebraucht.'))),
        el('div', { className: 'mf-copy' }, input, btn('Mit Spotify verbinden', () => connect(input.value), { id: 'mf-connect', className: 'btn mf-main' })));
}
