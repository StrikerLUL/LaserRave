// ── Feature: Cues auswählen, kopieren, Songteile übertragen ──────────────────
// Several cues at once: Strg+Klick or Shift+Klick in the cue list (or „Auswählen“
// for touch), Strg+Klick on the markers in the timeline. Then copy, cut, paste
// at the playhead, delete (Strg+C / X / V / A, Entf). „Teil übertragen“ puts the
// look of one song part on another: „Drop 1 auf Drop 2“. The list can be
// dragged to another height. Everything can be undone with Strg+Z.
// Logic: src/CueBlocks.js, selection: src/CueSelection.js

import { blockOf, copyBlock, namedParts, pasteBlock } from '../CueBlocks.js';
import { selection } from '../CueSelection.js';
import { snapToBeat } from '../ShowExtras.js';
import { button } from '../ExtrasUi.js';
import { formatCueTime } from '../Cues.js';

export const id = 'cue-blocks';
const HEIGHT_KEY = 'laserrave.cuelist.height';

export function init(host) {
    const list = document.getElementById('cue-list'), head = list && list.parentElement.querySelector('.cue-list-head');
    if (!list || !head) return {};
    const map = () => host.song.map();
    const cues = () => (map() && map().cues) || [];
    const duration = () => { const b = host.song.buffer(); return b ? b.duration : Infinity; };

    // ── List height ──────────────────────────────────────────────────────────
    const saved = +(localStorage.getItem(HEIGHT_KEY) || 0);
    if (saved >= 90 && saved < 2000) list.style.height = saved + 'px';
    let sizing = false;
    list.addEventListener('pointerdown', () => { sizing = true; });
    window.addEventListener('pointerup', () => {
        if (sizing && list.style.height) try { localStorage.setItem(HEIGHT_KEY, String(Math.round(list.offsetHeight))); } catch (_) { /* private mode */ }
        sizing = false;
    });

    // ── Selection bar ────────────────────────────────────────────────────────
    let clip = null, picking = false, anchor = null;
    const pick = button('Auswählen', { id: 'btn-cue-pick', cls: 'tl-btn', title: 'Mehrere Cues auswählen (oder Strg+Klick, Shift+Klick für einen Bereich)', onClick: () => { picking = !picking; if (!picking) selection.clear(); paint(); } });
    head.insertBefore(pick, head.querySelector('button'));
    const bar = document.createElement('div');
    bar.className = 'btn-row cue-select-bar';
    bar.hidden = true;
    const copyBtn = button('Kopieren', { id: 'btn-cue-copy', title: 'Auswahl kopieren (Strg+C)', onClick: () => copy(false) });
    const cutBtn = button('Ausschneiden', { id: 'btn-cue-cut', title: 'Auswahl ausschneiden (Strg+X)', onClick: () => copy(true) });
    const pasteBtn = button('Einfügen', { id: 'btn-cue-paste', title: 'Kopierte Cues am Abspielkopf einfügen (Strg+V)', onClick: paste });
    const delBtn = button('Löschen', { id: 'btn-cue-delete', title: 'Auswahl löschen (Entf)', onClick: remove });
    const allBtn = button('Alle', { id: 'btn-cue-all', title: 'Alle Cues auswählen (Strg+A)', onClick: () => selection.set(cues().map(c => c.id)) });
    bar.append(copyBtn, cutBtn, pasteBtn, delBtn, allBtn);
    const status = document.createElement('div');
    status.className = 'hint';
    status.id = 'cue-blocks-status';
    status.setAttribute('aria-live', 'polite');
    const say = t => { status.textContent = t; };

    // ── Copy a song part ─────────────────────────────────────────────────────
    const row = document.createElement('div');
    row.className = 'cue-part-row';
    const from = document.createElement('select'), to = document.createElement('select');
    from.id = 'cue-part-from'; to.id = 'cue-part-to';
    from.setAttribute('aria-label', 'Cues aus diesem Songteil'); to.setAttribute('aria-label', 'Auf diesen Songteil');
    const go = button('Übertragen', { id: 'btn-cue-part-copy', title: 'Ersetzt die Cues des Zielteils durch die des anderen Teils. Strg+Z macht es rückgängig.', onClick: copyPart });
    row.append(from, Object.assign(document.createElement('span'), { textContent: 'auf' }), to, go);
    list.after(bar, row, status);

    function save(next, text) {
        map().cues = next;
        host.song.saveMap();
        say(text);
    }
    const many = n => (n === 1 ? '1 Cue' : `${n} Cues`);
    const chosen = () => cues().filter(c => selection.has(c.id));

    function copy(cut) {
        const sel = chosen(), m = map();
        if (!sel.length) return;
        clip = blockOf(sel, m.beats || []);
        if (cut) { const n = sel.length; save(cues().filter(c => !selection.has(c.id)), `${many(n)} ausgeschnitten.`); } else say(`${many(sel.length)} kopiert. „Einfügen“ setzt sie an den Abspielkopf.`);
        paint();
    }
    function paste() {
        const m = map();
        if (!clip || !m || m.isPlaceholder) return;
        const t = snapToBeat(host.song.position(), m.beats), before = new Set(cues().map(c => c.id));
        const next = pasteBlock(cues(), m.beats || [], clip, t).filter(c => c.time < duration());
        const fresh = next.filter(c => !before.has(c.id)).map(c => c.id);
        save(next, `${many(fresh.length)} bei ${formatCueTime(t)} eingefügt.`);
        selection.set(fresh);
    }
    function remove() {
        const n = chosen().length;
        if (n) save(cues().filter(c => !selection.has(c.id)), `${many(n)} gelöscht. Strg+Z holt sie zurück.`);
    }
    function copyPart() {
        const m = map(), a = parts[+from.value], b = parts[+to.value];
        if (!m || !a || !b || a === b) { say('Wähle zwei verschiedene Songteile.'); return; }
        const next = pasteBlock(cues(), m.beats, copyBlock(cues(), m.beats, a.start, a.end), b.start, { end: b.end });
        save(next, `${a.label} auf ${b.label} übertragen: ${many(next.filter(c => c.time >= b.start - 1e-3 && c.time < b.end - 1e-3).length)}.`);
    }

    // ── Clicks and keys ──────────────────────────────────────────────────────
    list.addEventListener('click', e => {
        const el = e.target.closest('.cue-row');
        if (!el || e.target.closest('button') || !(picking || e.ctrlKey || e.metaKey || e.shiftKey)) return;
        e.preventDefault(); e.stopPropagation();
        const all = cues().map(c => c.id), i = all.indexOf(el.dataset.id), j = all.indexOf(anchor);
        if (e.shiftKey && j >= 0) selection.add(all.slice(Math.min(i, j), Math.max(i, j) + 1));
        else selection.toggle(el.dataset.id);
        anchor = el.dataset.id;
    }, true);
    document.addEventListener('keydown', e => {
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && t.type !== 'checkbox') return;
        if (document.body.dataset.mode !== 'studio') return;
        const k = e.key.toLowerCase(), ctrl = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
        const act = ctrl && k === 'v' && clip ? paste
            : !selection.size ? null
            : ctrl && k === 'c' && !String(window.getSelection()) ? () => copy(false)
            : ctrl && k === 'x' ? () => copy(true)
            : ctrl && k === 'a' ? () => allBtn.click()
            : !ctrl && (k === 'delete' || k === 'backspace') ? remove
            : k === 'escape' ? () => selection.clear() : null;
        if (!act) return;
        e.preventDefault(); e.stopPropagation();
        act();
    }, true);

    // ── Drawing ──────────────────────────────────────────────────────────────
    function paint() {
        for (const el of document.querySelectorAll('#cue-list .cue-row, .cue-marker')) el.classList.toggle('is-selected', selection.has(el.dataset.id));
        const n = selection.size;
        bar.hidden = !(n || picking || clip);
        for (const b of [copyBtn, cutBtn, delBtn]) b.disabled = !n;
        pasteBtn.disabled = !clip;
        delBtn.textContent = n ? `Löschen (${n})` : 'Löschen';
        pick.setAttribute('aria-pressed', String(picking));
        pick.classList.toggle('is-on', picking);
    }
    selection.onChange(paint);
    const redraw = new MutationObserver(() => { selection.keep(cues().map(c => c.id)); paint(); });
    redraw.observe(list, { childList: true });
    let parts = [], key = '', next = 0;
    function fill() {
        parts = namedParts(map());
        const opts = sel => { const was = parts[+sel.value] ? sel.value : null; sel.replaceChildren(...parts.map((p, i) => new Option(`${p.label} (${formatCueTime(p.start, 0)})`, i))); if (was !== null) sel.value = was; };
        opts(from); opts(to);
        const drops = parts.map((p, i) => (p.type === 'drop' ? i : -1)).filter(i => i >= 0);
        if (drops.length > 1) { from.value = String(drops[0]); to.value = String(drops[1]); }
        row.hidden = parts.length < 2;
    }
    fill(); paint();
    let layer = null;
    return {
        frame(now) {
            if (now < next) return;
            if (!layer && (layer = document.getElementById('cue-marker-layer'))) redraw.observe(layer, { childList: true });
            next = now + 500;
            const m = map();
            const k = m ? `${m.fileName}|${m.isPlaceholder}|${(m.showParts || m.sections || []).map(p => (p.start ?? p.startTime) + p.type).join()}|${(m.beats || []).length}|${m.gridEdited ? m.beats[0].time : ''}` : '';
            if (k !== key) { key = k; fill(); }
        },
    };
}
