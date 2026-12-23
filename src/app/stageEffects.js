// Confetti cannons and CO₂ jets / fog bursts: instanced paper and cloud
// sprites. Positions per stage come from getEffectLayout (src/StageLayouts.js).
// When they fire: src/features/cueEffects.js, the buttons, MIDI and the remote.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { getEffectLayout } from '../StageLayouts.js';
import { appState } from './state.js';
import { camera, scene } from './scene.js';

const PAPERS = 1400;
const CLOUDS = 520;
const COLORS = [0xff1a5e, 0x12e0c0, 0x1f8dff, 0xffe12e, 0xff7a1a, 0xf03cf0, 0xffffff].map(c => new THREE.Color(c));

const _o = new THREE.Object3D();
const _c = new THREE.Color();
const _q = new THREE.Quaternion();
const Z = new THREE.Vector3(0, 0, 1);
const rand = (a, b) => a + Math.random() * (b - a);

let papers = [], clouds = [], jets = [];

function instanced(geo, mat, n) {
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    // three.js measures the mesh once, before anything flies, and then hid it for good
    im.frustumCulled = false;
    im.count = 0;
    im.visible = false;
    scene.add(im);
    return im;
}

function cloudTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    // a few overlapping soft blobs: a cloud, not a round lamp
    for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2, r = i ? 20 : 0, x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r, s = 24 + (i * 7) % 16;
        const grad = g.createRadialGradient(x, y, 0, x, y, s);
        grad.addColorStop(0, 'rgba(255,255,255,0.3)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 128, 128);
    }
    return new THREE.CanvasTexture(c);
}

const layout = () => getEffectLayout(CFG.stagePreset || 'openair', CFG.stagePreset === 'custom' ? appState.compiledCustomLayout : null);

// ── Confetti ─────────────────────────────────────────────────────────────────

/** Shoots paper out of the cannons at the stage edge into the audience. */
export function fireConfetti(amount = 1) {
    const { cannons, ceiling } = layout();
    const low = ceiling && ceiling < 6; // club cellar: small paper, fewer pieces
    const each = Math.floor(PAPERS * (low ? 0.28 : 0.42) * amount / Math.max(1, cannons.length));
    const power = ceiling ? Math.min(1, ceiling / 13) : 1;
    for (const c of cannons) {
        for (let k = 0; k < each; k++) {
            if (papers.length >= PAPERS) papers.shift(); // the oldest paper on the floor makes room
            const v = rand(24, 72) * power, up = rand(0.75, 1.35), side = rand(-0.4, 0.4);
            const fx = c.dir[0] * Math.cos(side) - c.dir[1] * Math.sin(side), fz = c.dir[0] * Math.sin(side) + c.dir[1] * Math.cos(side);
            papers.push({
                x: c.x, y: c.y, z: c.z, vx: fx * v * Math.cos(up), vy: v * Math.sin(up), vz: fz * v * Math.cos(up),
                drag: rand(3.6, 5.2), rx: rand(0, 6), ry: rand(0, 6), rz: rand(0, 6), sx: rand(-9, 9), sy: rand(-7, 7),
                phase: rand(0, 6), size: rand(0.75, 1.25) * (low ? 0.5 : 1), rest: rand(4, 9), ceiling: ceiling ? ceiling - 0.1 : 1e3, color: COLORS[k % COLORS.length], y0: 0.03 + Math.random() * 0.03,
            });
        }
    }
}

function updateConfetti(dt) {
    const im = appState.confettiIM;
    if (!papers.length) { im.visible = false; return; }
    const windX = CFG.windX || 0, t = appState.t;
    papers = papers.filter(p => p.rest > 0);
    papers.forEach((p, i) => {
        if (p.y > p.y0) {
            // paper: the air stops it quickly, then it sinks at about 2 m/s
            const e = Math.exp(-p.drag * dt), sink = -9.81 / p.drag;
            p.vy = sink + (p.vy - sink) * e;
            const flutter = p.vy < 1 ? 1.4 : 0;
            const wx = windX * 0.3 + Math.sin(t * 5 + p.phase) * flutter, wz = Math.cos(t * 4.3 + p.phase * 2) * flutter;
            p.vx = wx + (p.vx - wx) * e; p.vz = wz + (p.vz - wz) * e;
            p.x += p.vx * dt; p.y = Math.min(p.ceiling, p.y + p.vy * dt); p.z += p.vz * dt;
            p.rx += p.sx * dt; p.ry += p.sy * dt;
            if (p.y <= p.y0) { p.y = p.y0; p.rx = -Math.PI / 2; p.ry = 0; }
        } else p.rest -= dt;
        const s = p.size * Math.min(1, p.rest);
        _o.position.set(p.x, p.y, p.z);
        _o.rotation.set(p.rx, p.ry, p.rz);
        _o.scale.set(s, s, s);
        _o.updateMatrix();
        im.setMatrixAt(i, _o.matrix);
        // catches the light when it turns; on the floor it is dark
        const shine = p.y <= p.y0 ? 0.22 : 0.25 + 0.85 * Math.abs(Math.cos(p.rx) * Math.cos(p.ry));
        im.setColorAt(i, _c.copy(p.color).multiplyScalar(shine));
    });
    im.count = papers.length;
    im.visible = papers.length > 0;
    im.instanceMatrix.needsUpdate = true;
    im.instanceColor.needsUpdate = true;
}

// ── CO₂ and fog ──────────────────────────────────────────────────────────────

/** White CO₂ columns: the outer pair, or all jets with big = true. */
export function fireCo2(big = false, seconds = 0.9) {
    const { co2, co2Height } = layout();
    const use = big ? co2 : co2.filter((_, i) => i === 0 || i === co2.length - 1);
    for (const j of use) jets.push({ ...j, left: seconds, acc: 0, height: co2Height });
}

/** A slow, low cloud of fog from the same places ("Nebelstoß"). */
export function fireFogBurst() {
    const { co2 } = layout();
    for (const j of co2.filter((_, i) => i === 0 || i === co2.length - 1)) {
        for (let k = 0; k < 22; k++) {
            cloud(j.x + rand(-0.8, 0.8), j.y + rand(0, 0.6), j.z + rand(-0.8, 0.8), [rand(-2.5, 2.5) - Math.sign(j.x) * 3, rand(0.4, 2.2), rand(0, 5)], { drag: 0.9, life: rand(5, 8), from: 1.6, to: rand(5, 8), bright: 0.07 });
        }
    }
}

function cloud(x, y, z, v, o) {
    if (clouds.length >= CLOUDS) clouds.shift();
    clouds.push({ x, y, z, v, age: 0, rot: rand(0, 6), spin: rand(-0.6, 0.6), ...o });
}

function updateClouds(dt) {
    const im = appState.fogIM;
    for (const j of jets) {
        j.left -= dt;
        j.acc += 58 * dt;
        while (j.acc >= 1) {
            j.acc -= 1;
            const life = rand(1.1, 2.1), drag = 2.7, h = j.height * rand(0.55, 1);
            const v = drag * h / (1 - Math.exp(-drag * life));
            const f = Math.random() * dt; // spread the start over the frame
            const d = j.dir || [0, 1, 0];
            const vel = d.map(n => n * v + rand(-0.035, 0.035) * v);
            cloud(j.x + vel[0] * f, j.y + vel[1] * f, j.z + vel[2] * f, vel, { drag, life, from: 0.45, to: rand(2.2, 3.4), bright: 0.13 });
        }
    }
    jets = jets.filter(j => j.left > 0);
    clouds = clouds.filter(c => c.age < c.life);
    if (!clouds.length) { im.visible = false; return; }
    const windX = CFG.windX || 0;
    clouds.forEach((c, i) => {
        c.age += dt;
        const e = Math.exp(-c.drag * dt), d = (1 - e) / c.drag, a = Math.min(1, c.age / c.life);
        c.x += c.v[0] * d + windX * 0.12 * dt * a; c.y = Math.max(0.2, c.y + c.v[1] * d); c.z += c.v[2] * d;
        c.v[0] *= e; c.v[1] *= e; c.v[2] *= e;
        c.rot += c.spin * dt;
        const s = c.from + (c.to - c.from) * Math.sqrt(a);
        _o.position.set(c.x, c.y, c.z);
        _o.quaternion.copy(camera.quaternion).multiply(_q.setFromAxisAngle(Z, c.rot)); // always faces the camera
        _o.scale.set(s, s, s);
        _o.updateMatrix();
        im.setMatrixAt(i, _o.matrix);
        const l = c.bright * Math.min(1, c.age * 12) * Math.pow(1 - a, 1.5);
        im.setColorAt(i, _c.setRGB(l * 0.9, l * 0.96, l));
    });
    im.count = clouds.length;
    im.visible = true;
    im.instanceMatrix.needsUpdate = true;
    im.instanceColor.needsUpdate = true;
}

// ─────────────────────────────────────────────────────────────────────────────

export function updateStageEffects(dt) {
    if (!appState.confettiIM || !appState.fogIM) return;
    updateConfetti(dt);
    updateClouds(dt);
}

/** Everything gone at once (NOT-AUS). `jetsOnly`: just no new CO₂ (pause). */
export function stopStageEffects({ jetsOnly = false } = {}) {
    jets = [];
    if (!jetsOnly) { papers = []; clouds = []; }
}

/** Number of flying / lying pieces (debug, smoke test). */
export const stageEffectCounts = () => ({ confetti: papers.length, clouds: clouds.length, jets: jets.length });

export function setupStageEffects() {
    appState.confettiIM = instanced(new THREE.PlaneGeometry(0.34, 0.2), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), PAPERS);
    appState.fogTexture = cloudTexture();
    appState.fogIM = instanced(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
        map: appState.fogTexture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }), CLOUDS);
}
