// ── Feature: Cues in der Timeline ────────────────────────────────────────────
// The show's cues appear as coloured markers on the waveform at the bottom.
// Drag a marker to move the cue (snaps to the beat, hold Shift for free),
// click to jump there, right-click to delete it. Switch in „Cue-Liste“.

import { CUE_MARKER_COLORS, snapToBeat } from '../ShowExtras.js';
import { extras, switchRow, gridOf, toggleList } from '../ExtrasUi.js';

export const id = 'cue-timeline';

import { cueText } from '../CueText.js';
import { shiftCues } from '../CueBlocks.js';
import { selection } from '../CueSelection.js';

const LETTERS = { pattern: 'M', color: 'F', blackout: 'B', strobe: 'S', drop: 'D', pyro: 'P', co2: 'C', fireworks: 'W', led: 'L', laser: 'E' };

export function init(host) {
    const CFG = extras(host.CFG);
    const content = document.getElementById('timeline-content');
    const canvas = document.getElementById('timeline-canvas');
    if (!content || !canvas) return {};

    const grid = gridOf('btn-cue-add');
    if (grid) {
        const list = toggleList([switchRow(CFG, {
            id: 'param-cue-markers', key: 'cueMarkers', label: 'Cues in der Timeline zeigen',
            title: 'Cues als farbige Marker auf der Wellenform unten. Ziehen = verschieben, Klick = hinspringen, Rechtsklick = löschen.',
        })], { grid, prepend: true });
        list.style.marginBottom = '4px';
    }

    const layer = document.createElement('div');
    layer.id = 'cue-marker-layer';
    content.appendChild(layer);

    let drag = null, lastKey = '';
    const dur = () => { const b = host.song.buffer(); return b ? b.duration : 0; };

    function render(force = false) {
        const map = host.song.map();
        const cues = (CFG.cueMarkers && map && map.cues) || [];
        const d = dur();
        const key = d + '|' + canvas.clientWidth + '|' + cues.map(c => c.id + ':' + c.time + c.action + (c.value && typeof c.value === 'object' ? JSON.stringify(c.value) : c.value)).join(',');
        if (!force && key === lastKey) return;
        lastKey = key;
        layer.style.width = canvas.clientWidth + 'px';
        layer.innerHTML = '';
        if (!d) return;
        for (const c of cues) {
            const m = document.createElement('div');
            m.className = 'cue-marker';
            m.dataset.id = c.id;
            m.style.left = (c.time / d * 100) + '%';
            m.style.setProperty('--cue', CUE_MARKER_COLORS[c.action] || '#ffd400');
            m.textContent = LETTERS[c.action] || '?';
            m.title = `${cueText(c, host.stage.getPatterns())}\nZiehen: verschieben (Shift: ohne Raster)\nKlick: hinspringen · Strg+Klick: auswählen · Rechtsklick: löschen`;
            layer.appendChild(m);
        }
    }

    function timeAt(clientX, free) {
        const r = canvas.getBoundingClientRect();
        const t = Math.max(0, Math.min(dur(), (clientX - r.left) / Math.max(1, r.width) * dur()));
        const map = host.song.map();
        return free ? t : snapToBeat(t, map && map.beats);
    }

    layer.addEventListener('pointerdown', e => {
        const m = e.target.closest('.cue-marker');
        if (!m || e.button !== 0) return;
        if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); selection.toggle(m.dataset.id); return; }
        e.preventDefault();
        e.stopPropagation();
        drag = { el: m, id: m.dataset.id, x0: e.clientX, moved: false };
        m.setPointerCapture(e.pointerId);
    });
    layer.addEventListener('pointermove', e => {
        if (!drag) return;
        if (Math.abs(e.clientX - drag.x0) > 3) drag.moved = true;
        if (!drag.moved) return;
        drag.time = timeAt(e.clientX, e.shiftKey);
        drag.el.style.left = (drag.time / dur() * 100) + '%';
        drag.el.classList.add('dragging');
    });
    layer.addEventListener('pointerup', () => {
        if (!drag) return;
        const map = host.song.map();
        const cue = map && map.cues && map.cues.find(c => c.id === drag.id);
        if (cue && drag.moved && drag.time != null) {
            // a selected cue takes the others along
            const ids = selection.has(cue.id) ? selection.ids() : [cue.id];
            map.cues = shiftCues(map.cues, ids, drag.time - cue.time, dur());
            host.song.saveMap();
        } else if (cue) {
            host.song.seek(cue.time);
        }
        drag = null;
        render(true);
    });
    layer.addEventListener('contextmenu', e => {
        const m = e.target.closest('.cue-marker');
        if (!m) return;
        e.preventDefault();
        const map = host.song.map();
        if (!map || !map.cues) return;
        map.cues = map.cues.filter(c => c.id !== m.dataset.id);
        host.song.saveMap();
        render(true);
    });
    document.getElementById('param-cue-markers')?.addEventListener('change', () => { render(true); });

    let next = 0;
    return {
        frame(now) {
            if (now < next || drag) return;
            next = now + 250;
            render();
        },
    };
}
