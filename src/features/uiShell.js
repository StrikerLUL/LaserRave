// ── Feature: Einstellungs-Oberfläche ─────────────────────────────────────────
// Glue for the redesigned sidebar (styles in src/ui.css):
//  • sections fold in/out on click or Enter (state kept in localStorage)
//  • a search field in the header filters the settings ("/" focuses it)
//  • "alle zu / auf" button
//  • sliders get a filled track and a value badge when they have none
// Pure helpers live in src/UiShell.js.

import { matchesQuery, sliderPercent, formatSliderValue, sectionKey, COLLAPSED_KEY } from '../UiShell.js';

export const id = 'ui-shell';

export function init(host) { // eslint-disable-line no-unused-vars
    const doc = document;
    const ui = doc.getElementById('ui-container');
    if (!ui) return {};
    const store = typeof localStorage !== 'undefined' ? localStorage : null;

    const labels = () => [...ui.querySelectorAll('.controls-section-label')];
    const gridOf = label => {
        const g = label.nextElementSibling;
        return g && g.classList.contains('controls-grid') ? g : null;
    };

    // ── Folding ──
    function saveFolded() {
        const now = labels().filter(l => l.classList.contains('collapsed')).map(l => sectionKey(l.textContent));
        try { store && store.setItem(COLLAPSED_KEY, JSON.stringify(now)); } catch (e) { /* private mode */ }
    }
    function setFolded(label, folded) {
        const grid = gridOf(label);
        label.classList.toggle('collapsed', folded);
        if (grid) grid.classList.toggle('collapsed', folded);
        label.setAttribute('aria-expanded', String(!folded));
    }
    function decorate() {
        let folded = [];
        try { folded = JSON.parse((store && store.getItem(COLLAPSED_KEY)) || '[]'); } catch (e) { folded = []; }
        for (const label of labels()) {
            if (label.dataset.uiShell) continue;
            label.dataset.uiShell = '1';
            label.tabIndex = 0;
            label.setAttribute('role', 'button');
            if (folded.includes(sectionKey(label.textContent))) setFolded(label, true);
            label.setAttribute('aria-expanded', String(!label.classList.contains('collapsed')));
        }
    }
    decorate();

    ui.addEventListener('click', e => {
        const label = e.target.closest('.controls-section-label');
        if (!label || !ui.contains(label) || e.target.closest('input, select, button, a')) return;
        if (ui.classList.contains('searching')) return; // sections are forced open while searching
        setFolded(label, !label.classList.contains('collapsed'));
        saveFolded();
    });
    ui.addEventListener('keydown', e => {
        const label = e.target.closest && e.target.closest('.controls-section-label');
        if (!label || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        e.stopPropagation();
        label.click();
    });

    // ── Header tools: search + fold all ──
    const header = ui.querySelector('header');
    const tools = doc.createElement('div');
    tools.id = 'ui-tools';
    tools.innerHTML = `
      <div class="ui-search-wrap">
        <span class="ui-search-icon" aria-hidden="true">🔍</span>
        <input type="search" id="ui-search" placeholder="Einstellung suchen …  ( / )" autocomplete="off" spellcheck="false" aria-label="Einstellung suchen">
      </div>
      <button id="btn-ui-foldall" class="tl-btn" title="Alle Bereiche ein- oder ausklappen">⇕</button>`;
    const tabs = header && header.querySelector('.mode-tabs');
    if (tabs) tabs.after(tools); else if (header) header.appendChild(tools);
    const search = tools.querySelector('#ui-search');
    const empty = doc.createElement('div');
    empty.id = 'ui-search-empty';
    empty.style.display = 'none';
    ui.appendChild(empty);

    tools.querySelector('#btn-ui-foldall').addEventListener('click', () => {
        const panel = activePanel();
        const own = labels().filter(l => panel.contains(l) && l.getClientRects().length);
        const anyOpen = own.some(l => !l.classList.contains('collapsed'));
        own.forEach(l => setFolded(l, anyOpen));
        saveFolded();
    });

    function activePanel() {
        const studio = doc.getElementById('panel-studio');
        return studio && !studio.classList.contains('hidden') ? studio : doc.getElementById('panel-live');
    }

    const itemText = el => [el.textContent, el.title, ...[...el.querySelectorAll('[title],[placeholder]')].map(x => x.title || x.placeholder)].join(' ');

    function clearSearch() {
        ui.classList.remove('searching');
        ui.querySelectorAll('.search-miss').forEach(el => el.classList.remove('search-miss'));
        ui.querySelectorAll('.search-open').forEach(el => el.classList.remove('search-open'));
        empty.style.display = 'none';
    }

    function runSearch() {
        const q = search.value;
        clearSearch();
        if (!q.trim()) return;
        decorate();
        ui.classList.add('searching');
        let hits = 0;
        const scopes = [activePanel(), ...ui.querySelectorAll('.side-section')].filter(Boolean);
        for (const scope of scopes) {
            for (const child of [...scope.children]) {
                if (child.classList.contains('controls-section-label') || child.classList.contains('controls-grid')) continue;
                if (child.classList.contains('side-section')) continue;
                if (!matchesQuery(itemText(child), q)) child.classList.add('search-miss');
                else if (child.getClientRects().length || child.classList.contains('card')) hits++;
            }
            for (const label of labels().filter(l => l.parentElement === scope)) {
                const grid = gridOf(label);
                if (!grid) continue;
                if (getComputedStyle(label).display === 'none') continue; // simple mode hides pro sections
                if (matchesQuery(label.textContent, q)) {
                    grid.classList.add('search-open');
                    hits++;
                    continue;
                }
                let any = false;
                for (const item of [...grid.children]) {
                    if (matchesQuery(itemText(item), q)) any = true;
                    else item.classList.add('search-miss');
                }
                if (any) { grid.classList.add('search-open'); hits++; }
                else { label.classList.add('search-miss'); grid.classList.add('search-miss'); }
            }
        }
        if (!hits) {
            const simple = doc.body.classList.contains('ui-simple');
            empty.textContent = simple
                ? `Nichts gefunden für „${q.trim()}“. Im Profi-Modus gibt es mehr Einstellungen.`
                : `Nichts gefunden für „${q.trim()}“.`;
            empty.style.display = '';
        }
    }
    search.addEventListener('input', runSearch);
    search.addEventListener('keydown', e => {
        e.stopPropagation(); // typing here must not trigger show shortcuts
        if (e.key === 'Escape') { search.value = ''; runSearch(); search.blur(); }
    });
    search.addEventListener('keyup', e => e.stopPropagation());
    doc.getElementById('tab-live')?.addEventListener('click', () => setTimeout(runSearch, 0));
    doc.getElementById('tab-studio')?.addEventListener('click', () => setTimeout(runSearch, 0));
    doc.addEventListener('keydown', e => {
        if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
        const t = doc.activeElement && doc.activeElement.tagName;
        if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
        if (ui.style.display === 'none') return;
        e.preventDefault();
        search.focus();
        search.select();
    }, true);

    // ── Sliders: filled track + value badge ──
    const sliders = new Map(); // input → badge (or null)
    function attachBadges() {
        for (const r of ui.querySelectorAll('input[type="range"]')) {
            if (sliders.has(r)) continue;
            let badge = null;
            const group = r.closest('.control-group');
            const label = group && [...group.children].find(c => c.tagName === 'LABEL' && !c.classList.contains('toggle'));
            if (label && !label.querySelector('span') && !label.contains(r)) {
                badge = doc.createElement('span');
                badge.className = 'val auto';
                label.appendChild(badge);
            }
            sliders.set(r, badge);
        }
    }
    const last = new WeakMap();
    function paint(r) {
        const key = r.value + '|' + r.min + '|' + r.max;
        if (last.get(r) === key) return;
        last.set(r, key);
        r.style.setProperty('--fill', sliderPercent(r.min || 0, r.max || 100, r.value).toFixed(1) + '%');
        const badge = sliders.get(r);
        if (badge) badge.textContent = formatSliderValue(r.value, r.step || 1);
    }
    function paintAll() {
        attachBadges();
        for (const r of sliders.keys()) paint(r);
    }
    paintAll();
    ui.addEventListener('input', e => { if (e.target.type === 'range') paint(e.target); });
    // values also change from MIDI, presets, the phone remote …
    setInterval(paintAll, 500);

    return {
        refresh: () => { decorate(); paintAll(); },
    };
}
