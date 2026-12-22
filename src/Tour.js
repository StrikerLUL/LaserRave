// First-steps tour: a few cards that point at the controls that matter, plus
// the "simple / pro" switch that hides the advanced panel sections.

export const TOUR_KEY = 'laserrave.tour.v1';
export const UI_LEVEL_KEY = 'laserrave.uilevel.v1';

/** target: element id to highlight (first one found), tab: switch to that tab first */
export const TOUR_STEPS = [
    { target: ['audio-upload', 'btn-upload'], title: '1 · Song laden', text: 'Lade einen MP3- oder WAV-Song. LaserRave analysiert Tempo, Takte, Drops und Tonart, beim zweiten Mal sofort aus dem Speicher.' },
    { target: ['btn-play-pause'], title: '2 · Abspielen', text: 'Mit Abspielen (oder der Leertaste) startet die Show. Die Laser folgen Beat, Takt und Drops automatisch.' },
    { target: ['tab-live', 'tab-studio'], title: '3 · Live und Studio', text: 'Live ist für die Show: Helligkeit, Tempo, Farben. Im Studio programmierst du Cues, eigene Muster und einzelne Laser.' },
    { target: ['param-sync-offset'], title: '4 · Synchron halten', text: 'Laufen die Laser bei Bluetooth-Boxen hinterher, schiebe den Sync-Offset nach rechts.' },
    { target: ['btn-cue-add', 'cue-list'], tab: 'studio', title: '5 · Show programmieren', text: 'Setze am Abspielkopf Cues für Muster, Farben, Blackout, Strobo oder Drops. Sie werden pro Song gespeichert.' },
    { target: ['param-dmx-enabled'], tab: 'live', title: '6 · Echte Laser', text: 'Mit der DMX-Brücke (npm run bridge) steuert LaserRave echte Laser und Moving Heads über Art-Net.' },
    { target: ['btn-help-tour'], title: 'Fertig', text: 'Unter „Tasten“ siehst du alle Tastenkürzel, mit „Einfach/Profi“ blendest du die vielen Profi-Einstellungen aus oder ein. Die Tour startest du hier jederzeit neu.' },
];

/** Ids inside a panel section that mark it as a "pro" section. */
export const PRO_SECTION_ANCHORS = [
    'param-performance-tier', 'param-dmx-enabled', 'param-ledbars', 'param-haze', 'param-autocam',
    'param-pyro', 'param-laserwriter-enable', 'pe-list', 'btn-select-all', 'param-fx-vhs',
];

export function shouldShowTour(storage) {
    try { return !storage || storage.getItem(TOUR_KEY) !== 'done'; } catch (e) { return false; }
}
export function markTourDone(storage) {
    try { storage && storage.setItem(TOUR_KEY, 'done'); } catch (e) { /* private mode */ }
}
export function loadUiLevel(storage) {
    try { return storage && storage.getItem(UI_LEVEL_KEY) === 'simple' ? 'simple' : 'pro'; } catch (e) { return 'pro'; }
}
export function saveUiLevel(storage, level) {
    try { storage && storage.setItem(UI_LEVEL_KEY, level === 'simple' ? 'simple' : 'pro'); } catch (e) { /* ignore */ }
}

/** Marks every panel section whose grid contains a pro anchor; returns how many. */
export function tagProSections(doc) {
    let n = 0;
    doc.querySelectorAll('.controls-section-label').forEach(label => {
        const grid = label.nextElementSibling;
        if (!grid) return;
        if (PRO_SECTION_ANCHORS.some(id => grid.querySelector('#' + id))) {
            label.classList.add('pro-only');
            grid.classList.add('pro-only');
            n++;
        }
    });
    return n;
}

export function applyUiLevel(doc, level) {
    doc.body.classList.toggle('ui-simple', level === 'simple');
}

function firstTarget(doc, ids) {
    for (const id of ids) {
        const el = doc.getElementById(id);
        if (el && el.getClientRects().length) return el;
    }
    for (const id of ids) { const el = doc.getElementById(id); if (el) return el; }
    return null;
}

/**
 * Runs the tour. hooks.switchTab(name) is called for steps that need a tab.
 * Returns a function that ends the tour.
 */
export function startTour(doc, hooks = {}, steps = TOUR_STEPS) {
    let i = 0;
    const shade = doc.createElement('div');
    shade.id = 'tour-shade';
    const ring = doc.createElement('div');
    ring.id = 'tour-ring';
    const card = doc.createElement('div');
    card.id = 'tour-card';
    card.setAttribute('role', 'dialog');
    doc.body.append(shade, ring, card);

    const end = () => {
        shade.remove(); ring.remove(); card.remove();
        doc.removeEventListener('keydown', onKey, true);
        if (hooks.onEnd) hooks.onEnd();
    };
    const onKey = e => {
        if (e.key === 'Escape') { e.stopPropagation(); end(); }
        else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); go(i + 1); }
        else if (e.key === 'ArrowLeft') { e.stopPropagation(); e.preventDefault(); go(i - 1); }
    };
    doc.addEventListener('keydown', onKey, true);

    function go(n) {
        if (n >= steps.length) { end(); return; }
        i = Math.max(0, n);
        const st = steps[i];
        if (st.tab && hooks.switchTab) hooks.switchTab(st.tab);
        const el = firstTarget(doc, st.target);
        const grid = el && el.closest && el.closest('.controls-grid.collapsed');
        if (grid && grid.previousElementSibling) grid.previousElementSibling.click(); // unfold the section it is in
        const label = el && el.tagName === 'INPUT' && el.type === 'file' && el.closest('label') ? el.closest('label') : el;
        if (label && label.scrollIntoView) label.scrollIntoView({ block: 'center' }); // instant, so the ring below measures the final position
        setTimeout(() => {
            const r = label && label.getClientRects().length ? label.getBoundingClientRect() : null;
            if (r) {
                Object.assign(ring.style, { display: 'block', left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
            } else ring.style.display = 'none';
            const vw = doc.documentElement.clientWidth, vh = doc.documentElement.clientHeight;
            const cw = 320;
            let left = r ? r.right + 18 : (vw - cw) / 2;
            if (left + cw > vw - 10) left = r ? Math.max(10, r.left - cw - 18) : 10;
            let top = r ? Math.max(10, Math.min(r.top, vh - 200)) : vh / 3;
            Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
        }, 250);
        card.innerHTML = '';
        const h = doc.createElement('h3'); h.textContent = st.title;
        const p = doc.createElement('p'); p.textContent = st.text;
        const nav = doc.createElement('div'); nav.className = 'tour-nav';
        const mk = (txt, fn, cls = '') => { const b = doc.createElement('button'); b.textContent = txt; b.className = 'tl-btn ' + cls; b.addEventListener('click', fn); return b; };
        nav.append(
            mk('Überspringen', end),
            mk('Zurück', () => go(i - 1), i === 0 ? 'tour-hidden' : ''),
            mk(i === steps.length - 1 ? 'Los geht’s' : 'Weiter', () => go(i + 1), 'tour-primary'),
        );
        const dots = doc.createElement('div'); dots.className = 'tour-dots'; dots.textContent = `${i + 1} / ${steps.length}`;
        card.append(h, p, dots, nav);
    }
    go(0);
    return end;
}
