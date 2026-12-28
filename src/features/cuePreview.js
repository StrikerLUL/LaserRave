// ── Feature: Laser-Vorschau im Cue-Editor ────────────────────────────────────
// Under the cue controls a small picture shows at once how the lasers look
// with the chosen pattern, colour or single-laser cue: at the cue's time, or
// at the playhead. Pointing at a cue marker in the timeline shows the look
// there. Calculation and drawing: src/LaserPreview.js

import { beamsAt, drawBeams, withDraft } from '../LaserPreview.js';
import { extras, switchRow, toggleList } from '../ExtrasUi.js';

export const id = 'cue-preview';

const FRAME_MS = 50;       // 20 pictures per second are plenty for a sketch
const LOOP_BEATS = 16;     // the preview runs over four bars, then again
const SHOWN = new Set(['pattern', 'color', 'laser', 'strobe', 'blackout', 'drop']);

function canvasOf(cls, w, h) {
    const c = document.createElement('canvas');
    c.className = cls;
    const k = Math.min(2, window.devicePixelRatio || 1);
    c.width = w * k; c.height = h * k;
    return c;
}

export function init(host) {
    const CFG = extras(host.CFG);
    const anchor = document.getElementById('cue-edit-row');
    if (!anchor) return {};

    const canvas = canvasOf('cue-preview', 320, 150);
    canvas.title = 'So sehen die Laser mit diesem Cue aus';
    const box = toggleList([switchRow(CFG, {
        id: 'param-cue-preview', key: 'cuePreview', label: 'Laser-Vorschau',
        title: 'Zeigt sofort, wie die Laser mit dem gewählten Muster, der Farbe oder dem Laser-Cue aussehen. Auch beim Zeigen auf einen Cue in der Timeline.',
        onChange: on => { canvas.hidden = !on; },
    })], { after: anchor });
    box.after(canvas);
    canvas.hidden = !CFG.cuePreview;

    const tip = document.createElement('div');
    tip.id = 'cue-tip';
    tip.hidden = true;
    const tipCanvas = canvasOf('', 256, 144), tipText = document.createElement('div');
    tip.append(tipCanvas, tipText);
    document.body.append(tip);
    let hover = null, hoverSince = 0;

    const layer = document.getElementById('timeline-content');
    layer?.addEventListener('pointerover', e => {
        const m = e.target.closest?.('.cue-marker');
        const cue = m && (host.song.map()?.cues || []).find(c => c.id === m.dataset.id);
        if (!cue || !CFG.cuePreview || !SHOWN.has(cue.action)) { hover = null; tip.hidden = true; return; }
        hover = cue; hoverSince = performance.now();
        tipText.textContent = m.title.split('\n')[0];
        const r = m.getBoundingClientRect();
        tip.hidden = false;
        tip.style.left = Math.max(4, Math.min(window.innerWidth - 268, r.left - 128)) + 'px';
        tip.style.bottom = (window.innerHeight - r.top + 8) + 'px';
    });
    layer?.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; });
    layer?.addEventListener('pointerdown', () => { hover = null; tip.hidden = true; });

    function paint(c, cues, t) {
        const map = host.song.map();
        drawBeams(c.getContext('2d'), c.width, c.height, beamsAt(map, cues, t, { patterns: host.stage.getPatterns(), spread: CFG.spread, bright: true }));
    }
    const loop = (from, since) => {
        const beat = 60 / (host.song.map()?.bpm || 120);
        return from + (performance.now() - since) / 1000 % (LOOP_BEATS * beat);
    };

    let next = 0, lastDraft = '', since = 0;
    return {
        frame(now) {
            if (now < next) return;
            next = now + FRAME_MS;
            const map = host.song.map();
            if (hover && !tip.hidden) paint(tipCanvas, map.cues, loop(hover.time + 0.01, hoverSince));
            // only while the section is open and on screen
            if (!CFG.cuePreview || !canvas.offsetParent) return;
            const r = canvas.getBoundingClientRect();
            if (r.bottom < 0 || r.top > window.innerHeight) return;
            const draft = host.cues.draft();
            const start = draft.time ?? host.song.position();
            const key = draft.action + JSON.stringify(draft.value) + draft.beats + (host.song.playing() ? '' : start);
            if (key !== lastDraft) { lastDraft = key; since = now; }
            const t0 = host.song.playing() ? host.song.position() : start;
            const show = SHOWN.has(draft.action) ? draft : null;
            const cues = withDraft(host.cues.active(), show, t0);
            const t = host.song.playing() ? t0 : loop(t0, since);
            // strobe and blackout only last their beats: repeat them
            paint(canvas, cues, show && draft.beats && ['strobe', 'blackout'].includes(draft.action) ? t0 + (t - t0) % ((draft.beats + 4) * 60 / (map?.bpm || 120)) : t);
        },
    };
}
