// Stage environment (main stage), shadow casters and additive beam exposure.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { loadLayoutFromStorage, compileCustomStageLayout } from '../StageBuilder.js';
import { STAGE_PRESETS, createProceduralStarfield, createProceduralGrassTexture, createNeonSign } from '../StagePresets.js';
import { createScreenGeometry } from '../StageLayouts.js';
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
let trussMat; // set in setupStageEnvironment()

let backWall = null;
export let stageGroup; // set in setupStageEnvironment()
let screenMeshes = [];
export let stageBuildQueue = [];

// Massive Truss Structure helper
function createTruss(w, h, d, x, y, z, rx=0, ry=0, rz=0) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, trussMat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    stageGroup.add(mesh); // Changed to stageGroup so we can clear it
    return mesh;
}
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

function addScreen(w, h, x, y, z, ry=0) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(w, h), ledScreenMat);
    s.position.set(x, y, z);
    s.rotation.y = ry;
    stageGroup.add(s);
    screenMeshes.push(s);
    return s;
}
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
        obj.castShadow = !isScreen; // LED panels are flat emitters, not blockers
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

/** Builds a data-driven stage (preset with a `layout`, see src/StageLayouts.js). */
function buildLayoutStage(preset) {
    const L = preset.layout;
    const li = L.lights || {};
    setRainState(L.rain === 'checkbox' ? !!document.getElementById('param-weather-rain')?.checked : false, 4000);
    ambientLight.intensity = li.ambient ?? 0.5;
    stageLight.intensity = li.stage ?? 2.2;
    fillLeft.intensity = li.fill ?? 1.0;
    fillRight.intensity = li.fill ?? 1.0;
    sunLight.intensity = li.sun ?? 0.5;
    CFG.hazeDensity = preset.hazeDensity;

    if (L.starfield) stageGroup.add(createProceduralStarfield(2500, 300));
    if (L.floor === 'grass') {
        const grassTex = createProceduralGrassTexture();
        if (grassTex && floor && floor.material) {
            floor.material.map = grassTex;
            floor.material.needsUpdate = true;
        }
    }

    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0e0e12, roughness: 0.75, metalness: 0.2 });
    if (L.deck) {
        const d = L.deck;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(d.w, d.h, d.d), darkMat);
        deck.position.set(0, d.h / 2, d.z);
        stageGroup.add(deck);
    }
    (L.trusses || []).forEach(tr => createTruss(...tr));

    (L.screens || []).forEach(sc => {
        const mesh = new THREE.Mesh(createScreenGeometry(sc), ledScreenMat);
        mesh.position.set(sc.x || 0, sc.y || 0, sc.z || 0);
        mesh.rotation.set(sc.rx || 0, sc.ry || 0, 0);
        stageGroup.add(mesh);
        screenMeshes.push(mesh);
    });

    // DJ table + mixer on the deck
    const top = L.deck ? L.deck.h : 0;
    const djZ = L.dj ? L.dj.z : -15;
    const djTable = new THREE.Mesh(new THREE.BoxGeometry(6, 1.2, 2.5), new THREE.MeshStandardMaterial({ color: 0x111111 }));
    djTable.position.set(0, top + 0.6, djZ);
    stageGroup.add(djTable);
    const eqMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.5 });
    [[-1.4, 1.2], [0, 1.2], [1.4, 1.2]].forEach(([x, w]) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, 1.4), eqMat);
        m.position.set(x, top + 1.29, djZ);
        stageGroup.add(m);
    });
}

export function buildStageEnvironment() {
    appState.shadowFlagsDirty = true; appState.occludersDirty = true;
    // Clear old stage
    while(stageGroup.children.length > 0){ 
        const child = stageGroup.children[0];
        stageGroup.remove(child); 
    }
    screenMeshes.length = 0;
    stageBuildQueue.length = 0;

    const presetKey = CFG.stagePreset || 'openair';

    // Reset floor texture
    if (floor && floor.material) {
        floor.material.map = null;
        floor.material.color.set(0x050505);
        floor.material.roughness = 0.6;
        floor.material.needsUpdate = true;
    }

    if (presetKey === 'berghain') {
        // ─── BERGHAIN BUNKER ───
        setRainState(false);
        ambientLight.intensity = 0.35;
        stageLight.intensity = 1.8;
        fillLeft.intensity = 0.8;
        fillRight.intensity = 0.8;
        sunLight.intensity = 0.2;
        CFG.hazeDensity = 0.90;
        CFG.theme = 'bloodmoon';

        // Concrete bunker ceiling (5.0m concrete slab)
        const concMat = new THREE.MeshStandardMaterial({ color: 0x141417, roughness: 0.95, metalness: 0.1 });
        const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(30, 40), concMat);
        ceiling.position.set(0, 5.0, -10);
        ceiling.rotation.x = Math.PI / 2;
        stageGroup.add(ceiling);

        // Concrete bunker walls
        const backW = new THREE.Mesh(new THREE.PlaneGeometry(30, 5.0), concMat);
        backW.position.set(0, 2.5, -30);
        stageGroup.add(backW);

        const leftW = new THREE.Mesh(new THREE.PlaneGeometry(40, 5.0), concMat);
        leftW.position.set(-15, 2.5, -10);
        leftW.rotation.y = Math.PI / 2;
        stageGroup.add(leftW);

        const rightW = new THREE.Mesh(new THREE.PlaneGeometry(40, 5.0), concMat);
        rightW.position.set(15, 2.5, -10);
        rightW.rotation.y = -Math.PI / 2;
        stageGroup.add(rightW);

        // 8 Dark Steel I-Beams along ceiling at y = 4.8m
        const beamMat = new THREE.MeshStandardMaterial({ color: 0x222226, metalness: 0.7, roughness: 0.4 });
        for (let i = 0; i < 8; i++) {
            const zPos = -28 + i * 5.0;
            const beam = new THREE.Mesh(new THREE.BoxGeometry(30, 0.4, 0.4), beamMat);
            beam.position.set(0, 4.8, zPos);
            stageGroup.add(beam);
        }

        // DJ Table
        const djTable = new THREE.Mesh(new THREE.BoxGeometry(5, 1.1, 2.0), new THREE.MeshStandardMaterial({ color: 0x111111 }));
        djTable.position.set(0, 0.55, -15);
        stageGroup.add(djTable);

    } else if (presetKey === 'arena') {
        // ─── ARENA 360 (IN-THE-ROUND) ───
        setRainState(false);
        ambientLight.intensity = 0.45;
        stageLight.intensity = 2.2;
        fillLeft.intensity = 1.0;
        fillRight.intensity = 1.0;
        sunLight.intensity = 0.4;
        CFG.hazeDensity = 0.60;

        // Circular center stage platform
        const stageMat = new THREE.MeshStandardMaterial({ color: 0x181820, roughness: 0.7, metalness: 0.2 });
        const stagePlat = new THREE.Mesh(new THREE.CylinderGeometry(7.0, 7.0, 1.2, 32), stageMat);
        stagePlat.position.set(0, 0.6, 0);
        stageGroup.add(stagePlat);

        // 360° Suspended Circular Truss Rig at y = 20.0m (radius 18m)
        const circTrussGeo = new THREE.TorusGeometry(18.0, 0.4, 8, 48);
        const circTruss = new THREE.Mesh(circTrussGeo, trussMat);
        circTruss.position.set(0, 20.0, 0);
        circTruss.rotation.x = Math.PI / 2;
        stageGroup.add(circTruss);

        // 360° Cylindrical Wrapping LED Screen at y = 14.0m (radius 12m, h 6m)
        const cylScreenGeo = new THREE.CylinderGeometry(12.0, 12.0, 6.0, 64, 1, true);
        const cylScreen = new THREE.Mesh(cylScreenGeo, ledScreenMat);
        cylScreen.position.set(0, 14.0, 0);
        stageGroup.add(cylScreen);
        screenMeshes.push(cylScreen);

        // DJ Table in center
        const djTable = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1.1, 2.0), new THREE.MeshStandardMaterial({ color: 0x111111 }));
        djTable.position.set(0, 1.75, 0);
        stageGroup.add(djTable);

    } else if (presetKey === 'basement') {
        // ─── BASEMENT CLUB (8x8x3m) ───
        setRainState(false);
        ambientLight.intensity = 0.35;
        stageLight.intensity = 1.2;
        fillLeft.intensity = 0.5;
        fillRight.intensity = 0.5;
        sunLight.intensity = 0.1;
        CFG.hazeDensity = 1.0;

        const wallMat = new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.95 });
        // Ceiling at y = 3m
        const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), wallMat);
        ceiling.position.set(0, 3.0, 0);
        ceiling.rotation.x = Math.PI / 2;
        stageGroup.add(ceiling);

        // 4 Walls (8m x 3m)
        const backW = new THREE.Mesh(new THREE.PlaneGeometry(8, 3.0), wallMat);
        backW.position.set(0, 1.5, -4.0);
        stageGroup.add(backW);

        const frontW = new THREE.Mesh(new THREE.PlaneGeometry(8, 3.0), wallMat);
        frontW.position.set(0, 1.5, 4.0);
        frontW.rotation.y = Math.PI;
        stageGroup.add(frontW);

        const leftW = new THREE.Mesh(new THREE.PlaneGeometry(8, 3.0), wallMat);
        leftW.position.set(-4.0, 1.5, 0);
        leftW.rotation.y = Math.PI / 2;
        stageGroup.add(leftW);

        const rightW = new THREE.Mesh(new THREE.PlaneGeometry(8, 3.0), wallMat);
        rightW.position.set(4.0, 1.5, 0);
        rightW.rotation.y = -Math.PI / 2;
        stageGroup.add(rightW);

        // 3 Glowing Neon Signs
        const signNoPhotos = createNeonSign('NO PHOTOS', 0xff0044, { x: -3.9, y: 2.0, z: 0 }, Math.PI / 2);
        stageGroup.add(signNoPhotos);

        const signClub = createNeonSign('CLUB', 0x00ffcc, { x: 3.9, y: 2.2, z: 1 }, -Math.PI / 2);
        stageGroup.add(signClub);

        const signRave = createNeonSign('RAVE', 0xffff00, { x: 0, y: 2.4, z: -3.9 }, 0);
        stageGroup.add(signRave);

        // Compact DJ Table
        const djTable = new THREE.Mesh(new THREE.BoxGeometry(3, 1.0, 1.4), new THREE.MeshStandardMaterial({ color: 0x111111 }));
        djTable.position.set(0, 0.5, -3.0);
        stageGroup.add(djTable);

    } else if (STAGE_PRESETS[presetKey] && STAGE_PRESETS[presetKey].layout) {
        // ─── LED STAGES (data in src/StageLayouts.js) ───
        buildLayoutStage(STAGE_PRESETS[presetKey]);

    } else if (presetKey === 'custom') {
        // ─── CUSTOM STAGE LAYOUT ───
        setRainState(false);
        ambientLight.intensity = 0.6;
        stageLight.intensity = 2.0;
        fillLeft.intensity = 1.0;
        fillRight.intensity = 1.0;
        sunLight.intensity = 0.5;

        const layout = loadLayoutFromStorage();
        appState.compiledCustomLayout = compileCustomStageLayout(layout);

        // Trusses
        appState.compiledCustomLayout.trusses.forEach(tr => {
            const sx = (tr.scale?.x || 1) * 4;
            const sy = (tr.scale?.y || 1) * 0.4;
            const sz = (tr.scale?.z || 1) * 0.4;
            createTruss(sx, sy, sz, tr.position.x, tr.position.y, tr.position.z, tr.rotation?.x || 0, tr.rotation?.y || 0, tr.rotation?.z || 0);
        });

        // Screens
        appState.compiledCustomLayout.screens.forEach(scr => {
            const sw = (scr.scale?.x || 1) * 6;
            const sh = (scr.scale?.y || 1) * 3.5;
            addScreen(sw, sh, scr.position.x, scr.position.y, scr.position.z, scr.rotation?.y || 0);
        });

        const djTable = new THREE.Mesh(new THREE.BoxGeometry(6, 1.2, 2.5), new THREE.MeshStandardMaterial({ color: 0x111111 }));
        djTable.position.set(0, 0.6, -10);
        stageGroup.add(djTable);

    } else {
        // ─── OPEN-AIR FESTIVAL (DEFAULT) ───
        const isRainChecked = document.getElementById('param-weather-rain')?.checked;
        setRainState(!!isRainChecked, 4000);
        ambientLight.intensity = 0.5;
        stageLight.intensity = 2.5;
        fillLeft.intensity = 1.2;
        fillRight.intensity = 1.2;
        sunLight.intensity = 0.6;
        CFG.hazeDensity = 0.55;

        // Procedural Starfield (2500 points)
        const starfield = createProceduralStarfield(2500, 300);
        stageGroup.add(starfield);

        // Procedural Grass texture
        const grassTex = createProceduralGrassTexture();
        if (grassTex && floor && floor.material) {
            floor.material.map = grassTex;
            floor.material.needsUpdate = true;
        }

        // Horizontal Main Trusses (40m width)
        createTruss(40, 0.4, 0.4, 0, 14, -10);
        createTruss(40, 0.4, 0.4, 0, 14, -20);
        createTruss(40, 0.4, 0.4, 0, 10, -15);

        // Vertical Supports
        for (let x of [-19, 19]) {
            createTruss(0.4, 14, 0.4, x, 7, -10);
            createTruss(0.4, 14, 0.4, x, 7, -20);
        }

        // Dual 22m Truss Towers at x = -20m and x = +20m, z = -5m
        createTruss(2.0, 22.0, 2.0, -20.0, 11.0, -5.0);
        createTruss(2.0, 22.0, 2.0, 20.0, 11.0, -5.0);

        // 3 Screens: Main 30x15m wall + 2 Tower screens 8x20m
        addScreen(30, 15, 0, 7.5, -25);
        addScreen(8, 20, -20, 10, -5, Math.PI / 12);
        addScreen(8, 20, 20, 10, -5, -Math.PI / 12);

        // DJ Booth Screens
        addScreen(8, 4, 0, 2, -15);

        // DJ Table + CDJs
        const djTable = new THREE.Mesh(new THREE.BoxGeometry(6, 1.2, 2.5), new THREE.MeshStandardMaterial({ color: 0x111111 }));
        djTable.position.set(0, 0.6, -15);
        stageGroup.add(djTable);

        const eqMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.5 });
        const mixer = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.2, 1.5), eqMat);
        mixer.position.set(0, 1.3, -15);
        stageGroup.add(mixer);
        const cdj1 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.15, 1.4), eqMat);
        cdj1.position.set(-1.4, 1.275, -15);
        stageGroup.add(cdj1);
        const cdj2 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.15, 1.4), eqMat);
        cdj2.position.set(1.4, 1.275, -15);
        stageGroup.add(cdj2);
    }

    // Mount procedural 3D DJ Avatar behind the DJ booth (R6)
    if (appState.djAvatarRig && appState.djAvatarRig.root && appState.djAvatarRig.root.parent) {
        appState.djAvatarRig.root.parent.remove(appState.djAvatarRig.root);
    }
    appState.djAvatarRig = createDJAvatarMesh();
    if (presetKey === 'arena') {
        appState.djAvatarRig.root.position.set(0, 0.6, -1.2);
    } else if (presetKey === 'basement') {
        appState.djAvatarRig.root.position.set(0, 0.0, -3.8);
    } else if (presetKey === 'berghain') {
        appState.djAvatarRig.root.position.set(0, 0.0, -16.2);
    } else if (STAGE_PRESETS[presetKey] && STAGE_PRESETS[presetKey].layout) {
        const L = STAGE_PRESETS[presetKey].layout;
        appState.djAvatarRig.root.position.set(0, L.deck ? L.deck.h : 0, (L.dj ? L.dj.z : -15) - 1.2);
    } else if (presetKey === 'small') {
        appState.djAvatarRig.root.position.set(0, 0.0, -11.2);
    } else {
        appState.djAvatarRig.root.position.set(0, 0.0, -16.2);
    }
    appState.djAvatarRig.root.visible = appState.djAvatarEnabled;
    stageGroup.add(appState.djAvatarRig.root);

    // Camera zone and TV shots depend on the stage: rebuild them lazily.
    appState.camBounds = null;
    appState.tvShots = [];
}

export function setupStageEnvironment() {
    floorGeo = new THREE.PlaneGeometry(200, 150);
    floor = new THREE.Mesh(floorGeo, new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.6, metalness: 0.1 }));
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);
    grid = new THREE.GridHelper(200, 100, 0x222230, 0x111118);
    grid.position.y = 0.02;
    scene.add(grid);
    trussMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.3, roughness: 0.8 });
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
