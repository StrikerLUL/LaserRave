// Pyrotechnik: flames and spark fountains (particles run in pyro-worker.js).
// When they fire comes from the song (src/features/cueEffects.js, timing in
// src/EffectTimeline.js), from the "Zünden" button or from the remote.
// main.js calls setupPyro() at start-up. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { getPyroLayout } from '../StageLayouts.js';
import { unitPulses } from '../EffectTimeline.js';
import { appState } from './state.js';
import { camera, renderer, scene } from './scene.js';
import { stopStageEffects } from './stageEffects.js';

let pyroWorker; // set in setupPyro()
let pyroSystemIdCounter = 0;

// One soft puff. Additive, so flames glow by themselves; the noise eats into
// the edge as the puff gets older, which makes tongues instead of round balls.
function makeParticleMaterial(ragged) {
    return new THREE.ShaderMaterial({
        uniforms: {
            uPxPerMeter: { value: 500 }, // pixels of a 1 m thing in 1 m distance, see PyroSystem.update
            uBokehStretch: { value: 1.0 },
            uRagged: { value: ragged },
        },
        vertexShader: `
            attribute float aSize;
            attribute float aAge;
            attribute float aSeed;
            attribute vec3 aColor;
            uniform float uPxPerMeter;
            varying vec3 vCol;
            varying vec2 vLife;
            void main() {
                vCol = aColor;
                vLife = vec2(aAge, aSeed);
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                gl_PointSize = aSize * uPxPerMeter / max(0.5, -mv.z);
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: `
            varying vec3 vCol;
            varying vec2 vLife;
            uniform float uBokehStretch;
            uniform float uRagged;
            float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float noise(vec2 p) {
                vec2 i = floor(p), f = fract(p);
                f = f * f * (3.0 - 2.0 * f);
                return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
            }
            void main() {
                vec2 p = gl_PointCoord - vec2(0.5);
                p.x *= uBokehStretch;
                float d = length(p) * 2.0;
                if (d > 1.0) discard;
                float a = 1.0 - d;
                a *= a;
                if (uRagged > 0.0) {
                    vec2 q = p * 5.0 + vLife.y * 60.0 + vec2(0.0, vLife.x * 3.0);
                    float n = noise(q) * 0.65 + noise(q * 2.3) * 0.35;
                    a *= smoothstep(uRagged * (0.12 + vLife.x * 0.5), uRagged * (0.12 + vLife.x * 0.5) + 0.3, n);
                }
                gl_FragColor = vec4(vCol * a, 1.0);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
}
export let fireMaterial; // set in setupPyro()
export let sparkMaterial; // set in setupPyro()
let PYRO_SHARED_MEMORY; // set in setupPyro()

// ── On / off ──
// Drops and pyro cues switch the pyro on by themselves. Once the user has
// switched it off it stays off (also after a reload) until the user switches
// it on again or fires by hand.
const PYRO_OFF_KEY = 'laserrave.pyroOff';
export function setPyroByUser(on) {
    appState.pyroUserOff = !on;
    appState.pyroEnabled = !!on;
    try { if (on) localStorage.removeItem(PYRO_OFF_KEY); else localStorage.setItem(PYRO_OFF_KEY, '1'); } catch (_) { /* private mode */ }
    const el = document.getElementById('param-pyro');
    if (el) el.checked = !!on;
    if (!on) stopPyro();
}
/** Automatic switch-on (drop, cue). Returns false when the user wants no pyro. */
export function allowAutoPyro() {
    if (appState.pyroUserOff) return false;
    if (!appState.pyroEnabled) {
        appState.pyroEnabled = true;
        const el = document.getElementById('param-pyro');
        if (el) el.checked = true;
    }
    return true;
}

// ── Firing ──
let clock = 0; // seconds of show time, moves on with every drawn frame
const wantedHeight = (ps, strength) => Math.min(ps.maxHeight, ps.height * strength);
const strengthNow = () => (Number.isFinite(CFG.pyroIntensity) ? Math.max(0, CFG.pyroIntensity) : 1);
const typeOn = type => (type === 'flame' ? CFG.pyroFlames !== false : CFG.pyroSparks !== false);

/**
 * Fires a shot: { pattern, dur, span } (see EffectTimeline.js), or seconds.
 * The spark fountains join the long shots of all flames.
 */
export function firePyro(shot = 1.2) {
    const s = typeof shot === 'number' ? { pattern: 'alle', dur: shot, span: 0 } : shot;
    const flames = appState.pyroSystems.filter(p => p.type === 'flame');
    if (flames.length) {
        unitPulses(s, flames.map(p => p.x)).forEach((list, i) => {
            for (const p of list) flames[i].pulses.push({ from: clock + p.at, to: clock + p.at + p.dur });
        });
    }
    if (s.pattern === 'alle' && s.dur >= 0.5) {
        for (const p of appState.pyroSystems) if (p.type === 'spark') p.pulses.push({ from: clock, to: clock + s.dur + 0.8 });
    }
}

/** What a shot sounds like: one entry per flame that will burn. */
export function pyroSoundOf(shot) {
    const flames = typeOn('flame') && strengthNow() > 0 ? appState.pyroSystems.filter(p => p.type === 'flame') : [];
    if (!flames.length) return [];
    const max = Math.max(1, ...flames.map(p => Math.abs(p.x)));
    const loud = 1 / Math.sqrt(shot.pattern === 'alle' ? flames.length : 2);
    return unitPulses(shot, flames.map(p => p.x)).flatMap((list, i) => list.map(p => ({ delay: p.at, dur: p.dur, pan: flames[i].x / max * 0.7, loud })));
}

/** Everything out at once: flames, sparks, their light (NOT-AUS, pyro switched off). */
export function stopPyro() { appState.pyroSystems.forEach(ps => ps.stop()); }
/** No new flames, the burning ones go out by themselves (pause, jump in the song). */
export function cancelPyro() { appState.pyroSystems.forEach(ps => { ps.pulses = []; }); }

/** One step for all systems, called once per frame from the render loop. */
export function updatePyro(dt) {
    clock += dt;
    const strength = strengthNow();
    const fov = camera.fov, h = renderer.domElement.height || 800;
    const pxPerMeter = h / (2 * Math.tan(fov * Math.PI / 360));
    for (const ps of appState.pyroSystems) ps.update(dt, appState.pyroEnabled && typeOn(ps.type) ? strength : 0, pxPerMeter);
}

// The worker answers later. The video export waits for it after every frame,
// so the flames move exactly one step per frame.
let settled = null;
const pyroBusy = () => appState.pyroSystems.some(p => p.isUpdating);
export function pyroSettled() {
    if (!pyroBusy()) return Promise.resolve();
    return Promise.race([
        new Promise(resolve => { settled = resolve; }),
        new Promise(resolve => setTimeout(resolve, 1000)), // never hang on a lost answer
    ]);
}

class PyroSystem {
    constructor({ x, y, z, type = 'flame', maxParticles = 300, emitDir = { x: 0, y: 1, z: 0 }, spread = 0.25, height = 5, maxHeight = 6.5 }) {
        this.id = pyroSystemIdCounter++;
        this.type = type;
        this.x = x;
        this.height = height;       // flame height at 100 % strength (m)
        this.maxHeight = maxHeight; // room above the unit
        this.maxParticles = maxParticles;
        this.pulses = [];
        this.level = 0;
        this.owed = 0;              // time the busy worker has not seen yet
        this.alive = 0;
        this.isUpdating = false;

        // SharedArrayBuffer for zero-copy worker communication. It only exists
        // when the page is cross-origin isolated (COOP/COEP headers, see
        // vite.config.js); otherwise the worker sends copies.
        this.shared = PYRO_SHARED_MEMORY;
        const Buf = this.shared ? SharedArrayBuffer : ArrayBuffer;
        const buffers = {};
        this.geo = new THREE.BufferGeometry();
        this.attr = {};
        for (const [key, name, k] of [['pos', 'position', 3], ['color', 'aColor', 3], ['size', 'aSize', 1], ['age', 'aAge', 1], ['seed', 'aSeed', 1]]) {
            buffers[key + 'Buffer'] = new Buf(maxParticles * k * 4);
            this.attr[key] = new THREE.BufferAttribute(new Float32Array(buffers[key + 'Buffer']), k).setUsage(THREE.DynamicDrawUsage);
            this.geo.setAttribute(name, this.attr[key]);
        }
        this.points = new THREE.Points(this.geo, (type === 'flame' ? fireMaterial : sparkMaterial).clone());
        this.points.frustumCulled = false;
        this.points.visible = false;
        scene.add(this.points);

        // the flame lights the stage and the first rows
        this.light = new THREE.PointLight(type === 'flame' ? 0xff7a2a : 0xffc070, 0, type === 'flame' ? 45 : 14);
        this.light.position.set(x, y + (type === 'flame' ? height * 0.45 : 1.5), z + 0.3);
        scene.add(this.light);

        pyroWorker.postMessage({
            type: 'init', id: this.id,
            config: { x, y, z, type, maxParticles, emitDir, spread, shared: this.shared, ...(this.shared ? buffers : {}) },
        });
        this.onWorkerMessage = e => {
            const m = e.data;
            if (m.type !== 'updated' || m.id !== this.id) return;
            if (m.arrays) for (const key in this.attr) this.attr[key].array.set(m.arrays[key]);
            for (const key in this.attr) this.attr[key].needsUpdate = true;
            this.alive = m.alive;
            this.isUpdating = false;
            if (settled && !pyroBusy()) { const done = settled; settled = null; done(); }
        };
        pyroWorker.addEventListener('message', this.onWorkerMessage);
    }

    /** strength 0 = not allowed to burn (switched off, slider at 0). */
    update(dt, strength, pxPerMeter) {
        const height = wantedHeight(this, strength);
        this.pulses = this.pulses.filter(p => p.to > clock);
        const want = height > 0.05 && this.pulses.some(p => p.from <= clock) ? 1 : 0;
        const rate = want > this.level ? dt / 0.04 : dt / 0.1; // lights fast, goes out a little slower
        this.level += Math.max(-rate, Math.min(rate, want - this.level));
        if (!want && !(height > 0.05)) this.level = 0;
        const flicker = 0.85 + 0.15 * Math.sin(clock * 31 + this.x * 5) * Math.sin(clock * 19 + this.x);
        this.light.intensity = this.level * flicker * (this.type === 'flame' ? 2.2 * height * height : 4);

        const active = this.level > 0 || this.alive > 0;
        this.points.visible = active;
        this.points.material.uniforms.uPxPerMeter.value = pxPerMeter;
        this.owed = active ? Math.min(0.1, this.owed + dt) : 0;
        if (!active || this.isUpdating) return;
        this.isUpdating = true;
        pyroWorker.postMessage({
            type: 'update', id: this.id,
            data: { dt: this.owed, globalT: clock, level: this.level, height: Math.max(0.3, height), windX: CFG.windX || 0, windY: CFG.windY || 0 },
        });
        this.owed = 0;
    }

    stop() {
        this.pulses = [];
        this.level = 0; this.alive = 0; this.owed = 0;
        this.light.intensity = 0;
        this.points.visible = false;
        pyroWorker.postMessage({ type: 'reset', id: this.id });
    }

    dispose() {
        pyroWorker.removeEventListener('message', this.onWorkerMessage);
        pyroWorker.postMessage({ type: 'dispose', id: this.id });
        scene.remove(this.points);
        scene.remove(this.light);
        this.geo.dispose();
        this.points.material.dispose();
    }
}

export function initPyroSystems() {
    appState.pyroSystems.forEach(p => p.dispose());
    stopStageEffects(); // confetti and CO₂ of the stage before
    const custom = CFG.stagePreset === 'custom' ? appState.compiledCustomLayout : null;
    // Positions per stage (src/StageLayouts.js): flames at the stage edge,
    // spark fountains on the DJ table; own stages: the flame units placed there.
    const pyro = getPyroLayout(CFG.stagePreset || 'openair', CFG.stageSize, custom);
    appState.pyroSystems = [
        ...pyro.flames.map(f => new PyroSystem({ ...f, type: 'flame' })),
        ...pyro.sparks.map(s => new PyroSystem({ ...s, type: 'spark' })),
    ];
}

export function setupPyro() {
    pyroWorker = new Worker(new URL('../pyro-worker.js', import.meta.url), { type: 'module' });
    try { appState.pyroUserOff = localStorage.getItem(PYRO_OFF_KEY) === '1'; } catch (_) { /* private mode */ }
    fireMaterial = makeParticleMaterial(1);
    sparkMaterial = makeParticleMaterial(0);
    PYRO_SHARED_MEMORY = typeof SharedArrayBuffer !== 'undefined'
        && (typeof crossOriginIsolated === 'undefined' || crossOriginIsolated === true);
    // Initialize on page load (hidden until something fires)
    initPyroSystems();
}
