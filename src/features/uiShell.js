// ── Feature: Einstellungs-Oberfläche ─────────────────────────────────────────
// Glue for the redesigned sidebar (styles in src/ui.css):
//  • sections fold in/out on click or Enter (state kept in localStorage)
//  • a search field in the header filters the settings ("/" focuses it)
//  • "alle zu / auf" button
//  • sliders get a filled track and a value badge when they have none
//  • every section gets its own colour + icon (src/UiSections.js) and the
//    header a quick-jump bar with one coloured button per group
// Pure helpers live in src/UiShell.js.

import { matchesQuery, sliderPercent, formatSliderValue, sectionKey, startsOpen, COLLAPSED_KEY, FOLD_DEFAULT_KEY } from '../UiShell.js';
import { sectionStyle, groupsFor, GROUPS } from '../UiSections.js';

export const id = 'ui-shell';

export function init(host) { // eslint-disable-line no-unused-vars
    const doc = document;
    const ui = doc.getElementById('ui-container');
    if (!ui) return {};
    const store = typeof localStorage !== 'undefined' ? localStorage : null;

    const labels = () => [...ui.querySelectorAll('.controls-section-label')];
    // section title without the icon added below (keys for the folded state stay the same)
    const titleOf = l => [...l.childNodes].filter(n => !(n.classList && n.classList.contains('sec-icon'))).map(n => n.textContent).join('');
    const gridOf = label => {
        const g = label.nextElementSibling;
        return g && g.classList.contains('controls-grid') ? g : null;
    };

    // ── Folding ──
    function saveFolded() {
        const now = labels().filter(l => l.classList.contains('collapsed')).map(l => sectionKey(titleOf(l)));
        try { store && store.setItem(COLLAPSED_KEY, JSON.stringify(now)); } catch (e) { /* private mode */ }
    }
    function setFolded(label, folded) {
        const grid = gridOf(label);
        label.classList.toggle('collapsed', folded);
        if (grid) grid.classList.toggle('collapsed', folded);
        label.setAttribute('aria-expanded', String(!folded));
    }
    // First start with the tidy layout: everything folded except the main sections.
    // Sections built later (by other features) are folded as they appear, too.
    let tidy = false;
    try { tidy = !!store && store.getItem(FOLD_DEFAULT_KEY) !== '1'; } catch (e) { /* private mode */ }
    function decorate() {
        let folded = [];
        try { folded = JSON.parse((store && store.getItem(COLLAPSED_KEY)) || '[]'); } catch (e) { folded = []; }
        for (const label of labels()) {
            if (label.dataset.uiShell) continue;
            label.dataset.uiShell = '1';
            label.tabIndex = 0;
            label.setAttribute('role', 'button');
            if (tidy ? !startsOpen(titleOf(label)) : folded.includes(sectionKey(titleOf(label)))) setFolded(label, true);
            label.setAttribute('aria-expanded', String(!label.classList.contains('collapsed')));
            const st = sectionStyle(titleOf(label));
            label.dataset.group = st.group;
            label.style.setProperty('--sec', st.color);
            const icon = doc.createElement('span');
            icon.className = 'sec-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = st.icon;
            label.prepend(icon);
            const grid = gridOf(label);
            if (grid) { grid.style.setProperty('--sec', st.color); grid.dataset.group = st.group; }
        }
        ui.querySelectorAll('.card:not([data-sec])').forEach(card => {
            card.dataset.sec = '1';
            card.style.setProperty('--sec', GROUPS.light.color);
        });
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
        <span class="ui-search-icon" aria-hidden="true"></span>
        <input type="search" id="ui-search" placeholder="Einstellung suchen …  ( / )" autocomplete="off" spellcheck="false" aria-label="Einstellung suchen">
      </div>
      <button id="btn-ui-foldall" class="tl-btn" title="Alle Bereiche ein- oder ausklappen">⇕</button>`;
    const tabs = header && header.querySelector('.mode-tabs');
    if (tabs) tabs.after(tools); else if (header) header.appendChild(tools);

    // ── Quick-jump bar: one coloured button per group of sections ──
    const jump = doc.createElement('nav');
    jump.id = 'ui-jump';
    jump.setAttribute('aria-label', 'Zu einem Bereich springen');
    tools.after(jump);
    const visibleLabels = () => {
        const panel = activePanel();
        return labels().filter(l => (panel.contains(l) || l.closest('.side-section')) && getComputedStyle(l).display !== 'none');
    };
    function buildJump() {
        const ls = visibleLabels();
        const groups = groupsFor(ls.map(l => titleOf(l)));
        const key = groups.join(',');
        if (jump.dataset.key === key) return;
        jump.dataset.key = key;
        jump.innerHTML = '';
        for (const g of groups) {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'jump-btn';
            b.dataset.group = g;
            b.style.setProperty('--sec', GROUPS[g].color);
            b.title = 'Zu „' + GROUPS[g].label + '“ springen';
            b.innerHTML = `<span class="jump-icon" aria-hidden="true">${GROUPS[g].icon}</span><span>${GROUPS[g].label}</span>`;
            jump.appendChild(b);
        }
    }
    jump.addEventListener('click', e => {
        const b = e.target.closest('.jump-btn');
        if (!b) return;
        const own = visibleLabels().filter(l => l.dataset.group === b.dataset.group);
        if (!own.length) return;
        if (search.value) { search.value = ''; runSearch(); }
        own.forEach(l => setFolded(l, false));
        saveFolded();
        const top = own[0].getBoundingClientRect().top - ui.getBoundingClientRect().top;
        ui.scrollTo({ top: ui.scrollTop + top - header.offsetHeight - 2, behavior: 'smooth' });
    });
    function markActive() {
        const limit = ui.getBoundingClientRect().top + header.offsetHeight + 8;
        let cur = null;
        for (const l of visibleLabels()) { if (l.getBoundingClientRect().top <= limit) cur = l.dataset.group; }
        jump.querySelectorAll('.jump-btn').forEach(b => b.classList.toggle('active', b.dataset.group === cur));
    }
    ui.addEventListener('scroll', markActive, { passive: true });
    const search = tools.querySelector('#ui-search');
    const empty = doc.createElement('div');
    empty.id = 'ui-search-empty';
    empty.style.display = 'none';
    header.after(empty);
    // hits of the tab that is not open, one button per section
    const other = doc.createElement('div');
    other.id = 'ui-search-other';
    other.hidden = true;
    header.after(other);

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
        other.hidden = true;
        other.replaceChildren();
    }

    /** Sections of the closed tab with a hit; a click opens the tab there. Returns how many. */
    function searchOtherTab(q) {
        const inStudio = activePanel().id === 'panel-studio';
        const panel = doc.getElementById(inStudio ? 'panel-live' : 'panel-studio');
        if (!panel) return 0;
        const tab = inStudio ? 'Live' : 'Studio';
        const found = labels().filter(l => {
            const grid = panel.contains(l) && getComputedStyle(l).display !== 'none' && gridOf(l);
            return grid && (matchesQuery(titleOf(l), q) || [...grid.children].some(c => matchesQuery(itemText(c), q)));
        });
        if (!found.length) return 0;
        const head = doc.createElement('p');
        head.textContent = `Auch im Tab „${tab}“:`;
        other.append(head, ...found.map(l => {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'btn';
            b.textContent = titleOf(l).trim();
            b.style.setProperty('--sec', l.style.getPropertyValue('--sec'));
            b.addEventListener('click', () => {
                doc.getElementById(inStudio ? 'tab-live' : 'tab-studio').click(); // runs the search again there
                setTimeout(() => l.scrollIntoView({ block: 'center' }), 60);
            });
            return b;
        }));
        other.hidden = false;
        return found.length;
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
        hits += searchOtherTab(q);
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
    const afterTab = () => setTimeout(() => { runSearch(); decorate(); buildJump(); markActive(); }, 0);
    doc.getElementById('tab-live')?.addEventListener('click', afterTab);
    doc.getElementById('tab-studio')?.addEventListener('click', afterTab);
    doc.getElementById('btn-ui-level')?.addEventListener('click', afterTab);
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
    buildJump();
    ui.addEventListener('input', e => { if (e.target.type === 'range') paint(e.target); });
    if (tidy) setTimeout(() => { // all features have built their sections by now
        decorate();
        tidy = false;
        saveFolded();
        try { store.setItem(FOLD_DEFAULT_KEY, '1'); } catch (e) { /* private mode */ }
    }, 1500);
    // values also change from MIDI, presets, the phone remote …
    setInterval(() => { paintAll(); decorate(); buildJump(); }, 500);

    return {
        refresh: () => { decorate(); paintAll(); buildJump(); },
    };
}
