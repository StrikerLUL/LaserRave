// ── Feature: Setlist nach Tempo und Tonart sortieren ─────────────────────────
// A button in the playlist sorts the songs after the current one so that
// neighbours have a similar tempo and a matching key (Camelot wheel). Songs
// that were not analysed yet are analysed first. With „Automatisch sortieren“
// the rest of the list is re-sorted whenever a song finishes its analysis.
// Logic: orderSetlist in src/ShowExtras.js

import { orderSetlist, camelot } from '../ShowExtras.js';
import { extras, switchRow, button } from '../ExtrasUi.js';

export const id = 'setlist-order';

export function init(host) {
    const CFG = extras(host.CFG);
    const container = document.getElementById('playlist-container');
    if (!container) return {};

    const box = document.createElement('div');
    box.className = 'setlist-order';
    const status = document.createElement('small');
    status.className = 'hint';
    const btn = button('⇅ Nach Tempo & Tonart sortieren', {
        id: 'btn-sort-setlist',
        title: 'Sortiert die Songs nach dem aktuellen so, dass Tempo und Tonart gut zusammenpassen. Der laufende Song bleibt.',
        onClick: () => sortNow(true),
    });
    box.append(btn, switchRow(CFG, {
        id: 'param-auto-sort', key: 'autoSortSetlist', label: 'Automatisch sortieren',
        title: 'Sortiert die restlichen Songs neu, sobald ein Song fertig analysiert ist.',
    }), status);
    const list = document.getElementById('playlist-list');
    if (list) list.after(box); else container.append(box);

    let busy = false;
    const info = it => ({ bpm: it && it.songMap && !it.songMap.isPlaceholder ? it.songMap.bpm : 0, key: it && it.songMap ? it.songMap.key : null });

    function apply() {
        const items = host.playlist.get();
        if (items.length < 3 && host.playlist.index() >= 0) return false;
        const keep = Math.max(1, host.playlist.index() + 1);
        const order = orderSetlist(items.map(info), { keepFirst: keep });
        if (order.every((v, i) => v === i)) return false;
        host.playlist.set(order.map(i => items[i]), false);
        return true;
    }

    async function sortNow(byHand) {
        if (busy) return;
        busy = true;
        btn.disabled = true;
        try {
            const items = host.playlist.get();
            const missing = items.filter(it => !info(it).bpm);
            let k = 0;
            for (const it of missing) {
                status.textContent = `Analysiere Song ${++k} von ${missing.length} …`;
                try { await host.playlist.prepare(it); } catch (e) { /* stays unsorted at the end */ }
            }
            const changed = apply();
            if (byHand) {
                const keys = host.playlist.get().map(it => { const i = info(it); const c = camelot(i.key); return i.bpm ? `${Math.round(i.bpm)}${c ? ' ' + c.name : ''}` : '?'; });
                status.textContent = changed ? `Neue Reihenfolge: ${keys.join(' → ')}` : 'Passt schon so.';
            } else status.textContent = '';
        } finally {
            busy = false;
            btn.disabled = false;
        }
    }

    let timer = null;
    return {
        songPrepared() {
            if (!CFG.autoSortSetlist || busy) return;
            clearTimeout(timer);
            timer = setTimeout(() => { if (!busy) apply(); }, 400);
        },
        decoratePlaylistItem(itemEl, item) {
            const i = info(item);
            if (!i.bpm) return;
            const c = camelot(i.key);
            const tag = document.createElement('span');
            tag.className = 'pl-tag';
            tag.textContent = `${Math.round(i.bpm)}${c ? ' · ' + c.name : ''}`;
            tag.title = 'Tempo (BPM) und Tonart (Camelot)';
            const name = itemEl.firstElementChild;
            if (name) name.after(tag); else itemEl.append(tag);
        },
    };
}
