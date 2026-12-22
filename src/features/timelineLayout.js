// ── Feature: Timeline einklappen ─────────────────────────────────────────────
// The timeline covered the bottom third of a laptop screen. Now it is low in
// the Live tab, higher in the Studio, folds to one line with „▾ Timeline“ and
// remembers the height it was dragged to (per tab). Logic: src/TimelineLayout.js

import { sanitizeTimeline, timelineHeight, TIMELINE_KEY } from '../TimelineLayout.js';

export const id = 'timeline-layout';

export function init(host) {
    const bar = document.getElementById('song-timeline');
    const btn = document.getElementById('btn-tl-fold');
    if (!bar || !btn) return {};
    let state;
    try { state = sanitizeTimeline(JSON.parse(localStorage.getItem(TIMELINE_KEY) || '{}')); } catch (_) { state = sanitizeTimeline({}); }
    const save = () => { try { localStorage.setItem(TIMELINE_KEY, JSON.stringify(state)); } catch (_) { /* private mode */ } };
    const mode = () => (document.body.dataset.mode === 'studio' ? 'studio' : 'live');

    function apply() {
        const h = timelineHeight(state, mode(), window.innerHeight);
        bar.classList.toggle('folded', h === null);
        bar.style.height = h === null ? 'auto' : h + 'px';
        btn.textContent = h === null ? '▴ Timeline' : '▾ Timeline';
        btn.setAttribute('aria-expanded', String(h !== null));
    }
    btn.addEventListener('click', () => { state.folded = !state.folded; save(); apply(); });
    bar.addEventListener('timeline-resized', e => {
        state[mode()] = sanitizeTimeline({ live: e.detail }).live;
        save();
    });
    window.addEventListener('resize', apply);
    new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ['data-mode'] });
    apply();
    return {};
}
