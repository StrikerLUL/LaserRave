// Stage environment (main stage), shadow casters and additive beam exposure.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { loadLayoutFromStorage, compileCustomStageLayout } from '../StageBuilder.js';
import { getStagePreset, createProceduralStarfield, createNeonSign } from '../StagePresets.js';
import { getStagePlan } from '../stages/index.js';
import { customParts } from '../StageLayouts.js';
import { buildPartMeshes, disposePartMeshes, applyFloorLook } from './stageMeshes.js';
import { createDJAvatarMesh } from '../DJAvatar.js';
import { appState } from './state.js';
import { renderer, scene, setRainState } from './scene.js';
import { activeBeams } from './lasers.js';
import { currentLODLevel } from './laserAnimation.js';

// ─────────────────────────────────────────────
//  STAGE ENVIRONMENT (MAINSTAGE EXPANSION)
// ─────────────────────────────────────────────

// Reduce metalness so ambient light can illuminate them! Without an environment map, metalness 0.9 makes objects pure black.
let floorGeo; // set in setupStageEnvironment()
let floor; // set in setupStageEnvironment()
let grid; // set in setupStageEnvironment()

export let stageGroup; // set in setupStageEnvironment()
let screenMeshes = [];
export let stageBuildQueue = [];

// Dynamic LED Wall Canvas Texture
export let ledCanvas; // set in setupStageEnvironment()
export let ledCtx; // set in setupStageEnvironment()
export let ledTexture; // set in setupStageEnvironment()
export const ledParticles = [];
// Offscreen circular LED pattern mask (drawn in 2D for high performance & reliability)
let ledPatternCanvas; // set in setupStageEnvironment()
let patCtx; // set in setupStageEnvironment()
export let ledPattern; // set in setupStageEnvironment()
export let ledScreenMat; // set in setupStageEnvironment()

export let ambientLight; // set in setupStageEnvironment()
let stageLight; // set in setupStageEnvironment()
let fillLeft; // set in setupStageEnvironment()
let fillRight; // set in setupStageEnvironment()
export let sunLight; // set in setupStageEnvironment()

// ─────────────────────────────────────────────────────────────────────────────
//  SHADOW CASTERS
//
//  The moving heads are geometry only — instanced housings plus additively
//  blended cones. There is no THREE light behind any of them, so before this
//  nothing in the scene could cast a shadow at all. This is a small pool of real
//  SpotLights that gets re-aimed every frame at the brightest active heads,
//  which is what makes light pools on the floor and shadows behind the truss
//  possible in the first place.
//
//  The pool size is fixed on purpose. In three.js the number of shadow-casting
//  lights is part of every material's program cache key, so growing or shrinking
//  it — or toggling a light's `visible` / `castShadow` — forces a full shader
//  recompile and a visible hitch. Unused casters are parked at intensity 0
//  instead, and the LOD system scales shadow *resolution* rather than count.
// ─────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
//  ADDITIVE BEAM EXPOSURE
//
//  The post chain accumulates the additively blended beams in a HalfFloat
//  buffer, and three skips per-material tone mapping when drawing into a render
//  target (it only tone maps straight to the canvas). The previous direct render
//  therefore compressed every beam *before* it was added, which acted as a
//  per-beam limiter; now the raw sum is compressed once at the very end.
//
//  The opacities below were authored against that old behaviour, so unscaled
//  they stack far past 1.0 and drive all three channels to white. Measured on
//  the rendered frame: unscaled, 1.2% of pixels are fully blown and mean
//  saturation is 0.13 — the show reads as a white haze with no discernible
//  beams. At this scale it is 0.04% blown at saturation 0.22, and individual
//  coloured beams are legible again.
// ─────────────────────────────────────────────────────────────────────────────
export const BEAM_HDR_SCALE = 0.45;
// Beams of the moving heads. The heads hang close together on their trusses now
// (they used to float across 120 m), so each beam is thinner in the haze: at the
// old values they added up to a pale curtain that hid the stage.
export const mhCoreOpacity = haze => (0.02 + haze * 0.06) * BEAM_HDR_SCALE * 0.55;
export const mhWashOpacity = haze => haze * 0.02 * BEAM_HDR_SCALE * 0.45;

const SHADOW_CASTER_COUNT = 4;
export const SHADOW_MAP_SIZES = [1024, 512, 0]; // indexed by LOD level; 0 = shadows off
const SHADOW_BIAS = -0.0005;
const SHADOW_BEAM_LEN = 45;              // matches the moving-head cone geometry
let SHADOW_CONE_ANGLE; // set in setupStageEnvironment() // wash cone half-angle

const shadowCasters = [];
let shadowsEnabled = true;
let shadowMapSize; // set in setupStageEnvironment()
let shadowCastersInUse = 0;

/** Applies cast/receive flags across stage, floor, crowd and DJ rig. */
export function applyShadowFlags() {
    floor.receiveShadow = true;

    // Everything structural lives in stageGroup: trusses, the two tower legs,
    // screens, and whatever a custom layout compiled into it.
    stageGroup.traverse(obj => {
        if (!obj.isMesh) return;
        const isScreen = screenMeshes.indexOf(obj) !== -1;
        obj.receiveShadow = true;
        obj.castShadow = !isScreen && !/^stage-(windows|water|glass|cable)$/.test(obj.name); // LED panels are flat emitters, not blockers
    });

    // The crowd (src/Crowd.js) is a lit Lambert InstancedMesh that casts and
    // receives shadows; its flags are set where it is created.

    // createDJAvatarMesh() returns a rig descriptor, not an Object3D — the actual
    // scene node hangs off .root.
    if (typeof appState.djAvatarRig !== 'undefined' && appState.djAvatarRig && appState.djAvatarRig.root) {
        appState.djAvatarRig.root.traverse(obj => {
            if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; }
        });
    }
}

/** Switches shadow resolution, or turns shadows off entirely, for an LOD level. */
export function setShadowQuality(lodLevel) {
    const size = SHADOW_MAP_SIZES[Math.max(0, Math.min(2, lodLevel))];
    const wantEnabled = size > 0;

    if (wantEnabled !== shadowsEnabled) {
        shadowsEnabled = wantEnabled;
        renderer.shadowMap.enabled = wantEnabled;
        // Materials were compiled against the old shadow setting and have to be
        // rebuilt once. This is the one unavoidable hitch, hence the dwell time
        // guarding the LOD transition that calls it.
        scene.traverse(obj => {
            if (!obj.isMesh || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach(m => { m.needsUpdate = true; });
        });
    }
    if (!wantEnabled || size === shadowMapSize) return;

    shadowMapSize = size;
    shadowCasters.forEach(({ light }) => {
        light.shadow.mapSize.set(size, size);
        // The render target was allocated at the old size; drop it so three
        // reallocates. Changing mapSize on its own has no effect. The depth
        // texture has to go first — this mirrors what WebGLShadowMap does
        // internally when a shadow's type changes; disposing only the target
        // leaks the depth attachment.
        if (light.shadow.map) {
            if (light.shadow.map.depthTexture) {
                light.shadow.map.depthTexture.dispose();
                light.shadow.map.depthTexture = null;
            }
            light.shadow.map.dispose();
            light.shadow.map = null;
        }
    });
}
let _shadowTopLum; // set in setupStageEnvironment()
let _shadowTopIdx; // set in setupStageEnvironment()

/**
 * Re-aims the caster pool at this frame's brightest moving-head beams. Runs off
 * activeBeams, which the moving-head update already fills with origin, direction
 * and colour — so no extra per-fixture bookkeeping is needed.
 */
export function updateShadowCasters() {
    if (!shadowsEnabled) { shadowCastersInUse = 0; return; }

    // Top-k selection by luminance. k is 4, so an insertion pass beats sorting
    // the whole beam list and allocates nothing.
    _shadowTopLum.fill(-1);
    _shadowTopIdx.fill(-1);

    for (let b = 0; b < activeBeams.length; b++) {
        const beam = activeBeams[b];
        if (beam.isLaser) continue; // laser beams are pencil-thin: no usable pool
        const c = beam.color;
        const lum = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
        if (lum <= 0.02) continue;

        for (let k = 0; k < SHADOW_CASTER_COUNT; k++) {
            if (lum > _shadowTopLum[k]) {
                for (let j = SHADOW_CASTER_COUNT - 1; j > k; j--) {
                    _shadowTopLum[j] = _shadowTopLum[j - 1];
                    _shadowTopIdx[j] = _shadowTopIdx[j - 1];
                }
                _shadowTopLum[k] = lum;
                _shadowTopIdx[k] = b;
                break;
            }
        }
    }

    shadowCastersInUse = 0;
    for (let k = 0; k < SHADOW_CASTER_COUNT; k++) {
        const entry = shadowCasters[k];
        const light = entry.light;
        const idx = _shadowTopIdx[k];

        if (idx < 0) {
            // Park it. Intensity 0 keeps the light in the scene graph, which keeps
            // the shader program stable; hiding it would trigger a recompile.
            light.intensity = 0;
            continue;
        }

        const beam = activeBeams[idx];
        light.position.copy(beam.pos);
        entry.target.position.copy(beam.pos).addScaledVector(beam.dir, SHADOW_BEAM_LEN);
        entry.target.updateMatrixWorld();

        // Separate hue from brightness: the beam colour already has the fixture's
        // opacity baked in, so feeding it straight to the light would dim twice.
        const peak = Math.max(beam.color.r, beam.color.g, beam.color.b, 1e-4);
        light.color.copy(beam.color).multiplyScalar(1 / peak);
        // three uses physical light units since r155: intensity is candela and
        // falls off over the ~14 m to the floor, so single-digit values do almost
        // nothing. Measured against floor luminance, the useful range here tops
        // out around 250 — beyond that the tone mapping simply clips.
        light.intensity = Math.min(_shadowTopLum[k] * 380, 250) * CFG.mhIntensity;
        shadowCastersInUse++;
    }
}

export function getShadowStats() {
    return {
        enabled: shadowsEnabled,
        mapSize: shadowMapSize,
        poolSize: SHADOW_CASTER_COUNT,
        inUse: shadowCastersInUse,
        lod: currentLODLevel
    };
}

/** Builds a stage from its plan (src/stages/) with the look of its preset (src/StageLayouts.js). */
function buildPlannedStage(preset, plan) {
    const L = preset.layout, li = L.lights;
    setRainState(L.rain === 'checkbox' ? !!document.getElementById('param-weather-rain')?.checked : false, 4000);
    ambientLight.intensity = li.ambient;
    stageLight.intensity = li.stage;
    fillLeft.intensity = li.fill;
    fillRight.intensity = li.fill;
    sunLight.intensity = li.sun;
    CFG.hazeDensity = preset.hazeDensity;
    if (L.theme) CFG.theme = L.theme;
    if (L.starfield) stageGroup.add(createProceduralStarfield(2500, 300));
    applyFloorLook(floor, grid, L.floor, plan.floor);

    const { group, screens } = buildPartMeshes(plan.parts, ledScreenMat);
    stageGroup.add(group);
    screenMeshes.push(...screens);
    (preset.neonSigns || []).forEach(n => {
        const p = n.position, side = Math.abs(p.x) > Math.abs(p.z);
        stageGroup.add(createNeonSign(n.text, n.color, p, side ? -Math.sign(p.x) * Math.PI / 2 : 0));
    });
}

export function buildStageEnvironment() {
    appState.shadowFlagsDirty = true; appState.occludersDirty = true;
    // Clear old stage
    while(stageGroup.children.length > 0){ 
        const child = stageGroup.children[0];
        disposePartMeshes(child);
        stageGroup.remove(child); 
    }
    screenMeshes.length = 0;
    stageBuildQueue.length = 0;

    const presetKey = CFG.stagePreset || 'openair';

    const isCustom = presetKey === 'custom';
    const preset = getStagePreset(presetKey);
    const plan = isCustom ? null : getStagePlan(preset.id);

    if (isCustom) {
        // ─── CUSTOM STAGE LAYOUT ───
        setRainState(false);
        applyFloorLook(floor, grid, 'dark');
        ambientLight.intensity = 0.6;
        stageLight.intensity = 2.0;
        fillLeft.intensity = 1.0;
        fillRight.intensity = 1.0;
        sunLight.intensity = 0.5;

        const layout = loadLayoutFromStorage();
        appState.compiledCustomLayout = compileCustomStageLayout(layout);

        const { group, screens } = buildPartMeshes(customParts(appState.compiledCustomLayout), ledScreenMat);
        stageGroup.add(group);
        screenMeshes.push(...screens);
    } else {
        buildPlannedStage(preset, plan);
    }

    // Mount procedural 3D DJ Avatar behind the DJ booth (R6)
    if (appState.djAvatarRig && appState.djAvatarRig.root && appState.djAvatarRig.root.parent) {
        appState.djAvatarRig.root.parent.remove(appState.djAvatarRig.root);
    }
    appState.djAvatarRig = createDJAvatarMesh();
    // behind the table, on the deck (custom stages: table at z = -10)
    if (plan) appState.djAvatarRig.root.position.set(plan.dj.x, plan.dj.y, plan.dj.standZ);
    else appState.djAvatarRig.root.position.set(0, 0, -11.42);
    appState.djAvatarRig.root.visible = appState.djAvatarEnabled;
    stageGroup.add(appState.djAvatarRig.root);

    // Camera zone and TV shots depend on the stage: rebuild them lazily.
    appState.camBounds = null;
    appState.tvShots = [];
}

/** Trusses for lasers in a free formation (sides, corners …), rebuilt with the lasers. */
let formationGroup = null;
export function setFormationTrusses(parts) {
    if (formationGroup) { disposePartMeshes(formationGroup); scene.remove(formationGroup); formationGroup = null; }
    if (!parts || !parts.length) return;
    formationGroup = buildPartMeshes(parts, ledScreenMat).group;
    formationGroup.name = 'formation-trusses';
    scene.add(formationGroup);
}

export function setupStageEnvironment() {
    floorGeo = new THREE.PlaneGeometry(200, 150);
    floor = new THREE.Mesh(floorGeo, new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.6, metalness: 0.1 }));
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);
    grid = new THREE.GridHelper(200, 100, 0x222230, 0x111118);
    grid.position.y = 0.02;
    scene.add(grid);
    stageGroup = new THREE.Group();
    scene.add(stageGroup);
    ledCanvas = document.createElement('canvas');
    ledCanvas.width = 512;
     ledCanvas.height = 256;
    ledCtx = ledCanvas.getContext('2d');
    ledTexture = new THREE.CanvasTexture(ledCanvas);
    ledPatternCanvas = document.createElement('canvas');
    ledPatternCanvas.width = 4;
    ledPatternCanvas.height = 4;
    patCtx = ledPatternCanvas.getContext('2d');
    patCtx.fillStyle = 'rgba(10, 10, 15, 0.95)'; // dark grid border
    patCtx.fillRect(0, 0, 4, 4);
    // Carve out a transparent circular center for the LED dot
    patCtx.globalCompositeOperation = 'destination-out';
    patCtx.beginPath();
    patCtx.arc(2, 2, 1.5, 0, Math.PI * 2);
    patCtx.fill();
    // Add vertical simulated subpixel structure (RGB stripes)
    patCtx.globalCompositeOperation = 'source-over';
    patCtx.fillStyle = 'rgba(255, 0, 0, 0.08)';
    patCtx.fillRect(0.3, 0, 1.1, 4);
    patCtx.fillStyle = 'rgba(0, 255, 0, 0.08)';
    patCtx.fillRect(1.4, 0, 1.1, 4);
    patCtx.fillStyle = 'rgba(0, 0, 255, 0.08)';
    patCtx.fillRect(2.5, 0, 1.1, 4);
    ledPattern = ledCtx.createPattern(ledPatternCanvas, 'repeat');
    ledScreenMat = new THREE.MeshBasicMaterial({
        map: ledTexture,
        side: THREE.DoubleSide,
        transparent: true
    });
    ambientLight = new THREE.AmbientLight(0x334466, 1.2);
    scene.add(ambientLight);
    stageLight = new THREE.PointLight(0x6688ff, 2.0, 200);
    stageLight.position.set(0, 20, 0);
    scene.add(stageLight);
    fillLeft = new THREE.PointLight(0x334466, 1.0, 150);
    fillLeft.position.set(-40, 15, -10);
    scene.add(fillLeft);
    fillRight = new THREE.PointLight(0x334466, 1.0, 150);
    fillRight.position.set(40, 15, -10);
    scene.add(fillRight);
    sunLight = new THREE.DirectionalLight(0xffffff, 0.5);
    sunLight.position.set(0, 50, 50);
    scene.add(sunLight);
    SHADOW_CONE_ANGLE = Math.atan(16.0 / SHADOW_BEAM_LEN);
    shadowMapSize = SHADOW_MAP_SIZES[0];
    for (let i = 0; i < SHADOW_CASTER_COUNT; i++) {
        const light = new THREE.SpotLight(0xffffff, 0, 120, SHADOW_CONE_ANGLE, 0.45, 1.2);
        light.castShadow = true;
        light.shadow.mapSize.set(shadowMapSize, shadowMapSize);
        light.shadow.bias = SHADOW_BIAS;
        light.shadow.camera.near = 1.5;
        light.shadow.camera.far = 90;
        light.position.set(0, 12, -12);

        // A SpotLight aims at its target's world position, so the target has to sit
        // in the scene graph for its matrix to be updated.
        const target = new THREE.Object3D();
        scene.add(target);
        light.target = target;

        scene.add(light);
        shadowCasters.push({ light, target });
    }
    _shadowTopLum = new Float32Array(SHADOW_CASTER_COUNT);
    _shadowTopIdx = new Int32Array(SHADOW_CASTER_COUNT);
    buildStageEnvironment();
}
