// Flame and spark particles of one stage, simulated off the main thread.
// Everything is written in seconds and metres, so the flames look the same at
// 30, 60 and 144 pictures per second and never rise above `height`.
// When a flame burns is decided in src/app/pyro.js (level 0..1).
import { _hash } from './utils/math.js';

const FLAME_DRAG = 2.6;   // 1/s: hot gas is fast at the nozzle and slow at the tip
const FLAME_LIFE = [0.5, 0.45];
const GRAVITY = 9.81;

/** Smooth noise -1..1 in 3D (value noise, enough to make the flames lick). */
function noise(x, y, z) {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const f = t => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), w = f(z - Z);
    const h = (a, b, c) => { const n = Math.abs(_hash(a * 1.7 + _hash(b * 2.3 + _hash(c * 3.1) * 17) * 13)) % 1; return n * 2 - 1; };
    const mix = (a, b, t) => a + (b - a) * t;
    return mix(mix(mix(h(X, Y, Z), h(X + 1, Y, Z), u), mix(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), u), v),
        mix(mix(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), u), mix(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), u), v), w);
}

/** Moves one flame puff by dt (exact for the drag, so dt does not matter). */
function moveFlame(s, i, dt, t, windX, lift) {
    const e = Math.exp(-FLAME_DRAG * dt), d = (1 - e) / FLAME_DRAG;
    s.px[i] += s.vx[i] * d; s.py[i] += s.vy[i] * d; s.pz[i] += s.vz[i] * d;
    s.vx[i] *= e; s.vy[i] *= e; s.vz[i] *= e;
    const a = s.age[i] / s.lifetime[i], k = s.height * 3 * a;
    s.vx[i] += (noise(s.px[i] * 0.9, s.py[i] * 0.7 - t * 3, s.originZ) * k + windX * 0.6) * dt;
    s.vz[i] += noise(s.originX, s.py[i] * 0.7 - t * 3, s.pz[i] * 0.9) * k * dt;
    s.vy[i] += lift * 0.15 * dt;
    if (s.py[i] > s.originY + s.height) s.py[i] = s.originY + s.height;
}

function moveSpark(s, i, dt, windX) {
    s.px[i] += s.vx[i] * dt; s.pz[i] += s.vz[i] * dt;
    s.py[i] += s.vy[i] * dt - GRAVITY * dt * dt / 2;
    s.vy[i] -= GRAVITY * dt;
    s.vx[i] += windX * 0.15 * dt;
}

function spawn(s, i) {
    const r = Math.random;
    s.alive[i] = 1; s.age[i] = 0; s.seed[i] = r();
    s.px[i] = s.originX + (r() - 0.5) * 0.12; s.py[i] = s.originY; s.pz[i] = s.originZ + (r() - 0.5) * 0.12;
    const a = r() * Math.PI * 2, lean = Math.sqrt(r()) * s.spread;
    let v, side;
    if (s.type === 'flame') {
        s.lifetime[i] = FLAME_LIFE[0] + r() * FLAME_LIFE[1];
        const h = s.height * (0.45 + 0.5 * Math.sqrt(r()));
        v = FLAME_DRAG * h / (1 - Math.exp(-FLAME_DRAG * s.lifetime[i]));
        side = 0.35;
        s.size[i] = s.height * (0.2 + r() * 0.15);
    } else {
        v = Math.sqrt(2 * GRAVITY * s.height * (0.5 + 0.5 * r()));
        s.lifetime[i] = v / GRAVITY * (1.1 + r() * 0.6);
        side = 0.3;
        s.size[i] = 0.07 + r() * 0.07;
    }
    s.vx[i] = v * (s.emitDir.x + Math.cos(a) * lean * side);
    s.vy[i] = v * s.emitDir.y;
    s.vz[i] = v * (s.emitDir.z + Math.sin(a) * lean * side);
}

/** Colour and size as drawn (light adds up, so one puff is dim and orange). */
function paint(s, i) {
    const a = Math.min(1, s.age[i] / s.lifetime[i]), i3 = i * 3;
    let r, g, b, size;
    if (s.type === 'flame') {
        // hot yellow at the nozzle → orange → dark red wisps at the tip
        const hot = Math.max(0, 1 - a * 3.2), cool = Math.max(0, (a - 0.45) / 0.55);
        const fade = Math.min(1, (1 - a) * 2.2);
        r = (0.2 - cool * 0.05) * fade; g = (0.042 + hot * 0.045 - cool * 0.022) * fade; b = (0.004 + hot * 0.012) * fade;
        size = s.size[i] * (0.4 + 1.25 * Math.pow(a, 0.6)) * (1 - cool * 0.35);
    } else {
        const flicker = 0.6 + 0.4 * Math.random(), f = Math.pow(1 - a, 0.7) * flicker;
        r = 2.1 * f; g = (1.35 - a * 0.7) * f; b = (0.55 - a * 0.45) * f;
        size = s.size[i];
    }
    s.posArray[i3] = s.px[i]; s.posArray[i3 + 1] = s.py[i]; s.posArray[i3 + 2] = s.pz[i];
    s.colorArray[i3] = r; s.colorArray[i3 + 1] = g; s.colorArray[i3 + 2] = b;
    s.sizeArray[i] = size; s.ageArray[i] = a; s.seedArray[i] = s.seed[i];
}

const systems = new Map();

if (typeof self !== 'undefined') self.onmessage = function (e) {
    const { type, id, config, data } = e.data;

    if (type === 'init') {
        const n = config.maxParticles, f = k => new Float32Array(n * (k || 1));
        // shared === false: the page is not cross-origin isolated, so there is no
        // SharedArrayBuffer. The worker then posts copies back with every update.
        const shared = config.shared !== false;
        const view = (buf, k) => (shared ? new Float32Array(buf) : f(k));
        systems.set(id, {
            originX: config.x, originY: config.y, originZ: config.z,
            type: config.type, max: n, emitDir: config.emitDir, spread: config.spread, height: 5,
            px: f(), py: f(), pz: f(), vx: f(), vy: f(), vz: f(), age: f(), lifetime: f(), size: f(), seed: f(),
            alive: new Uint8Array(n), next: 0, emit: 0, shared,
            posArray: view(config.posBuffer, 3), colorArray: view(config.colorBuffer, 3),
            sizeArray: view(config.sizeBuffer), ageArray: view(config.ageBuffer), seedArray: view(config.seedBuffer),
        });
        return;
    }
    const s = systems.get(id);
    if (!s) return;
    if (type === 'dispose') { systems.delete(id); return; }
    if (type === 'reset') { s.alive.fill(0); s.sizeArray.fill(0); s.emit = 0; return; }
    if (type !== 'update') return;

    const { dt, globalT, level, height, windX = 0, windY = 0 } = data;
    s.height = height;
    const flame = s.type === 'flame';
    for (let i = 0; i < s.max; i++) {
        if (!s.alive[i]) continue;
        s.age[i] += dt;
        if (s.age[i] >= s.lifetime[i]) { s.alive[i] = 0; s.sizeArray[i] = 0; continue; }
        if (flame) moveFlame(s, i, dt, globalT, windX, windY); else moveSpark(s, i, dt, windX);
    }
    // As many new puffs per second as can live at the same time: the pool never
    // runs dry, so the flame is an even column and not one ball after another.
    const meanLife = flame ? FLAME_LIFE[0] + FLAME_LIFE[1] / 2 : Math.sqrt(2 * GRAVITY * height * 0.75) / GRAVITY * 1.4;
    s.emit += level * s.max * 0.92 / meanLife * dt;
    for (let tries = 0; s.emit >= 1 && tries < s.max; tries++) {
        const i = s.next; s.next = (s.next + 1) % s.max;
        if (s.alive[i]) continue;
        s.emit -= 1;
        spawn(s, i);
        const late = Math.random() * dt; // spread the start over the frame
        s.age[i] = late;
        if (flame) moveFlame(s, i, late, globalT, 0, 0); else moveSpark(s, i, late, 0);
    }
    if (s.emit > 1) s.emit = 0;
    let alive = 0;
    for (let i = 0; i < s.max; i++) if (s.alive[i]) { alive++; paint(s, i); }

    const answer = { type: 'updated', id, alive };
    if (!s.shared) {
        answer.arrays = { pos: s.posArray.slice(), color: s.colorArray.slice(), size: s.sizeArray.slice(), age: s.ageArray.slice(), seed: s.seedArray.slice() };
    }
    self.postMessage(answer);
};
