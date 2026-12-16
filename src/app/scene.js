// Scene setup: renderer, camera, controls, post-processing chain and the shared scene globals.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
// NOTE: this project renders with THREE.WebGLRenderer, not WebGPURenderer.
// The show is built on raw GLSL ShaderMaterial (laser beams, volumetric haze,
// fog, LED wall), which WebGPURenderer cannot compile — it needs TSL node
// materials. The former WebGPU/TSL post-processing path was therefore disabled
// by an unconditional `throw` and never executed a single time; it has been
// removed along with the `three/tsl` + `three/webgpu` imports it pulled into the
// bundle. Post-processing now runs through EffectComposer (imported below).
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { AfterimagePass } from 'three/examples/jsm/postprocessing/AfterimagePass.js';
import { FilmPass } from 'three/examples/jsm/postprocessing/FilmPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { RGBShiftShader } from 'three/examples/jsm/shaders/RGBShiftShader.js';
import { STAGE_PRESETS } from '../StagePresets.js';
import {
    CAMERA_RULES, getCameraBounds, safeCameraPosition, createShotClock, canCut, markCut,
    pickNextShot, buildTvShots
} from '../CameraDirector.js';
import {
    createRainParticleSystem, updateRainParticles, emitSplashBurst,
    calculateLaserRainReflection, createRainStreakTexture
} from '../WeatherEffects.js';
import { ProceduralRainSynth } from '../AudioProcessor.js';
import { PhotoModeManager } from '../PhotoMode.js';
import { MIDIManager } from '../MIDIController.js';
import { appState } from './state.js';
import { activeBeams } from './lasers.js';

// ─────────────────────────────────────────────
//  SCENE SETUP
// ─────────────────────────────────────────────

let W, H; // set in setupScene()

export let renderer;
export let scene; // set in setupScene()
export let camera; // set in setupScene()
export let tvShotClock; // set in setupScene()
const tvRecentShots = [];
const lastLaserBeams = [];             // flat [ox,oy,oz,dx,dy,dz,...] from the previous frame
const _camSafe = new THREE.Vector3();
export let cinematicClock; // set in setupScene()

export function refreshCameraZone() {
    const preset = STAGE_PRESETS[CFG.stagePreset] || null;
    appState.camBounds = getCameraBounds(CFG.stagePreset || 'openair', {
        stageSize: CFG.stageSize,
        cameraZone: preset && preset.cameraZone,
    });
    appState.tvShots = buildTvShots(appState.camBounds);
    appState.currentTvCamIdx = appState.currentTvCamIdx % appState.tvShots.length;
}

export function cutTvCamera(reason) {
    if (!appState.tvShots.length) refreshCameraZone();
    if (!canCut(tvShotClock, appState.camTime, reason)) return false;
    tvRecentShots.push(appState.currentTvCamIdx);
    if (tvRecentShots.length > 4) tvRecentShots.shift();
    appState.currentTvCamIdx = pickNextShot(appState.tvShots.length, appState.currentTvCamIdx, tvRecentShots);
    markCut(tvShotClock, appState.camTime);
    appState.justCut = true;
    return true;
}

/** Copies the laser beams that were drawn this frame (read by the cameras next frame). */
export function snapshotLaserBeams() {
    lastLaserBeams.length = 0;
    for (let i = 0; i < activeBeams.length; i++) {
        const b = activeBeams[i];
        if (!b.isLaser) continue;
        lastLaserBeams.push(b.pos.x, b.pos.y, b.pos.z, b.dir.x, b.dir.y, b.dir.z);
    }
}

/** Clamps a camera target into the zone in front of the stage and out of the beams. */
export function safeCamTarget(x, y, z) {
    if (!appState.camBounds) refreshCameraZone();
    const p = safeCameraPosition({ x, y, z }, appState.camBounds, lastLaserBeams, CAMERA_RULES.beamClearance);
    return _camSafe.set(p.x, p.y, p.z);
}
export const dronePos = new THREE.Vector3(0, 8, 30);
export const droneVel = new THREE.Vector3(0, 0, 0);
export const activeKeys = {};

// Spring-damper physical shake vectors for speakers sonic boom rumble
export const droneShakeOffset = new THREE.Vector3();
export const droneShakeVel = new THREE.Vector3();
export const droneShakeRot = new THREE.Vector2(); // x: pitch shake, y: yaw shake
export const droneShakeRotVel = new THREE.Vector2();
// ─── Photo Mode State (R5) ───────────────────────────────────
export let photoModeManager; // set in setupScene()
// ─── Web MIDI Controller State (R7) ──────────────────────────
export let midiManager; // set in setupScene()

// Physical scanner mirror physics state
export let galvoPos = new THREE.Vector2(0, 0);
export let galvoVel = new THREE.Vector2(0, 0);
export let galvoHistory = [];
export const maxGalvoHistory = 1000;

// ── Weather & Rain Particle System Globals (R3) ───────────────
let rainSystem = null;
let rainPoints = null;
let rainGeometry = null;
let rainPosAttr = null;
let rainColAttr = null;

let splashPoints = null;
let splashGeometry = null;
let splashPosAttr = null;
let splashColAttr = null;

export let rainEnabled = false;
let rainStreakTex = null;
export let rainAudioSynth; // set in setupScene()

export function initRainParticleSystem(intensity = 4000) {
    if (rainPoints) {
        scene.remove(rainPoints);
        if (rainGeometry) rainGeometry.dispose();
    }
    if (splashPoints) {
        scene.remove(splashPoints);
        if (splashGeometry) splashGeometry.dispose();
    }

    appState.rainIntensity = intensity;
    rainSystem = createRainParticleSystem(appState.rainIntensity);

    if (!rainStreakTex) {
        rainStreakTex = createRainStreakTexture();
    }

    // Rain points geometry
    rainGeometry = new THREE.BufferGeometry();
    rainPosAttr = new THREE.BufferAttribute(rainSystem.positions, 3);
    rainGeometry.setAttribute('position', rainPosAttr);

    const colorFloats = new Float32Array(rainSystem.count * 3);
    for (let i = 0; i < rainSystem.count; i++) {
        colorFloats[i * 3]     = 0.533; // 0x88
        colorFloats[i * 3 + 1] = 0.733; // 0xbb
        colorFloats[i * 3 + 2] = 1.000; // 0xff
    }
    rainColAttr = new THREE.BufferAttribute(colorFloats, 3);
    rainGeometry.setAttribute('color', rainColAttr);

    const rainMat = new THREE.PointsMaterial({
        size: 1.8,
        vertexColors: true,
        transparent: true,
        opacity: 0.75,
        map: rainStreakTex,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });

    rainPoints = new THREE.Points(rainGeometry, rainMat);
    rainPoints.visible = rainEnabled;
    scene.add(rainPoints);

    // Splash points pool (max 250 particles)
    const maxSplashCount = 250;
    const splashPositions = new Float32Array(maxSplashCount * 3);
    const splashColors = new Float32Array(maxSplashCount * 3);
    splashGeometry = new THREE.BufferGeometry();
    splashPosAttr = new THREE.BufferAttribute(splashPositions, 3);
    splashColAttr = new THREE.BufferAttribute(splashColors, 3);
    splashGeometry.setAttribute('position', splashPosAttr);
    splashGeometry.setAttribute('color', splashColAttr);

    const splashMat = new THREE.PointsMaterial({
        size: 0.6,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });

    splashPoints = new THREE.Points(splashGeometry, splashMat);
    splashPoints.visible = rainEnabled;
    scene.add(splashPoints);
}

export function updateRainVisuals(dt) {
    if (!rainEnabled || !rainSystem || dt <= 0) {
        if (rainPoints) rainPoints.visible = false;
        if (splashPoints) splashPoints.visible = false;
        return;
    }
    rainPoints.visible = true;
    splashPoints.visible = true;

    // Wind drift configuration
    const windX = CFG.windX !== undefined ? (CFG.windX * 0.1) : 0.5;
    const impacts = updateRainParticles(rainSystem, dt, { x: windX, z: -0.2 });

    // Emit floor splashes upon impact
    const maxImpactsToProcess = Math.min(impacts.length, 12);
    for (let i = 0; i < maxImpactsToProcess; i++) {
        emitSplashBurst(rainSystem, impacts[i], Math.floor(3 + Math.random() * 3));
    }

    // Collect active laser beams for proximity coloring
    const activeLaserBeams = [];
    for (let b = 0; b < activeBeams.length; b++) {
        const bm = activeBeams[b];
        if (bm && bm.pos && bm.dir) {
            activeLaserBeams.push({
                active: true,
                start: bm.pos,
                end: {
                    x: bm.pos.x + bm.dir.x * 50.0,
                    y: bm.pos.y + bm.dir.y * 50.0,
                    z: bm.pos.z + bm.dir.z * 50.0
                },
                color: bm.color
            });
        }
    }

    // Laser proximity reflection check & color update
    const colors = rainColAttr.array;
    const pos = rainSystem.positions;
    const count = rainSystem.count;
    const tempP = { x: 0, y: 0, z: 0 };
    const tempCol = new THREE.Color();

    for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        tempP.x = pos[i3];
        tempP.y = pos[i3 + 1];
        tempP.z = pos[i3 + 2];

        if (activeLaserBeams.length > 0) {
            const ref = calculateLaserRainReflection(tempP, activeLaserBeams, 0.8);
            if (ref.isReflected) {
                tempCol.set(ref.color);
                colors[i3]     = tempCol.r;
                colors[i3 + 1] = tempCol.g;
                colors[i3 + 2] = tempCol.b;
                continue;
            }
        }
        // Default rain color (0x88bbff)
        colors[i3]     = 0.533;
        colors[i3 + 1] = 0.733;
        colors[i3 + 2] = 1.000;
    }

    rainPosAttr.needsUpdate = true;
    rainColAttr.needsUpdate = true;

    // Update Splash Geometry Pool
    const sPos = splashPosAttr.array;
    const sCol = splashColAttr.array;
    let sIdx = 0;

    for (let b = 0; b < rainSystem.activeSplashes.length && sIdx < 250; b++) {
        const burst = rainSystem.activeSplashes[b];
        for (let p = 0; p < burst.particles.length && sIdx < 250; p++) {
            const pt = burst.particles[p];
            const p3 = sIdx * 3;
            sPos[p3]     = pt.x;
            sPos[p3 + 1] = pt.y;
            sPos[p3 + 2] = pt.z;
            sCol[p3]     = 0.7 * pt.alpha;
            sCol[p3 + 1] = 0.9 * pt.alpha;
            sCol[p3 + 2] = 1.0 * pt.alpha;
            sIdx++;
        }
    }
    // Clear unused slots
    for (let k = sIdx; k < 250; k++) {
        const k3 = k * 3;
        sPos[k3 + 1] = -100;
    }
    splashPosAttr.needsUpdate = true;
    splashColAttr.needsUpdate = true;
}

export function setRainState(enabled, intensity = appState.rainIntensity) {
    rainEnabled = enabled;
    appState.rainIntensity = intensity;

    const chk = document.getElementById('param-weather-rain');
    if (chk) chk.checked = enabled;
    const sld = document.getElementById('param-rain-intensity');
    if (sld) sld.value = intensity;
    const val = document.getElementById('val-rain-intensity');
    if (val) val.textContent = intensity;

    if (enabled) {
        if (!rainSystem || rainSystem.count !== intensity) {
            initRainParticleSystem(intensity);
        }
        if (rainPoints) rainPoints.visible = true;
        if (splashPoints) splashPoints.visible = true;
        if (appState.audioCtx) {
            rainAudioSynth.init(appState.audioCtx);
            rainAudioSynth.start(intensity);
        }
    } else {
        if (rainPoints) rainPoints.visible = false;
        if (splashPoints) splashPoints.visible = false;
        rainAudioSynth.stop();
    }
}

export const LASER_FONT = {
  'A': [[[0,0],[0,0.6],[0.5,1],[1,0.6],[1,0]], [[0,0.4],[1,0.4]]],
  'B': [[[0,0],[0,1],[0.8,1],[1,0.75],[0.8,0.5],[0,0.5]], [[0.8,0.5],[1,0.25],[0.8,0],[0,0]]],
  'C': [[[1,0.25],[0.75,0],[0.25,0],[0,0.25],[0,0.75],[0.25,1],[0.75,1],[1,0.75]]],
  'D': [[[0,0],[0,1],[0.6,1],[1,0.65],[1,0.35],[0.6,0],[0,0]]],
  'E': [[[1,0],[0,0],[0,1],[1,1]], [[0,0.5],[0.8,0.5]]],
  'F': [[[0,0],[0,1],[1,1]], [[0,0.5],[0.8,0.5]]],
  'G': [[[1,0.75],[0.75,1],[0.25,1],[0,0.75],[0,0.25],[0.25,0],[0.75,0],[1,0.25],[1,0.5],[0.5,0.5]]],
  'H': [[[0,0],[0,1]], [[1,0],[1,1]], [[0,0.5],[1,0.5]]],
  'I': [[[0.2,0],[0.8,0]], [[0.2,1],[0.8,1]], [[0.5,0],[0.5,1]]],
  'J': [[[0,0.25],[0.25,0],[0.5,0],[0.8,0.25],[0.8,1]], [[0.5,1],[1,1]]],
  'K': [[[0,0],[0,1]], [[1,0],[0,0.4]], [[0.1,0.45],[1,1]]],
  'L': [[[0,1],[0,0],[1,0]]],
  'M': [[[0,0],[0,1],[0.5,0.5],[1,1],[1,0]]],
  'N': [[[0,0],[0,1],[1,0],[1,1]]],
  'O': [[[0,0.25],[0,0.75],[0.25,1],[0.75,1],[1,0.75],[1,0.25],[0.75,0],[0.25,0],[0,0.25]]],
  'P': [[[0,0],[0,1],[0.8,1],[1,0.75],[0.8,0.5],[0,0.5]]],
  'Q': [[[0,0.25],[0,0.75],[0.25,1],[0.75,1],[1,0.75],[1,0.25],[0.75,0],[0.25,0],[0,0.25]], [[0.6,0.2],[1,0]]],
  'R': [[[0,0],[0,1],[0.8,1],[1,0.75],[0.8,0.5],[0,0.5]], [[0.5,0.5],[1,0]]],
  'S': [[[0,0.25],[0.25,0],[0.75,0],[1,0.25],[1,0.45],[0,0.55],[0,0.75],[0.25,1],[0.75,1],[1,0.75]]],
  'T': [[[0.5,0],[0.5,1]], [[0,1],[1,1]]],
  'U': [[[0,1],[0,0.25],[0.25,0],[0.75,0],[1,0.25],[1,1]]],
  'V': [[[0,1],[0.5,0],[1,1]]],
  'W': [[[0,1],[0.2,0],[0.5,0.5],[0.8,0],[1,1]]],
  'X': [[[0,0],[1,1]], [[1,0],[0,1]]],
  'Y': [[[0.5,0],[0.5,0.5],[0,1]], [[0.5,0.5],[1,1]]],
  'Z': [[[0,1],[1,1],[0,0],[1,0]]],
  '1': [[[0.2,0.8],[0.5,1],[0.5,0]], [[0.2,0],[0.8,0]]],
  '2': [[[0,0.75],[0.25,1],[0.75,1],[1,0.75],[1,0.5],[0,0],[1,0]]],
  '3': [[[0,0.75],[0.25,1],[0.75,1],[1,0.75],[1,0.55],[0.5,0.5]], [[1,0.45],[1,0.25],[0.75,0],[0.25,0],[0,0.25]]],
  '4': [[[0.8,0],[0.8,1],[0,0.3],[1,0.3]]],
  '5': [[[1,1],[0,1],[0,0.55],[0.75,0.55],[1,0.35],[1,0.15],[0.75,0],[0,0]]],
  '6': [[[1,0.75],[0.75,1],[0.25,1],[0,0.75],[0,0.25],[0.25,0],[0.75,0],[1,0.25],[1,0.45],[0,0.45]]],
  '7': [[[0,1],[1,1],[0.4,0]]],
  '8': [[[0,0.25],[0.25,0],[0.75,0],[1,0.25],[1,0.45],[0,0.55],[0,0.75],[0.25,1],[0.75,1],[1,0.75],[1,0.55],[0,0.45],[0,0.25]]],
  '9': [[[1,0.55],[0,0.55],[0,0.75],[0.25,1],[0.75,1],[1,0.75],[1,0.25],[0.75,0],[0,0]]],
  '-': [[[0.25,0.5],[0.75,0.5]]],
  '!': [[[0.5,0.3],[0.5,1]], [[0.5,0],[0.5,0.1]]],
  '?': [[[0,0.75],[0.25,1],[0.75,1],[1,0.75],[1,0.5],[0.5,0.35],[0.5,0.25]], [[0.5,0],[0.5,0.1]]],
  '.': [[[0.45,0],[0.45,0.1],[0.55,0.1],[0.55,0],[0.45,0]]],
  '+': [[[0.2,0.5],[0.8,0.5]], [[0.5,0.2],[0.5,0.8]]],
  '*': [[[0.2,0.2],[0.8,0.8]], [[0.8,0.2],[0.2,0.8]], [[0.5,0.1],[0.5,0.9]], [[0.1,0.5],[0.9,0.5]]],
  '/': [[[0.1,0],[0.9,1]]],
  '=': [[[0.2,0.35],[0.8,0.35]], [[0.2,0.65],[0.8,0.65]]]
};

export const baseCamPos = new THREE.Vector3(0, 10, 45);
export const baseCamTarget = new THREE.Vector3(0, 6, 0);
export const autoCamFocus = new THREE.Vector3(0, 5, -10);
export let controls; // set in setupScene()

// Raycaster
export const raycaster = new THREE.Raycaster();
export const mouse = new THREE.Vector2();

// Uniform holders for the VHS/blur controls. These used to be TSL uniform() nodes;
// they are plain boxes now and are mirrored onto the EffectComposer passes.
export const afterImageDamp  = { value: 0.88 };
export const filmTimeUniform = { value: 0.0 };
export const rgbShiftAmount  = { value: 0.0015 };

// ── WebGL EffectComposer chain (the path that actually runs) ─────────────────
export let glComposer     = null;
export let glRenderPass   = null;
export let glBloomPass    = null;
export let glAfterimage   = null;
let glFilmPass     = null;
export let glRgbShiftPass = null;
let glOutputPass   = null;
const GL_BLOOM_RADIUS    = 0.5;
const GL_BLOOM_THRESHOLD = 0.55;

/**
 * Builds the WebGL post chain. Order matters: bloom has to see the raw HDR-ish
 * scene, the grain/shift artefacts go on top of it, and OutputPass does the
 * tone mapping + sRGB conversion last.
 */
export function initGLComposer() {
    if (!renderer || !renderer.domElement || typeof renderer.getSize !== 'function') return;
    try {
        disposeGLComposer();
        const size = renderer.getSize(new THREE.Vector2());
        glComposer = new EffectComposer(renderer);
        glComposer.setPixelRatio(renderer.getPixelRatio ? renderer.getPixelRatio() : 1);
        glComposer.setSize(size.x, size.y);

        glRenderPass = new RenderPass(scene, camera);
        glComposer.addPass(glRenderPass);

        glBloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), appState.glBloomStrength, GL_BLOOM_RADIUS, GL_BLOOM_THRESHOLD);
        glComposer.addPass(glBloomPass);

        glAfterimage = new AfterimagePass(0.88);
        glAfterimage.enabled = false;
        glComposer.addPass(glAfterimage);

        glFilmPass = new FilmPass(0.35, false);
        glFilmPass.enabled = false;
        glComposer.addPass(glFilmPass);

        glRgbShiftPass = new ShaderPass(RGBShiftShader);
        glRgbShiftPass.uniforms.amount.value = 0.0015;
        glRgbShiftPass.enabled = false;
        glComposer.addPass(glRgbShiftPass);

        // OutputPass reads renderer.toneMapping / outputColorSpace and applies them in
        // its shader. WebGLRenderer skips tone mapping when drawing into a render
        // target, so this is the only place it happens — it must stay ACESFilmic or
        // the HDR values clip straight to white.
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        glOutputPass = new OutputPass();
        glComposer.addPass(glOutputPass);

        console.log('WebGL post-processing (bloom) initialized');
    } catch (e) {
        console.warn('WebGL post-processing setup failed, rendering without bloom:', e);
        disposeGLComposer();
    }
}

export function disposeGLComposer() {
    if (glComposer) {
        try {
            glComposer.passes.forEach(pass => { if (typeof pass.dispose === 'function') pass.dispose(); });
            if (typeof glComposer.dispose === 'function') glComposer.dispose();
        } catch (e) { /* renderer may already be gone */ }
    }
    glComposer = glRenderPass = glBloomPass = glAfterimage = glFilmPass = glRgbShiftPass = glOutputPass = null;
}

// Proxy compat objects so legacy code that references filmPass.enabled etc still works
export const afterimagePass = { enabled: false };
export const filmPass     = { enabled: false, uniforms: { time: { get value() { return filmTimeUniform.value; }, set value(v) { filmTimeUniform.value = v; } } } };
export const rgbShiftPass = { enabled: false, uniforms: { amount: { get value() { return rgbShiftAmount.value; }, set value(v) { rgbShiftAmount.value = v; } } } };

export function syncScreenFxStyles() {
    if (!renderer || !renderer.domElement || !renderer.domElement.style) return;

    // When a real post chain is active, afterimage/grain/shift are rendered by the
    // GPU passes — stacking a CSS blur + hue-rotate on top of that just smears the
    // image and costs an extra full-screen composite. Only DoF has no pass.
    const hasRealChain = !!glComposer;
    const blurAmount = (appState.fxBlurEnabled && !hasRealChain) ? 1.0 : 0;
    const dofAmount = appState.fxDofEnabled ? 1.2 : 0;
    const vhsHue = (appState.fxVhsEnabled && !hasRealChain) ? (Math.sin(filmTimeUniform.value * 3.0) * 2.0) : 0;

    if (!blurAmount && !dofAmount && !vhsHue && !(appState.fxVhsEnabled && !hasRealChain)) {
        renderer.domElement.style.filter = '';
        return;
    }

    const filters = [];
    if (blurAmount > 0) filters.push(`blur(${blurAmount}px)`);
    if (dofAmount > 0) filters.push(`blur(${dofAmount}px)`);
    if (appState.fxVhsEnabled && !hasRealChain) {
        filters.push('contrast(1.12) saturate(1.22) brightness(1.03)');
        filters.push(`hue-rotate(${vhsHue}deg)`);
    }
    renderer.domElement.style.filter = filters.join(' ');
}
// Rebuilds the output chain to include only the active effects
export function rebuildPostChain() {
    // WebGL path: passes are pre-built, we just toggle them.
    if (glComposer) {
        if (glAfterimage)   glAfterimage.enabled   = appState.fxBlurEnabled;
        if (glFilmPass)     glFilmPass.enabled     = appState.fxVhsEnabled;
        if (glRgbShiftPass) glRgbShiftPass.enabled = appState.fxVhsEnabled || appState.droneEnabled;
    }
    syncScreenFxStyles();
}

export function setupScene() {
    W = window.innerWidth;
    H = window.innerHeight;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance"
      });
      renderer.setSize(W, H);
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      renderer.shadowMap.enabled = true;
      // PCFSoftShadowMap is deprecated as of three r183 and silently falls back to
      // PCFShadowMap while logging a warning on every load. Ask for what we actually
      // get; the softness now comes from the radius set on each light's shadow.
      renderer.shadowMap.type = THREE.PCFShadowMap;
      console.log('WebGLRenderer initialized successfully');
      document.getElementById('canvas-container').appendChild(renderer.domElement);
    } catch (e) {
      console.error("Critical renderer initialization error:", e);
      const fallbackDiv = document.createElement('div');
      fallbackDiv.style.position = 'absolute';
      fallbackDiv.style.top = '50%';
      fallbackDiv.style.left = '50%';
      fallbackDiv.style.transform = 'translate(-50%, -50%)';
      fallbackDiv.style.color = 'white';
      fallbackDiv.style.backgroundColor = 'rgba(255, 0, 0, 0.8)';
      fallbackDiv.style.padding = '20px';
      fallbackDiv.style.borderRadius = '10px';
      fallbackDiv.style.fontFamily = 'sans-serif';
      fallbackDiv.style.zIndex = '9999';
      fallbackDiv.innerHTML = '<h3>WebGL Error</h3><p>Sorry, your browser or device does not support the WebGL rendering required by this application.</p>';
      document.body.appendChild(fallbackDiv);

      // Mock renderer to prevent immediate downstream TypeError crashes
      renderer = {
        render: () => {},
        setAnimationLoop: (cb) => {
            function loop() { cb(); requestAnimationFrame(loop); }
            requestAnimationFrame(loop);
        },
        setSize: () => {},
        setPixelRatio: () => {},
        toneMapping: THREE.NoToneMapping,
        init: async () => {},
        clear: () => {},
        domElement: Object.assign(document.createElement('canvas'), {
            captureStream: () => new MediaStream()
        })
      };
    }
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(55, W / H, 0.1, 500);
    camera.position.set(0, 12, 60); // Repositioned for the 200m stage scale
    camera.lookAt(0, 5, 0);
    tvShotClock = createShotClock(0);
    cinematicClock = createShotClock(0);
    photoModeManager = new PhotoModeManager();
    midiManager = new MIDIManager(typeof window !== 'undefined' ? window.localStorage : null);
    rainAudioSynth = new ProceduralRainSynth();
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 5, 0);
    controls.minDistance = 5;
    controls.maxDistance = 80;
}
