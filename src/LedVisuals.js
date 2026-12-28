// ═══════════════════════════════════════════════════════════════════════
//  LED-wall visuals — moving pictures for the LED walls that follow the music
//
//  Every visual draws one frame onto a 2D canvas (the LED-wall canvas,
//  512 × 256). Input is a small state object per frame:
//    t        seconds (song time or clock)
//    dt       seconds since the last frame
//    beat     beat count as a float (2.5 = halfway between beat 2 and 3)
//    energy, bass, mid, high   0…1
//    hit      0…1 envelope that jumps to 1 on a beat and falls off
//    drop     true in a peak drop
//    part     'intro' | 'strophe' | 'refrain' | 'bridge' | 'break' | 'buildup' | 'drop' | 'outro'
//    progress 0…1 position inside the current song part
//    palette  ['#rrggbb', …] at least 2 colours
//    media    own picture or video for „eigene“ {el, kind, width, height}, see LedMedia.js
//
//  "auto" picks a visual per song part and changes it every 8 bars.
//  UI glue: src/features/ledVisuals.js
// ═══════════════════════════════════════════════════════════════════════

import { drawMedia } from './LedMedia.js';

export const VISUALS = {
    auto: 'Automatisch (wechselt mit dem Song)',
    tunnel: 'Tunnel',
    wellen: 'Wellen',
    strahlen: 'Strahlen',
    kacheln: 'Kacheln',
    plasma: 'Plasma',
    klassisch: 'Klassisch (Balken + Ring)',
    eigene: 'Eigene Bilder & Videos',
};

/** Visuals "auto" chooses from, per song part. */
export const AUTO_POOLS = {
    intro: ['plasma', 'wellen'],
    strophe: ['wellen', 'kacheln', 'plasma'],
    break: ['plasma', 'wellen'],
    buildup: ['tunnel'],
    drop: ['strahlen', 'kacheln', 'tunnel'],
    refrain: ['strahlen', 'wellen', 'kacheln'],
    bridge: ['plasma'],
    outro: ['wellen', 'plasma'],
};

const BARS_PER_CHANGE = 8;

/**
 * The visual to show. In "auto" the part's pool is walked every 8 bars,
 * starting at a different place for each part, so neighbouring parts differ.
 */
export function pickVisual(mode, { part = 'strophe', beat = 0, partIndex = 0 } = {}) {
    if (mode && mode !== 'auto') return VISUALS[mode] ? mode : 'klassisch';
    const pool = AUTO_POOLS[part] || AUTO_POOLS.strophe;
    const step = Math.max(0, Math.floor(beat / (4 * BARS_PER_CHANGE)));
    return pool[(partIndex * 2 + step) % pool.length];
}

/** The song part at time t: { type, index, progress } (strophe when unknown). */
export function partAt(sections, t) {
    if (!Array.isArray(sections) || !sections.length) return { type: 'strophe', index: 0, progress: 0 };
    let i = 0;
    while (i < sections.length - 1 && t >= (sections[i + 1].startTime ?? sections[i + 1].start)) i++;
    const s = sections[i];
    const a = s.startTime ?? s.start ?? 0, b = s.endTime ?? s.end ?? a;
    const progress = b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 0;
    return { type: s.type || 'strophe', index: i, progress };
}

export function hexToCss(hex) {
    return '#' + (Number(hex) >>> 0 & 0xffffff).toString(16).padStart(6, '0');
}

export function hslToCss(h, s = 0.95, l = 0.55) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return hexToCss((Math.round((r + m) * 255) << 16) | (Math.round((g + m) * 255) << 8) | Math.round((b + m) * 255));
}

/**
 * Colours for the visuals: the colour theme, or (theme "dynamic") three
 * hues from the lasers so the wall matches what the lasers show.
 */
export function makePalette(themeColors, laserHues, fallbackHue = 200) {
    if (Array.isArray(themeColors) && themeColors.length > 1) return themeColors.slice(0, 6).map(hexToCss);
    const hs = Array.isArray(laserHues) ? laserHues.filter(Number.isFinite) : [];
    if (hs.length) {
        const n = hs.length;
        const pick = [hs[0], hs[Math.floor(n / 3)], hs[Math.floor(2 * n / 3)]];
        // all lasers the same colour: add two neighbours so the wall is not flat
        if (Math.abs(pick[0] - pick[1]) < 8 && Math.abs(pick[0] - pick[2]) < 8) pick[1] = pick[0] + 40, pick[2] = pick[0] - 40;
        return pick.map(h => hslToCss(h));
    }
    return [fallbackHue, fallbackHue + 50, fallbackHue + 160].map(h => hslToCss(h));
}

/** 0…1 brightness fall-off after a beat: 1 on the beat, about 0 one beat later. */
export function hitEnvelope(beat) {
    const f = beat - Math.floor(beat);
    return Math.exp(-f * 5);
}

/** Plasma value 0…1 at pixel (x, y) of a gw × gh grid. */
export function plasmaValue(x, y, gw, gh, t, warp = 1) {
    const u = x / gw * 6, v = y / gh * 3;
    const s = Math.sin(u + t * 0.9)
        + Math.sin(v * 1.6 - t * 1.3)
        + Math.sin((u + v) * 0.8 + t * 0.7)
        + Math.sin(Math.hypot(u - 3 + Math.sin(t * 0.5) * 2, v - 1.5) * 1.8 * warp - t * 1.7);
    return (s + 4) / 8;
}

function rgbOf(css) {
    const n = parseInt(css.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function fade(ctx, w, h, a) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    ctx.fillRect(0, 0, w, h);
}

// ── The visuals ─────────────────────────────────────────────────────────

function tunnel(ctx, w, h, s) {
    fade(ctx, w, h, 0.35);
    const n = 9;
    // faster towards the end of a build-up, always in time with the beat
    const speed = s.part === 'buildup' ? 0.25 + s.progress * 0.75 : (s.drop ? 0.5 : 0.25);
    const pos = s.beat * speed;
    ctx.lineJoin = 'round';
    for (let i = n - 1; i >= 0; i--) {
        const z = ((i / n) + pos) % 1;           // 0 = far, 1 = near
        const k = z * z;
        const rw = 8 + k * w * 1.1, rh = 4 + k * h * 1.1;
        const ring = Math.floor(i - pos * n + 1000 * n);
        ctx.strokeStyle = s.palette[ring % s.palette.length];
        ctx.globalAlpha = Math.min(1, 0.25 + z) * (0.55 + s.hit * 0.45);
        ctx.lineWidth = 1 + k * (6 + s.energy * 10);
        const tw = Math.sin(s.t * 0.4) * 0.15 * (1 - k);
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.rotate(tw);
        ctx.strokeRect(-rw / 2, -rh / 2, rw, rh);
        ctx.restore();
    }
    ctx.globalAlpha = 1;
}

function wellen(ctx, w, h, s) {
    fade(ctx, w, h, 0.25);
    const bands = [s.bass, s.mid, s.high];
    ctx.lineCap = 'round';
    for (let l = 0; l < 3; l++) {
        const amp = h * (0.06 + bands[l] * 0.3 + s.hit * 0.06);
        const freq = 1.5 + l * 1.2;
        const ph = s.t * (1 + l * 0.6) + l * 2;
        ctx.strokeStyle = s.palette[l % s.palette.length];
        for (let pass = 0; pass < 2; pass++) {
            ctx.globalAlpha = pass ? 1 : 0.25;
            ctx.lineWidth = pass ? 2 + s.energy * 3 : 10 + s.energy * 8;
            ctx.beginPath();
            for (let x = 0; x <= w; x += 8) {
                const u = x / w;
                const y = h / 2 + Math.sin(u * Math.PI * 2 * freq + ph) * amp * Math.sin(u * Math.PI);
                if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
    }
    ctx.globalAlpha = 1;
}

function strahlen(ctx, w, h, s) {
    fade(ctx, w, h, 0.4);
    const n = s.drop ? 20 : 14;
    const rot = s.beat * Math.PI / 8 * (s.drop ? 1 : 0.5);
    const len = Math.hypot(w, h) * (0.35 + s.hit * 0.4 + s.energy * 0.25);
    const half = Math.PI / n * (0.35 + s.hit * 0.3);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    for (let i = 0; i < n; i++) {
        const a = rot + i * Math.PI * 2 / n;
        ctx.fillStyle = s.palette[i % s.palette.length];
        ctx.globalAlpha = 0.55 + s.hit * 0.45;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a - half) * len, Math.sin(a - half) * len);
        ctx.lineTo(Math.cos(a + half) * len, Math.sin(a + half) * len);
        ctx.closePath();
        ctx.fill();
    }
    // bright core that flashes on the beat
    ctx.globalAlpha = 0.5 + s.hit * 0.5;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 8 + s.hit * 26 + s.bass * 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
}

function kacheln(ctx, w, h, s) {
    fade(ctx, w, h, 0.5);
    const cols = 16, rows = 8, cw = w / cols, ch = h / rows;
    const b = Math.floor(s.beat);
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            let on;
            if (s.drop) on = (x + y + b) % 2 === 0;                         // checkerboard flips each beat
            else if (s.part === 'buildup') on = x <= Math.floor(s.progress * cols); // fills up to the drop
            else on = Math.abs(x - (b % cols)) <= 1 || Math.abs((cols - 1 - x) - (b % cols)) <= 1; // chase from both sides
            if (!on) continue;
            const level = s.drop ? 0.4 + s.hit * 0.6 : 0.35 + s.hit * 0.4 + s.energy * 0.25;
            ctx.globalAlpha = Math.min(1, level);
            ctx.fillStyle = s.palette[(x + y + Math.floor(b / 4)) % s.palette.length];
            ctx.fillRect(x * cw + 2, y * ch + 2, cw - 4, ch - 4);
        }
    }
    ctx.globalAlpha = 1;
}

const PG_W = 64, PG_H = 32;
function plasma(ctx, w, h, s, scratch) {
    if (!scratch) return kacheln(ctx, w, h, s);
    const pctx = scratch.getContext('2d');
    if (scratch.width !== PG_W) { scratch.width = PG_W; scratch.height = PG_H; }
    const img = pctx.createImageData(PG_W, PG_H);
    const cols = s.palette.slice(0, 3).map(rgbOf);
    while (cols.length < 3) cols.push(cols[0]);
    const tt = s.t * (0.6 + s.energy * 0.8) + s.beat * 0.1;
    const bright = 0.45 + s.energy * 0.35 + s.hit * 0.2;
    for (let y = 0; y < PG_H; y++) {
        for (let x = 0; x < PG_W; x++) {
            const v = plasmaValue(x, y, PG_W, PG_H, tt, 1 + s.bass);
            const k = v * 2, i0 = Math.min(1, Math.floor(k)), f = k - i0;
            const a = cols[i0], c = cols[i0 + 1];
            // dark valleys between the colour bands, like a real LED plasma
            const lum = bright * (0.25 + 0.75 * Math.abs(Math.sin(v * Math.PI * 3)));
            const o = (y * PG_W + x) * 4;
            img.data[o] = (a[0] + (c[0] - a[0]) * f) * lum;
            img.data[o + 1] = (a[1] + (c[1] - a[1]) * f) * lum;
            img.data[o + 2] = (a[2] + (c[2] - a[2]) * f) * lum;
            img.data[o + 3] = 255;
        }
    }
    pctx.putImageData(img, 0, 0);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(scratch, 0, 0, w, h);
}

/** Own pictures; without a file (e.g. a show from someone else) the plasma. */
function own(ctx, w, h, s, scratch) {
    if (s.media) drawMedia(ctx, w, h, s.media, s); else plasma(ctx, w, h, s, scratch);
}

const DRAW = { tunnel, wellen, strahlen, kacheln, plasma, eigene: own };

/**
 * Draws one frame of `name`. Returns false for "klassisch" (or an unknown
 * name), where the app keeps its own bars-and-ring picture.
 * @param scratch optional small canvas for the plasma (64 × 32)
 */
export function drawVisual(ctx, w, h, name, state, scratch = null) {
    const fn = DRAW[name];
    if (!fn) return false;
    const s = { t: 0, dt: 0, beat: 0, energy: 0, bass: 0, mid: 0, high: 0, hit: 0, drop: false, part: 'strophe', progress: 0, ...state };
    if (!Array.isArray(s.palette) || !s.palette.length) s.palette = ['#00aaff', '#ff00aa', '#ffffff'];
    if (s.palette.length < 2) s.palette = [s.palette[0], '#ffffff'];
    ctx.save();
    fn(ctx, w, h, s, scratch);
    ctx.restore();
    return true;
}
