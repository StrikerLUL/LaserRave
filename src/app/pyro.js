// Pyrotechnik system (simulation runs in pyro-worker.js).
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { STAGE_PRESETS } from '../StagePresets.js';
import { getPyroLayout } from '../StageLayouts.js';
import { appState } from './state.js';
import { camera, scene } from './scene.js';

// ─────────────────────────────────────────────
//  PYROTECHNIK SYSTEM (Offloaded to Worker)
// ─────────────────────────────────────────────

let pyroWorker; // set in setupPyro()
let pyroSystemIdCounter = 0;

let pyroAudioListener = null;
function getPyroAudioListener(camera) {
    if (!pyroAudioListener) {
        pyroAudioListener = new THREE.AudioListener();
        camera.add(pyroAudioListener);
    }
    return pyroAudioListener;
}

// Every PyroSystem used to build its Web Audio graph in its constructor, which
// runs at page load. That constructed an AudioContext before any user gesture
// (Chrome then logs "The AudioContext was not allowed to start" and leaves it
// suspended) and generated one 2-second white-noise buffer per system. The graph
// is now built on the first user interaction, and the noise buffer is shared.
let pyroAudioUnlocked = false;
let sharedPyroNoiseBuffer = null;

function getSharedPyroNoiseBuffer(ctx) {
    if (!sharedPyroNoiseBuffer || sharedPyroNoiseBuffer.sampleRate !== ctx.sampleRate) {
        const bufferSize = Math.floor(ctx.sampleRate * 2); // 2 seconds
        sharedPyroNoiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const output = sharedPyroNoiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) output[i] = Math.random() * 2 - 1;
    }
    return sharedPyroNoiseBuffer;
}

/** Builds the deferred pyro audio graphs. Safe to call more than once. */
function unlockPyroAudio() {
    if (pyroAudioUnlocked) return;
    pyroAudioUnlocked = true;
    appState.pyroSystems.forEach(ps => { try { ps.initAudio(); } catch (e) { console.warn('[Pyro] audio init failed', e); } });
    if (pyroAudioListener && pyroAudioListener.context && pyroAudioListener.context.state === 'suspended') {
        pyroAudioListener.context.resume().catch(() => {});
    }
}

// WebGPU-native particle materials using PointsNodeMaterial + TSL
// A soft radial gradient disc — stays fully compatible with the WebGPU RenderPipeline.
function makeParticleMaterial(baseSize, baseOpacity) {
    return new THREE.ShaderMaterial({
        uniforms: {
            uOpacity: { value: baseOpacity },
            uPointScale: { value: 350 }, // picture height, see PyroSystem.update
            uBokehStretch: { value: 1.0 }
        },
        vertexShader: `
            attribute float aSize;
            attribute vec3 aColor;
            uniform float uPointScale;
            varying vec3 vCol;
            void main() {
                vCol = aColor;
                vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                gl_PointSize = aSize * (uPointScale / -mvPosition.z);
                gl_Position = projectionMatrix * mvPosition;
            }
        `,
        fragmentShader: `
            varying vec3 vCol;
            uniform float uOpacity;
            uniform float uBokehStretch;
            void main() {
                vec2 coord = gl_PointCoord - vec2(0.5);
                coord.x *= uBokehStretch;
                float dist = length(coord) * 2.0;
                if (dist > 1.0) discard;
                float alpha = smoothstep(1.0, 0.0, dist);
                gl_FragColor = vec4(vCol, alpha * uOpacity);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending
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
    if (!on) { appState.pyroFireTimer = 0; appState.pyroSystems.forEach(ps => { ps.points.visible = false; }); }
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

export function firePyro(seconds = 1.2) {
    appState.pyroFireTimer = Math.max(appState.pyroFireTimer, seconds);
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
    constructor({ x, y, z, type = 'flame', maxParticles = 15000, emitDir = {x:0,y:1,z:0}, spread = 0.4 }) {
        this.id = pyroSystemIdCounter++;
        this.type = type; // expose so animate loop can check isFlame / isSpark
        this.maxParticles = maxParticles;
        this.isUpdating = false;

        this.geo = new THREE.BufferGeometry();
        const n = maxParticles;
        
        // SharedArrayBuffer for zero-copy worker communication. It only exists
        // when the page is cross-origin isolated (COOP/COEP headers, see
        // vite.config.js). Served any other way, `new SharedArrayBuffer` threw
        // here and took the whole pyro system (and the page start) down; now
        // the worker sends copies instead.
        this.shared = PYRO_SHARED_MEMORY;
        const Buf = this.shared ? SharedArrayBuffer : ArrayBuffer;
        const posBuffer = new Buf(n * 3 * 4);
        const ageBuffer = new Buf(n * 4);
        const ltBuffer = new Buf(n * 4);
        const sizeBuffer = new Buf(n * 4);
        const colorBuffer = new Buf(n * 3 * 4);
        
        this.posAttr   = new THREE.BufferAttribute(new Float32Array(posBuffer), 3).setUsage(THREE.DynamicDrawUsage);
        this.ageAttr   = new THREE.BufferAttribute(new Float32Array(ageBuffer), 1).setUsage(THREE.DynamicDrawUsage);
        this.ltAttr    = new THREE.BufferAttribute(new Float32Array(ltBuffer), 1).setUsage(THREE.DynamicDrawUsage);
        this.sizeAttr  = new THREE.BufferAttribute(new Float32Array(sizeBuffer), 1).setUsage(THREE.DynamicDrawUsage);
        this.colorAttr = new THREE.BufferAttribute(new Float32Array(colorBuffer), 3).setUsage(THREE.DynamicDrawUsage);
        this.geo.setAttribute('position', this.posAttr);
        this.geo.setAttribute('aAge',     this.ageAttr);
        this.geo.setAttribute('aLifetime',this.ltAttr);
        this.geo.setAttribute('aSize',    this.sizeAttr);
        this.geo.setAttribute('aColor',   this.colorAttr);
        this.geo.setDrawRange(0, 0);

        const mat = (type === 'flame') ? fireMaterial.clone() : sparkMaterial.clone();
        this.points = new THREE.Points(this.geo, mat);
        this.points.frustumCulled = false;
        scene.add(this.points);

        // Add dynamic light
        this.light = new THREE.PointLight(0xffaa55, 0, 20);
        this.light.position.set(x, y + 2, z);
        scene.add(this.light);

        // Procedural audio is built lazily — see unlockPyroAudio().
        this.sound = null;
        this.noiseSource = null;
        this.filter = null;
        this.gainNode = null;
        if (pyroAudioUnlocked) this.initAudio();

        pyroWorker.postMessage({
            type: 'init',
            id: this.id,
            config: this.shared
                ? { x, y, z, type, maxParticles, emitDir, spread, shared: true, posBuffer, ageBuffer, ltBuffer, sizeBuffer, colorBuffer }
                : { x, y, z, type, maxParticles, emitDir, spread, shared: false }
        });

        this.onWorkerMessage = (e) => {
            const { type, id, burstIntensity, arrays } = e.data;
            if (type === 'updated' && id === this.id) {
                if (arrays) {
                    this.posAttr.array.set(arrays.pos);
                    this.ageAttr.array.set(arrays.age);
                    this.ltAttr.array.set(arrays.lt);
                    this.sizeAttr.array.set(arrays.size);
                    this.colorAttr.array.set(arrays.color);
                }
                this.posAttr.needsUpdate = true;
                this.ageAttr.needsUpdate = true;
                this.ltAttr.needsUpdate = true;
                this.sizeAttr.needsUpdate = true;
                this.colorAttr.needsUpdate = true;
                this.geo.setDrawRange(0, this.maxParticles);
                this.isUpdating = false;
                if (settled && !pyroBusy()) { const done = settled; settled = null; done(); }

                // Sync light and sound
                if (this.type === 'flame' && burstIntensity !== undefined) {
                    this.light.intensity = burstIntensity * 10;

                    if (!this.sound || !this.gainNode) return; // audio not unlocked yet
                    const now = this.sound.context.currentTime;
                    // Hiss/roar
                    // no roar from the speakers while a video is exported
                    this.gainNode.gain.setTargetAtTime(appState.isOfflineRendering ? 0 : burstIntensity * 1.5, now, 0.05);
                    this.filter.frequency.setTargetAtTime(500 + burstIntensity * 3000, now, 0.05);
                }
            }
        };

        pyroWorker.addEventListener('message', this.onWorkerMessage);
    }

    /** Creates this system's Web Audio graph. Called after the first user gesture. */
    initAudio() {
        if (this.sound) return;

        this.sound = new THREE.PositionalAudio(getPyroAudioListener(camera));
        this.sound.setRefDistance(5);
        this.sound.setVolume(0);

        const ctx = this.sound.context;
        this.noiseSource = ctx.createBufferSource();
        this.noiseSource.buffer = getSharedPyroNoiseBuffer(ctx);
        this.noiseSource.loop = true;

        this.filter = ctx.createBiquadFilter();
        this.filter.type = 'lowpass';
        this.filter.frequency.value = 500;

        this.gainNode = ctx.createGain();
        this.gainNode.gain.value = 0;

        this.noiseSource.connect(this.filter);
        this.filter.connect(this.gainNode);

        this.sound.setNodeSource(this.gainNode);
        this.points.add(this.sound);

        // Runs continuously but silent (gain = 0) until a burst raises it.
        this.noiseSource.start(0);
    }

    triggerBang() {
        if (!this.sound || !this.sound.context) return;
        const ctx = this.sound.context;
        const now = ctx.currentTime;
        
        // Short, explosive low-end punch
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const oscGain = ctx.createGain();
        osc.connect(oscGain);
        if (this.sound.getInput) oscGain.connect(this.sound.getInput());
        
        osc.frequency.setValueAtTime(150, now);
        osc.frequency.exponentialRampToValueAtTime(40, now + 0.1);
        
        oscGain.gain.setValueAtTime(2.0, now);
        oscGain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
        
        osc.start(now);
        osc.stop(now + 0.2);
        
        // Noise burst for the pop
        if (this.noiseSource && this.noiseSource.buffer) {
            const noise = ctx.createBufferSource();
            noise.buffer = this.noiseSource.buffer;
            const noiseFilter = ctx.createBiquadFilter();
            noiseFilter.type = 'lowpass';
            noiseFilter.frequency.setValueAtTime(3000, now);
            noiseFilter.frequency.exponentialRampToValueAtTime(200, now + 0.2);
            
            const noiseGain = ctx.createGain();
            noiseGain.gain.setValueAtTime(3.0, now);
            noiseGain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
            
            noise.connect(noiseFilter);
            noiseFilter.connect(noiseGain);
            if (this.sound.getInput) noiseGain.connect(this.sound.getInput());
            
            noise.start(now);
            noise.stop(now + 0.3);
        }
    }

    update(dt, globalT, energy, bass, mid, high, kick, windX, windY, pyroIntensity, isPeak) {
        if (this.isUpdating) return;
        this.isUpdating = true;
        // Particle size follows the picture height, else a 4K video had tiny flames.
        // The preview stays as it was (350 per 950 px).
        this.points.material.uniforms.uPointScale.value = appState.exportView ? 350 * appState.exportView.height / 950 : 350;

        // The sound only exists after the first click/keypress (browser audio
        // policy). Without this check the first peak threw here, left
        // isUpdating stuck on true and froze that flame for good.
        if (!appState.isOfflineRendering && this.type === 'flame' && isPeak && kick > 0.8 && this.sound && this.sound.context) {
            const ctx = this.sound.context;
            if (!this.lastBangTime || ctx.currentTime - this.lastBangTime > 0.25) {
                this.lastBangTime = ctx.currentTime;
                this.triggerBang();
            }
        }

        pyroWorker.postMessage({
            type: 'update',
            id: this.id,
            data: {
                dt, globalT, energy, bass, mid, high, kick, windX, windY, pyroIntensity, isPeak
            }
        });
    }

    dispose() {
        pyroWorker.removeEventListener('message', this.onWorkerMessage);
        pyroWorker.postMessage({ type: 'dispose', id: this.id });
        scene.remove(this.points);
        scene.remove(this.light);
        if (this.sound && this.sound.parent) this.sound.parent.remove(this.sound);
        if (this.noiseSource) this.noiseSource.stop();
        this.geo.dispose();
        if (this.points.material) this.points.material.dispose();
    }
}

export function initPyroSystems() {
    // Clear old
    appState.pyroSystems.forEach(p => p.dispose());
    appState.pyroSystems = [];

    const presetKey = CFG.stagePreset || 'openair';

    if (presetKey === 'custom' && appState.compiledCustomLayout && appState.compiledCustomLayout.co2Jets && appState.compiledCustomLayout.co2Jets.length > 0) {
        appState.compiledCustomLayout.co2Jets.forEach(jet => {
            appState.pyroSystems.push(new PyroSystem({
                x: jet.position.x,
                y: jet.position.y || 0.1,
                z: jet.position.z,
                type: 'flame',
                maxParticles: 400,
                emitDir: { x: 0, y: 1.0, z: 0 },
                spread: 0.2
            }));
        });
        return;
    }

    // Positions per stage (src/StageLayouts.js): flames at the stage edge,
    // spark fountains on the DJ table, nothing inside walls.
    const pyro = getPyroLayout(presetKey, CFG.stageSize, STAGE_PRESETS[presetKey] || null);
    pyro.flames.forEach(f => appState.pyroSystems.push(new PyroSystem({ ...f, type: 'flame' })));
    pyro.sparks.forEach(sp => appState.pyroSystems.push(new PyroSystem({ ...sp, type: 'spark' })));
}

export function setupPyro() {
    pyroWorker = new Worker(new URL('../pyro-worker.js', import.meta.url), { type: 'module' });
    // Browsers only allow an AudioContext to start inside a user gesture, so arm the
    // pyro audio on the first interaction of any kind and then stop listening.
    if (typeof window !== 'undefined') {
        const armPyroAudio = () => unlockPyroAudio();
        ['pointerdown', 'keydown', 'touchstart'].forEach(evt =>
            window.addEventListener(evt, armPyroAudio, { once: true, passive: true })
        );
    }
    try { appState.pyroUserOff = localStorage.getItem(PYRO_OFF_KEY) === '1'; } catch (_) { /* private mode */ }
    fireMaterial = makeParticleMaterial(0.8,  0.95);
    sparkMaterial = makeParticleMaterial(0.25, 0.95);
    PYRO_SHARED_MEMORY = typeof SharedArrayBuffer !== 'undefined'
        && (typeof crossOriginIsolated === 'undefined' || crossOriginIsolated === true);
    // Initialize on page load (hidden until enabled)
    initPyroSystems();
}
