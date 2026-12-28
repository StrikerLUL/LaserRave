// ── Fireworks: shells, colours and timing ────────────────────────────────────
// Plain logic for the fireworks feature (src/features/fireworks.js): which
// shell types exist, how their stars fly out, which colours they get and when
// each rocket starts so that it bursts on a beat. No three.js, no DOM.

/** Shell types shown in the sidebar (value → German label). */
export const SHELL_TYPES = {
    kugel: 'Kugel',
    chrysantheme: 'Chrysantheme (mit Schweif)',
    ring: 'Ring',
    weide: 'Goldweide',
    palme: 'Palme',
    knister: 'Knister-Glitzer',
    doppel: 'Zweifarbig',
    herz: 'Herz',
    saturn: 'Saturn (Kugel mit Ring)',
    kamuro: 'Kamuro (goldener Regen)',
    spirale: 'Spirale',
    stern: 'Stern',
    smiley: 'Smiley',
};

/** Pictures in the sky: nice now and then, so the mix takes them less often. */
const FIGURES = new Set(['herz', 'stern', 'smiley', 'spirale']);

/** Colour sets (value → label, colours as [r, g, b] 0..1). */
export const PALETTES = {
    bunt: { label: 'Bunt', colors: [[1, 0.2, 0.25], [1, 0.75, 0.2], [0.25, 0.6, 1], [0.4, 1, 0.35], [1, 0.3, 0.9], [0.6, 0.35, 1], [1, 1, 1]] },
    gold: { label: 'Gold & Silber', colors: [[1, 0.72, 0.28], [1, 0.85, 0.5], [0.95, 0.95, 1], [1, 0.6, 0.2]] },
    feuer: { label: 'Feuer (rot/orange)', colors: [[1, 0.15, 0.08], [1, 0.45, 0.1], [1, 0.75, 0.25], [1, 0.95, 0.8]] },
    eis: { label: 'Eis (blau/weiß)', colors: [[0.3, 0.6, 1], [0.6, 0.85, 1], [1, 1, 1], [0.35, 0.35, 1]] },
    neon: { label: 'Neon (pink/grün)', colors: [[1, 0.15, 0.8], [0.2, 1, 0.4], [0.1, 0.9, 1], [0.8, 1, 0.1]] },
    song: { label: 'Farbe der Show', colors: [] },
};

export const GOLD = [1, 0.7, 0.3];

/** HSL (h 0..360) → [r, g, b] 0..1. */
export function hslToRgb(h, s = 1, l = 0.55) {
    h = ((h % 360) + 360) % 360 / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => {
        t = ((t % 1) + 1) % 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

/** Two colours for one shell: [main, second]. `hue` is the show's colour (for 'song'). */
export function pickColors(palette, rnd = Math.random, hue = null) {
    const pal = PALETTES[palette] || PALETTES.bunt;
    if (palette === 'song' || !pal.colors.length) {
        const h = hue === null || hue === undefined ? rnd() * 360 : hue;
        return [hslToRgb(h + (rnd() - 0.5) * 30, 1, 0.55), hslToRgb(h + 180, 1, 0.6)];
    }
    const a = Math.floor(rnd() * pal.colors.length);
    let b = Math.floor(rnd() * pal.colors.length);
    if (b === a) b = (a + 1) % pal.colors.length;
    return [pal.colors[a], pal.colors[b]];
}

export function pickType(style, rnd = Math.random) {
    if (SHELL_TYPES[style]) return style;
    const keys = Object.keys(SHELL_TYPES).filter(k => !FIGURES.has(k) || rnd() < 0.3);
    return keys[Math.floor(rnd() * keys.length)];
}

function unitSphere(rnd) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    return [Math.cos(a) * r, u, Math.sin(a) * r];
}

/** Evenly spread directions (Fibonacci sphere) with a little jitter: round bursts. */
function sphereDirs(n, rnd) {
    const out = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
        const y = 1 - (i + 0.5) / n * 2, r = Math.sqrt(1 - y * y), a = i * golden + rnd() * 0.2;
        out.push([Math.cos(a) * r, y, Math.sin(a) * r]);
    }
    return out;
}

/**
 * Stars of one burst. Returns [{ v: [x,y,z], c: 0|1 (main/second colour),
 * life, drag, trail (sparks per second), crackle (0/1), size }].
 * speed = burst speed in world units/s (size of the burst).
 */
export function burstStars(type, n, speed, rnd = Math.random) {
    const stars = [];
    const add = (d, s, o = {}) => stars.push({
        v: [d[0] * s, d[1] * s, d[2] * s], c: 0, life: 1.8 + rnd() * 0.6, drag: 1.3, trail: 0, crackle: 0, size: 1, ...o,
    });
    switch (type) {
        case 'chrysantheme':
            for (const d of sphereDirs(n, rnd)) add(d, speed * (0.95 + rnd() * 0.1), { trail: 30, life: 2 + rnd() * 0.5 });
            break;
        case 'ring': {
            // a tilted ring, plus a small core
            const tilt = (rnd() - 0.5) * 1.2, rot = rnd() * Math.PI;
            for (let i = 0; i < n; i++) {
                const a = i / n * Math.PI * 2;
                let x = Math.cos(a), y = Math.sin(a), z = 0;
                [y, z] = [y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)];
                [x, z] = [x * Math.cos(rot) - z * Math.sin(rot), x * Math.sin(rot) + z * Math.cos(rot)];
                add([x, y, z], speed, { size: 1.2 });
            }
            for (const d of sphereDirs(Math.round(n * 0.25), rnd)) add(d, speed * 0.3, { c: 1, life: 1.2 });
            break;
        }
        case 'weide':
            for (const d of sphereDirs(n, rnd)) add(d, speed * 0.8 * (0.9 + rnd() * 0.2), { trail: 22, life: 3.6 + rnd() * 1.2, drag: 2.2, gold: true, size: 0.9 });
            break;
        case 'palme': {
            const arms = 7 + Math.floor(rnd() * 4);
            for (let i = 0; i < arms; i++) {
                const a = i / arms * Math.PI * 2 + rnd() * 0.2;
                const d = [Math.cos(a) * 0.85, 0.35 + rnd() * 0.3, Math.sin(a) * 0.85];
                const l = Math.hypot(...d);
                add(d.map(v => v / l), speed * 1.05, { trail: 70, life: 2.4 + rnd() * 0.4, drag: 1.4, size: 2.2 });
            }
            for (const d of sphereDirs(Math.round(n * 0.3), rnd)) add(d, speed * 0.5, { c: 1, life: 1.4 });
            break;
        }
        case 'knister':
            for (const d of sphereDirs(n, rnd)) add(d, speed * (0.8 + rnd() * 0.35), { crackle: 1, gold: true, life: 1.4 + rnd() * 0.5, size: 0.8 });
            break;
        case 'doppel':
            for (const d of sphereDirs(n, rnd)) add(d, speed, {});
            for (const d of sphereDirs(Math.round(n * 0.6), rnd)) add(d, speed * 0.55, { c: 1 });
            break;
        case 'herz': {
            // heart curve in a plane facing the crowd
            for (let i = 0; i < n; i++) {
                const t = i / n * Math.PI * 2;
                const x = 16 * Math.sin(t) ** 3;
                const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
                add([x / 17, y / 17, (rnd() - 0.5) * 0.1], speed, { size: 1.2, life: 2 });
            }
            break;
        }
        case 'saturn': {
            for (const d of sphereDirs(Math.round(n * 0.6), rnd)) add(d, speed * 0.55, {});
            const tilt = 0.35 + rnd() * 0.3, side = rnd() < 0.5 ? -1 : 1;
            const m = Math.round(n * 0.45);
            for (let i = 0; i < m; i++) {
                const a = i / m * Math.PI * 2;
                const x = Math.cos(a), z = Math.sin(a);
                add([x * Math.cos(tilt), x * Math.sin(tilt) * side + z * 0.25, z], speed * 1.05, { c: 1, size: 1.1 });
            }
            break;
        }
        case 'kamuro': // big golden crown that rains down almost to the ground
            for (const d of sphereDirs(n, rnd)) add(d, speed * 1.05 * (0.92 + rnd() * 0.16), { trail: 34, life: 4.6 + rnd(), drag: 2.4, gold: true, crackle: rnd() < 0.25 ? 1 : 0, size: 0.8 });
            break;
        case 'spirale': {
            const turns = 2.2, dir = rnd() < 0.5 ? -1 : 1;
            for (let i = 0; i < n; i++) {
                const u = i / (n - 1), a = u * turns * Math.PI * 2 * dir, r = 0.12 + 0.88 * u;
                add([Math.cos(a) * r, Math.sin(a) * r, (rnd() - 0.5) * 0.06], speed, { c: u > 0.5 ? 1 : 0, size: 1.1, life: 2 });
            }
            break;
        }
        case 'stern': {
            // outline of a five-pointed star, facing the crowd
            const corner = k => { const r = k % 2 ? 0.42 : 1, a = Math.PI / 2 + k * Math.PI / 5; return [Math.cos(a) * r, Math.sin(a) * r]; };
            for (let i = 0; i < n; i++) {
                const u = i / n * 10, k = Math.floor(u), f = u - k, [ax, ay] = corner(k), [bx, by] = corner(k + 1);
                add([ax + (bx - ax) * f, ay + (by - ay) * f, (rnd() - 0.5) * 0.08], speed, { size: 1.2, life: 2 });
            }
            break;
        }
        case 'smiley': {
            const face = Math.round(n * 0.6), mouth = Math.round(n * 0.24), eye = Math.max(4, Math.round(n * 0.08));
            const put = (x, y, o) => add([x, y, (rnd() - 0.5) * 0.06], speed, { size: 1.2, life: 2.1, ...o });
            for (let i = 0; i < face; i++) { const a = i / face * Math.PI * 2; put(Math.cos(a), Math.sin(a)); }
            for (let i = 0; i < mouth; i++) { const a = Math.PI * (1.15 + 0.7 * i / (mouth - 1)); put(Math.cos(a) * 0.58, Math.sin(a) * 0.58, { c: 1 }); }
            for (const x of [-0.34, 0.34]) for (let i = 0; i < eye; i++) { const a = i / eye * Math.PI * 2; put(x + Math.cos(a) * 0.08, 0.32 + Math.sin(a) * 0.12, { c: 1 }); }
            break;
        }
        default: // kugel
            for (const d of sphereDirs(n, rnd)) add(d, speed * (0.92 + rnd() * 0.16), {});
    }
    return stars;
}

/**
 * When the rockets of one show start and burst.
 *  count     number of rockets
 *  rise      seconds from launch to burst
 *  beatSec   seconds per beat (0 = unknown tempo)
 *  toBeat    seconds until the next beat
 *  onBeat    burst exactly on beats
 * Returns [{ launch, burst }] in seconds from now, sorted by launch.
 * The last third comes faster (finale).
 */
export function planShow({ count, rise = 1.6, beatSec = 0, toBeat = 0, onBeat = true, rnd = Math.random }) {
    const out = [];
    const finaleFrom = Math.floor(count * 0.66);
    if (onBeat && beatSec > 0.2) {
        // first burst on the first beat we can still reach, then one per beat
        // (two per beat in the finale)
        let t = toBeat;
        while (t < rise) t += beatSec;
        for (let i = 0; i < count; i++) {
            out.push({ launch: t - rise, burst: t });
            t += i >= finaleFrom ? beatSec / 2 : beatSec;
        }
    } else {
        let t = 0;
        for (let i = 0; i < count; i++) {
            out.push({ launch: t, burst: t + rise });
            t += i >= finaleFrom ? 0.15 + rnd() * 0.15 : 0.3 + rnd() * 0.35;
        }
    }
    return out;
}

/** Rockets per show for the amount slider (0.3..3). */
export function rocketCount(amount = 1, finale = false) {
    return Math.max(2, Math.round((finale ? 16 : 10) * amount));
}

/** Stars per burst for the size and amount sliders. */
export function starCount(type, size = 1) {
    const base = type === 'palme' ? 80 : type === 'ring' ? 110 : type === 'weide' || type === 'kamuro' ? 160 : 200;
    return Math.round(base * Math.min(1.6, 0.7 + size * 0.3));
}

/** Seconds a sound needs to travel `dist` metres (343 m/s). */
export const soundDelay = dist => Math.max(0, dist) / 343;
