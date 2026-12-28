// ── Feature: Beat-Raster per Klick korrigieren ───────────────────────────────
// In long songs the grid can slowly run away from the music. „Raster ✎“ in the
// timeline opens a zoomed view with the waveform, the drum hits and the beat
// lines. A click on a drum hit says "a beat is here"; the grid is pulled along
// and with it the cues, song parts and the camera path. „Die 1 hier“ sets the
// first beat of a bar. A click sound on every beat makes errors audible.
// Logic: src/GridWarp.js

import { moveSong, nearestBeat, pinBeat, snapToHit } from '../GridWarp.js';
import { button } from '../ExtrasUi.js';
import { formatCueTime } from '../Cues.js';

export const id = 'grid-editor';

const H = 120, MIN_SPAN = 2, MAX_SPAN = 60;

export function init(host) {
    const bar = document.getElementById('song-timeline'), openBtn = document.getElementById('btn-grid-editor');
    if (!bar || !openBtn) return {};

    const panel = document.createElement('div');
    panel.id = 'grid-editor';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Beat-Raster korrigieren');
    panel.innerHTML = `<div class="ge-head"><b>Beat-Raster korrigieren</b>
        <span class="hint">Klick auf einen Trommelschlag: Dort sitzt ein Beat. Mausrad: Zoom, Ziehen: verschieben, Shift: ohne Einrasten.</span></div>
        <canvas height="${H}" tabindex="0" aria-label="Wellenform mit Beat-Raster"></canvas><div class="ge-foot btn-row"></div>`;
    const canvas = panel.querySelector('canvas'), g = canvas.getContext('2d'), foot = panel.querySelector('.ge-foot');
    bar.append(panel);

    let center = 0, span = 8, follow = true, one = false, click = false, hover = null, drag = null, dirty = true;
    let undo = [], undoMap = null;
    const tick = document.createElement('label');
    tick.className = 'toggle';
    const tickBox = Object.assign(document.createElement('input'), { type: 'checkbox', id: 'param-grid-click' });
    tick.append(tickBox, ' Klick-Ton auf jedem Beat');
    tickBox.addEventListener('change', () => { click = tickBox.checked; });
    const oneBtn = button('Die 1 hier', { cls: 'tl-btn', id: 'btn-grid-one', title: 'Danach auf den ersten Schlag eines Taktes klicken', onClick: () => { one = !one; sync(); } });
    const undoBtn = button('Rückgängig', { cls: 'tl-btn', id: 'btn-grid-undo', onClick: () => restore(undo.pop()) });
    const resetBtn = button('Alles zurück', { cls: 'tl-btn', id: 'btn-grid-reset', title: 'Zurück zum Raster von vor dem Öffnen', onClick: () => { const first = undo[0]; undo = []; restore(first); } });
    const status = document.createElement('span');
    status.className = 'hint';
    status.setAttribute('aria-live', 'polite');
    foot.append(oneBtn, undoBtn, resetBtn, tick, status, button('Fertig', { cls: 'tl-btn', onClick: () => toggle(false) }));

    const dur = () => { const b = host.song.buffer(); return b ? b.duration : 0; };
    const ready = () => { const m = host.song.map(); return !!(m && m.beats && m.beats.length > 8 && dur()); };
    function sync() {
        oneBtn.classList.toggle('on', one);
        oneBtn.setAttribute('aria-pressed', String(one));
        undoBtn.disabled = resetBtn.disabled = !undo.length;
        dirty = true;
    }
    function toggle(on) {
        if (on && !ready()) { alert('Erst einen Song laden und die Analyse abwarten.'); return; }
        panel.hidden = !on;
        openBtn.setAttribute('aria-expanded', String(on));
        if (!on) { one = false; return; }
        if (undoMap !== host.song.map()) { undoMap = host.song.map(); undo = []; }
        center = host.song.position();
        follow = true;
        status.textContent = '';
        sync();
        canvas.focus({ preventScroll: true });
    }
    openBtn.addEventListener('click', () => toggle(panel.hidden));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { e.stopPropagation(); toggle(false); openBtn.focus(); } }, true);

    // ── Editing ──────────────────────────────────────────────────────────────
    const COPY = ['cues', 'sections', 'showParts', 'cameraPath'];
    const snapshot = m => ({ beats: m.beats, gridPins: m.gridPins, ...Object.fromEntries(COPY.map(k => [k, m[k] && m[k].map(x => ({ ...x }))])) });
    function restore(s) {
        const map = host.song.map();
        if (!s || !map || map !== undoMap) return;
        host.song.editGrid(() => { for (const k in s) { if (s[k] === undefined) delete map[k]; else map[k] = s[k]; } });
        status.textContent = 'Zurückgenommen.';
        sync();
    }
    function pin(t, free) {
        const map = host.song.map();
        if (!ready()) return;
        const on = map.stems && map.stems.onsets, reach = Math.min(0.06, span * 0.01);
        const at = free ? t : snapToHit(t, on && on.kick && on.kick.times, reach);
        const i = nearestBeat(map.beats, at), ms = Math.round((at - map.beats[i].time) * 1000);
        const r = pinBeat(map, at, { one, duration: dur() });
        if (!r) { status.textContent = 'Hier geht das nicht: Der Klick liegt zu nah an einer früheren Korrektur.'; return; }
        const old = snapshot(map);
        host.song.editGrid(() => { moveSong(map, r.move); map.beats = r.beats; map.gridPins = r.gridPins; });
        undo.push(old);
        status.textContent = `${one ? 'Die 1 sitzt jetzt' : 'Beat sitzt jetzt'} bei ${formatCueTime(at, 2)} (${ms > 0 ? '+' : ''}${ms} ms). Tempo: ${map.bpm} BPM.`;
        one = false;
        sync();
    }

    // ── View ─────────────────────────────────────────────────────────────────
    const x2t = x => center - span / 2 + x / Math.max(1, canvas.clientWidth) * span;
    canvas.addEventListener('pointerdown', e => { if (e.button) return; drag = { x: e.clientX, c: center, moved: false }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
        hover = e.offsetX; dirty = true;
        if (!drag) return;
        if (Math.abs(e.clientX - drag.x) > 4) drag.moved = true;
        if (drag.moved) { follow = false; center = Math.max(0, Math.min(dur(), drag.c - (e.clientX - drag.x) / canvas.clientWidth * span)); }
    });
    canvas.addEventListener('pointerup', e => { if (drag && !drag.moved) { follow = false; pin(x2t(e.offsetX), e.shiftKey); } drag = null; });
    canvas.addEventListener('pointercancel', () => { drag = null; });
    canvas.addEventListener('pointerleave', () => { hover = null; dirty = true; });
    canvas.addEventListener('wheel', e => {
        e.preventDefault();
        const t = x2t(e.offsetX), next = Math.max(MIN_SPAN, Math.min(MAX_SPAN, span * Math.exp(e.deltaY * 0.0015)));
        center = t + (center - t) * next / span;
        span = next; dirty = true;
    }, { passive: false });
    canvas.addEventListener('keydown', e => {
        const step = { ArrowLeft: -span / 8, ArrowRight: span / 8 }[e.key];
        if (!step) return;
        e.preventDefault(); e.stopPropagation();
        follow = false; center = Math.max(0, Math.min(dur(), center + step)); dirty = true;
    });

    function draw() {
        const map = host.song.map(), buf = host.song.buffer(), w = canvas.clientWidth, dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(H * dpr); }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = '#101114'; g.fillRect(0, 0, w, H);
        const t0 = x2t(0), t1 = x2t(w), X = t => (t - t0) / span * w;
        // waveform
        const data = buf.getChannelData(0), sr = buf.sampleRate;
        g.fillStyle = '#4b5160';
        for (let x = 0; x < w; x++) {
            const a = Math.max(0, Math.floor((t0 + x / w * span) * sr)), b = Math.min(data.length, Math.ceil((t0 + (x + 1) / w * span) * sr));
            let p = 0;
            for (let i = a, st = Math.max(1, Math.floor((b - a) / 40)); i < b; i += st) p = Math.max(p, Math.abs(data[i]));
            const h = p * (H - 46);
            g.fillRect(x, (H + 6 - h) / 2, 1, Math.max(1, h));
        }
        // drum hits
        const on = map.stems && map.stems.onsets;
        const hits = (o, color, y) => { if (!o) return; g.fillStyle = color; for (let i = 0; i < o.times.length; i++) { const t = o.times[i]; if (t < t0) continue; if (t > t1) break; g.globalAlpha = 0.35 + 0.65 * Math.min(1, o.strength ? o.strength[i] : 1); g.fillRect(X(t) - 1.5, y, 3, 9); } g.globalAlpha = 1; };
        hits(on && on.kick, '#ff8a3d', H - 12);
        hits(on && on.snare, '#58b8ff', H - 22);
        // beats
        g.font = '11px system-ui, sans-serif';
        for (let i = nearestBeat(map.beats, Math.max(0, t0)); i < map.beats.length && map.beats[i].time <= t1; i++) {
            const b = map.beats[i], x = Math.round(X(b.time));
            if (!b.isDownbeat && span > 30) continue;
            g.fillStyle = b.isDownbeat ? '#ffd400' : 'rgba(255,255,255,.55)';
            g.fillRect(x, b.isDownbeat ? 0 : 14, b.isDownbeat ? 2 : 1, H);
            if (b.isDownbeat) g.fillText(`Takt ${b.bar + 1}`, x + 5, 11);
        }
        // corrections made so far
        g.fillStyle = '#5dff9b';
        for (const p of map.gridPins || []) if (p >= t0 && p <= t1) { const x = X(p); g.beginPath(); g.moveTo(x - 6, 14); g.lineTo(x + 6, 14); g.lineTo(x, 24); g.fill(); }
        const now = X(host.song.position());
        if (now >= 0 && now <= w) { g.fillStyle = '#ff3b6b'; g.fillRect(now, 0, 2, H); }
        if (hover !== null && !(drag && drag.moved)) { g.fillStyle = one ? '#ffd400' : 'rgba(93,255,155,.8)'; g.fillRect(hover, 14, 1, H); }
    }

    // ── Click sound ──────────────────────────────────────────────────────────
    let clicked = -1;
    function clicks(t) {
        const ctx = host.audio.effectCtx(), map = host.song.map();
        if (!ctx) return;
        for (let i = nearestBeat(map.beats, t); i < map.beats.length && map.beats[i].time < t + 0.12; i++) {
            const b = map.beats[i];
            if (b.time < t || Math.abs(b.time - clicked) < 0.05) continue;
            clicked = b.time;
            const osc = ctx.createOscillator(), vol = ctx.createGain(), at = ctx.currentTime + (b.time - t);
            osc.frequency.value = b.isDownbeat ? 1760 : 1175;
            vol.gain.setValueAtTime(0.25, at);
            vol.gain.exponentialRampToValueAtTime(0.001, at + 0.04);
            osc.connect(vol).connect(ctx.destination);
            osc.start(at); osc.stop(at + 0.05);
        }
    }

    let lastPos = -1;
    return {
        frame() {
            if (panel.hidden) return;
            if (!ready() || host.song.map() !== undoMap) { toggle(false); return; }
            const pos = host.song.position(), playing = host.song.playing();
            if (playing && click) clicks(host.song.time());
            else clicked = -1;
            if (pos !== lastPos) {
                if (Math.abs(pos - lastPos) > 1) follow = true; // jumped in the song
                lastPos = pos; dirty = true;
                if (follow && !drag) center = pos;
            }
            if (!dirty) return;
            dirty = false;
            draw();
        },
    };
}
