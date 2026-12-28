// Laser formation, moving heads and laser instancing.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getStagePlan } from '../stages/index.js';
import { mountHeads, mountLasers } from '../stages/StageRig.js';
import { STAGE_PRESETS } from '../StagePresets.js';
import { customPlan } from '../StageLayouts.js';
import { loadPatterns } from '../PatternEditor.js';
import { SHADER_PATTERN_IDS } from '../LaserPatterns.js';
import { laserVertexShader, laserFragmentShader } from '../shaders/laserShaders.js';
import { collectOccluderBoxes, fillOccluderUniforms, makeOccluderUniforms } from '../BeamOcclusion.js';
import { beamThickness, coreLevel, haloLevel } from '../BeamHaze.js';
import { appState } from './state.js';
import {
    _col1, _white, dummy, globalGoboTexture, sectionLaserHues
} from '../main.js';
import { scene } from './scene.js';
import { BEAM_HDR_SCALE, mhCoreOpacity, mhWashOpacity, setFormationTrusses, stageGroup } from './stageEnvironment.js';
import { initLaserSpots } from './atmosphere.js';

// ─────────────────────────────────────────────
//  LASER FORMATION + HAZE
// ─────────────────────────────────────────────
export const laserObjects = [];
export const movingHeadObjects = [];
export const crowdObjects = [];

export let activeBeams = [];
// activeBeams is rebuilt from scratch every frame and read by the rain-reflection
// and crowd-lighting passes. Allocating a Vector3 + Euler + Color per beam per
// frame (~40 beams x 60 fps x 4 objects) is pure GC pressure, so the entries are
// pooled and reused; only the pool's length grows.
const _beamPool = [];
let _beamPoolUsed = 0;
const _beamEuler = new THREE.Euler(0, 0, 0, 'YXZ');
export const _stageWorldPos = new THREE.Vector3(); // scratch for the per-frame LOD sweep

export function resetBeamPool() {
    activeBeams.length = 0;
    _beamPoolUsed = 0;
}

/** Grabs a pooled beam record, fills it in and pushes it onto activeBeams. */
export function pushBeam(px, py, pz, rotX, rotY, color, isLaser) {
    let b = _beamPool[_beamPoolUsed];
    if (!b) {
        b = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), color: new THREE.Color(), isLaser: false };
        _beamPool[_beamPoolUsed] = b;
    }
    _beamPoolUsed++;
    b.pos.set(px, py, pz);
    b.dir.set(0, 0, 1).applyEuler(_beamEuler.set(rotX, rotY, 0, 'YXZ'));
    b.color.copy(color);
    b.isLaser = isLaser;
    activeBeams.push(b);
    return b;
}

const sharedGeos = new Map();
const sharedMats = new Map();

function getSharedGeo(id, creator) {
    if (!sharedGeos.has(id)) sharedGeos.set(id, creator());
    return sharedGeos.get(id);
}

function getSharedMat(id, creator) {
    if (!sharedMats.has(id)) sharedMats.set(id, creator());
    return sharedMats.get(id);
}

function setupMovingHeadIM(count) {
    if (appState.mhBaseIM) {
        if (appState.mhBaseIM.count >= count) {
            appState.mhBaseIM.count = count;
            appState.mhYokeIM.count = count;
            appState.mhHeadIM.count = count;
            appState.mhCoreIM.count = count;
            appState.mhWashIM.count = count;
            return;
        }
        scene.remove(appState.mhBaseIM, appState.mhYokeIM, appState.mhHeadIM, appState.mhCoreIM, appState.mhWashIM);
        [appState.mhBaseIM, appState.mhYokeIM, appState.mhHeadIM, appState.mhCoreIM, appState.mhWashIM].forEach(im => {
            if (im.instanceMatrix && typeof im.instanceMatrix.dispose === 'function') im.instanceMatrix.dispose();
            if (im.instanceColor && typeof im.instanceColor.dispose === 'function') im.instanceColor.dispose();
        });
    }

    const baseGeo = getSharedGeo('mhBase', () => {
        const g = new THREE.BoxGeometry(1.2, 0.8, 1.2);
        g.translate(0, 0.4, 0);
        return g;
    });
    appState.mhBaseIM = new THREE.InstancedMesh(baseGeo,
        getSharedMat('mhBase', () => new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 })), count);

    const yokeGeo = getSharedGeo('mhYoke', () => {
        const g = new THREE.BoxGeometry(1.6, 0.25, 0.25);
        g.translate(0, 0.55, 0);
        return g;
    });
    appState.mhYokeIM = new THREE.InstancedMesh(yokeGeo,
        getSharedMat('mhYoke', () => new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8 })), count);

    // Head: cylinder lying sideways (along X) so rotation around X = tilt
    const headGeo = getSharedGeo('mhHead', () => {
        const g = new THREE.CylinderGeometry(0.45, 0.45, 1.0, 12);
        g.rotateZ(Math.PI / 2); // now axis lies along X
        return g;
    });
    appState.mhHeadIM = new THREE.InstancedMesh(headGeo,
        getSharedMat('mhHead', () => new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.7 })), count);

    // Beam cone: tip at origin, opens downward along -Y, then rotated so -Y becomes the beam axis.
    // The cone starts long-axis along +Y; after rotateX(-PI/2) it points in +Z (toward audience).
    // A tiltAngle > 0 around X will then sweep the beam downward (-Y) → toward the floor below the fixtures.
    const beamLen = 45;
    const coneGeo = getSharedGeo('mhCore', () => {
        const g = new THREE.CylinderGeometry(5.5, 0.08, beamLen, 14, 1, true);
        g.translate(0, -beamLen / 2, 0); // tip at y=0, base at y=-beamLen
        g.rotateX(-Math.PI / 2);          // now: tip at origin, base at z=+beamLen (toward audience)
        return g;
    });
    appState.mhCoreIM = new THREE.InstancedMesh(coneGeo, getSharedMat('mhCore', () => new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true, opacity: mhCoreOpacity(CFG.hazeDensity),
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        alphaMap: globalGoboTexture
    })), count);

    const washGeo = getSharedGeo('mhWash', () => {
        const g = new THREE.CylinderGeometry(16.0, 0.08, beamLen, 12, 1, true);
        g.translate(0, -beamLen / 2, 0);
        g.rotateX(-Math.PI / 2);
        return g;
    });
    appState.mhWashIM = new THREE.InstancedMesh(washGeo, getSharedMat('mhWash', () => new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true, opacity: mhWashOpacity(CFG.hazeDensity),
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    })), count);

    [appState.mhBaseIM, appState.mhYokeIM, appState.mhHeadIM, appState.mhCoreIM, appState.mhWashIM].forEach(im => {
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.frustumCulled = false; // Large instanced mesh – never cull early
        scene.add(im);
    });

    // Initialise all instance colours to white so non-dynamic themes look correct immediately
    for (let i = 0; i < count; i++) {
        appState.mhCoreIM.setColorAt(i, _white);
        appState.mhWashIM.setColorAt(i, _white);
    }
    appState.mhCoreIM.instanceColor.needsUpdate = true;
    appState.mhWashIM.instanceColor.needsUpdate = true;
}

/** Building plan of the current stage; own stages from the editor get a plan of their own parts. */
function currentPlan() {
    const key = CFG.stagePreset || 'openair';
    if (key === 'custom') return customPlan(appState.compiledCustomLayout);
    return getStagePlan(STAGE_PRESETS[key] ? key : 'openair');
}

/**
 * Small rooms have a set number of lights. The number from the slider comes
 * back on the next big stage (before, a visit to the basement left 2 lasers).
 */
const sliderCounts = { lasers: null, heads: null };
function resolveCount(kind, asked, current, fixed) {
    if (fixed) {
        if (sliderCounts[kind] === null || asked !== current) sliderCounts[kind] = asked;
        return fixed;
    }
    const n = asked === current && sliderCounts[kind] !== null ? sliderCounts[kind] : asked;
    sliderCounts[kind] = null;
    return n;
}

export function initMovingHeads(count = CFG.movingHeadCount) {
    // Dispose old proxies from scene
    movingHeadObjects.forEach(mh => scene.remove(mh.proxy));
    movingHeadObjects.length = 0;
    if (!appState.movingHeadsEnabled) return;

    let mhSlots = [];
    const custom = CFG.stagePreset === 'custom' ? appState.compiledCustomLayout : null;
    if (custom && custom.movingHeads.length > 0) {
        count = resolveCount('heads', count, CFG.movingHeadCount, custom.movingHeads.length);
        appState.mhScale = 1;
        mhSlots = custom.movingHeads.map(mh => ({ x: mh.position.x, y: mh.position.y, z: mh.position.z }));
    } else {
        const plan = currentPlan();
        count = resolveCount('heads', count, CFG.movingHeadCount, plan.fixed && plan.fixed.heads.length);
        const rig = mountHeads(plan, count);
        appState.mhScale = rig.scale;
        mhSlots = rig.slots;
    }

    CFG.movingHeadCount = count;
    setupMovingHeadIM(count);

    for (let i = 0; i < count; i++) {
        const slot = mhSlots[i] || { x: 0, y: 10, z: -10 };
        const proxy = new THREE.Group();
        proxy.position.set(slot.x, slot.y, slot.z);
        scene.add(proxy);

        const hitbox = new THREE.Mesh(
            getSharedGeo('mhHitbox', () => new THREE.BoxGeometry(1.2, 1.5, 1.2)),
            getSharedMat('hitbox', () => new THREE.MeshBasicMaterial({ visible: false }))
        );
        hitbox.userData.isProjectorHitbox = true;
        hitbox.userData.isMovingHead = true;
        proxy.add(hitbox);

        movingHeadObjects.push({
            pos: proxy.position,
            proxy,
            intensity: 1.0,
            color: _white.clone(),
            headState: { panVel: 0, tiltVel: 0, adsrState: 0, pan: 0, tilt: Math.PI * 0.28 }
        });
    }
}
// Shader pattern ids and the full name list live in LaserPatterns.js, so
// tools outside the app (show files, scripts) can check pattern names too.
export let PATTERN_IDS; // set in setupLasers()
export let laserUniforms; // set in setupLasers()
// Stage boxes that stop the beams; refreshed when the stage changes.
export function refreshBeamOccluders() {
    // LED screens block beams too; only shadows treat them as emitters
    const boxes = collectOccluderBoxes(stageGroup);
    laserUniforms.uOccCount.value = fillOccluderUniforms(boxes, laserUniforms.uOccMin.value, laserUniforms.uOccMax.value);
    appState.occludersDirty = false;
}

export let laserCoreMaterial = null;
export let laserTubeMaterial = null;

export function setupShaderAttributes(im, count) {
    const geo = im.geometry;
    
    const aBaseYaw = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    const aSectionLaserHue = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    const aStaticColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const aInstanceID = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    
    const cols  = CFG.themes[CFG.theme] || [0x00ffff, 0xff00ff, 0x00ff88];
    
    for (let i = 0; i < count; i++) {
        const s = (laserObjects && laserObjects[i]) ? laserObjects[i] : { baseYaw: 0 };
        aBaseYaw.setX(i, s.baseYaw || 0);
        aSectionLaserHue.setX(i, (i * 360 / Math.max(count, 1)) % 360);
        if (s.color) {
            aStaticColor.setXYZ(i, s.color.r, s.color.g, s.color.b);
        } else {
            _col1.set(cols[i % cols.length]);
            aStaticColor.setXYZ(i, _col1.r, _col1.g, _col1.b);
        }
        aInstanceID.setX(i, i);
    }
    
    geo.setAttribute('aBaseYaw', aBaseYaw);
    geo.setAttribute('aSectionLaserHue', aSectionLaserHue);
    geo.setAttribute('aStaticColor', aStaticColor);
    geo.setAttribute('aInstanceID', aInstanceID);
    geo.setAttribute('aManual', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
    geo.setAttribute('aManualColor', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
    geo.setAttribute('aMapped', new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute('aCueColor', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)); // "laser" cue colours
}

// SVG/PNG projection: per-laser aim written into the aMapped instance attribute.
export const MAPPING_SCREEN = { z: 15, y: 9, size: 7 }; // virtual projection screen over the crowd (m)
let mappedAttrActive = false;
export function syncMappedPoints(active) {
    if (!active && !mappedAttrActive) return; // already cleared
    mappedAttrActive = active;
    [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM].forEach(im => {
        if (!im || !im.geometry) return;
        const attr = im.geometry.getAttribute('aMapped');
        if (!attr) return;
        attr.array.fill(0);
        if (active) {
            const n = Math.min(attr.count, laserObjects.length);
            for (let i = 0; i < n; i++) {
                const l = laserObjects[i];
                attr.setXYZ(i, 1, l.mappedPan || 0, l.mappedTilt || 0);
            }
        }
        attr.needsUpdate = true;
    });
}
let customAttrActive = false;
export const _dmxCol = new THREE.Color();
export function syncCustomPatternAttr(count) {
    if (mappedAttrActive) { customAttrActive = false; return; } // projection owns aMapped
    if (!count && !customAttrActive) return;
    customAttrActive = count > 0;
    [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM].forEach(im => {
        if (!im || !im.geometry) return;
        const attr = im.geometry.getAttribute('aMapped');
        if (!attr) return;
        attr.array.fill(0);
        const n = Math.min(attr.count, count);
        for (let i = 0; i < n; i++) {
            attr.setXYZ(i, 2 + appState.customPoseBuf[i * 3], appState.customPoseBuf[i * 3 + 1], appState.customPoseBuf[i * 3 + 2]);
        }
        attr.needsUpdate = true;
    });
}

export function setKeyframeAngleUniforms(pan, tilt) {
    laserUniforms.uKfPan.value = pan;
    laserUniforms.uKfTilt.value = tilt;
    [laserCoreMaterial, laserTubeMaterial, appState.laserSpotsMaterial].forEach(mat => {
        if (mat && mat.uniforms && mat.uniforms.uKfPan) {
            mat.uniforms.uKfPan.value = pan;
            mat.uniforms.uKfTilt.value = tilt;
        }
    });
}

// Push the Studio inspector's per-laser overrides (manual pan/tilt/intensity/colour)
// into the beam shaders. The inspector used to edit these fields without anything
// ever reading them, so Studio mode had no visible effect on the lasers.
export function syncManualOverrides() {
    [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM].forEach(im => {
        if (!im || !im.geometry) return;
        const man = im.geometry.getAttribute('aManual');
        const col = im.geometry.getAttribute('aManualColor');
        if (!man || !col) return;
        const n = Math.min(man.count, laserObjects.length);
        man.array.fill(0);
        for (let i = 0; i < n; i++) {
            const l = laserObjects[i];
            if (!l.isManualOverride) continue;
            man.setXYZW(i, 1,
                THREE.MathUtils.degToRad(l.manualPan || 0),
                THREE.MathUtils.degToRad(l.manualTilt || 0),
                l.manualIntensity ?? 1.0);
            col.setXYZW(i, l.manualColor.r, l.manualColor.g, l.manualColor.b,
                l.manualPattern === 'strobe' ? 1 : 0);
        }
        man.needsUpdate = true;
        col.needsUpdate = true;
    });
}

// The beam shaders read each laser's base yaw from an instance attribute, but
// setupShaderAttributes() runs before initLasers() has filled laserObjects, so it
// fell back to the generic formation slots: preset/custom layouts (e.g. the
// Arena ring, which must aim inwards) rendered with the wrong yaw.
function updateShaderBaseYaws() {
    [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM].forEach(im => {
        if (!im || !im.geometry) return;
        const attr = im.geometry.getAttribute('aBaseYaw');
        if (!attr) return;
        const n = Math.min(attr.count, laserObjects.length);
        for (let i = 0; i < n; i++) attr.setX(i, laserObjects[i].baseYaw || 0);
        attr.needsUpdate = true;
    });
}

export function updateShaderStaticColors() {
    const cols = CFG.themes[CFG.theme];
    const count = laserObjects.length;
    const array = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        _col1.set(cols[i % cols.length]);
        array[i * 3] = _col1.r;
        array[i * 3 + 1] = _col1.g;
        array[i * 3 + 2] = _col1.b;
    }
    
    [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM].forEach(im => {
        if (im && im.geometry) {
            const attr = im.geometry.getAttribute('aStaticColor');
            if (attr) {
                attr.copyArray(array);
                attr.needsUpdate = true;
            }
        }
    });
}

export function updateShaderSectionHues() {
    if (!appState.laserCoreIM) return;
    const count = laserObjects.length;
    const array = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        array[i] = (sectionLaserHues[i] ?? (i * 360 / count)) % 360;
    }
    
    [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM].forEach(im => {
        if (im && im.geometry) {
            const attr = im.geometry.getAttribute('aSectionLaserHue');
            if (attr) {
                attr.copyArray(array);
                attr.needsUpdate = true;
            }
        }
    });
}

/** The beam geometry of one laser: `beams` copies, each with its place in the fan in normal.z (see laserShaders.js). */
function fanGeometry(beam, beams) {
    const copies = Array.from({ length: beams }, (_, i) => {
        const g = beam.clone();
        const n = g.attributes.normal;
        for (let v = 0; v < n.count; v++) n.setZ(v, beams > 1 ? i / (beams - 1) - 0.5 : 0);
        return g;
    });
    return copies.length === 1 ? copies[0] : mergeGeometries(copies);
}

let builtBeams = 1;
/** Setup Instanced Meshes for Lasers */
function setupLaserIM(count) {
    const beams = Math.max(1, Math.min(5, Math.round(CFG.beamsPerLaser) || 1));
    if (appState.laserBodyIM) {
        if (appState.laserBodyIM.count >= count && beams === builtBeams) {
            appState.laserBodyIM.count = count;
            appState.laserCoreIM.count = count;
            appState.laserTubeIM.count = count;
            setupShaderAttributes(appState.laserCoreIM, count);
            setupShaderAttributes(appState.laserTubeIM, count);
            return;
        }
        scene.remove(appState.laserBodyIM, appState.laserCoreIM, appState.laserTubeIM);
        [appState.laserBodyIM, appState.laserCoreIM, appState.laserTubeIM].forEach(im => {
            if (im.instanceMatrix && typeof im.instanceMatrix.dispose === 'function') im.instanceMatrix.dispose();
            if (im.instanceColor && typeof im.instanceColor.dispose === 'function') im.instanceColor.dispose();
        });
        // The beam geometries below are per-instance clones (they carry their own
        // shader attributes), so they are NOT owned by the shared-geometry cache and
        // must be released here — otherwise every laser-count increase leaks a pair
        // of cylinder geometries on the GPU.
        [appState.laserCoreIM, appState.laserTubeIM].forEach(im => {
            if (im.geometry && typeof im.geometry.dispose === 'function') im.geometry.dispose();
        });
    }

    // Housing box
    const bodyGeo = getSharedGeo('laserBody', () => new THREE.BoxGeometry(0.55, 0.55, 0.75));
    appState.laserBodyIM = new THREE.InstancedMesh(bodyGeo,
        getSharedMat('laserBody', () => new THREE.MeshStandardMaterial({ color: 0x1a1a2e, metalness: 0.95, roughness: 0.15 })), count);

    // Beams (own copies: they carry per-instance attributes)
    builtBeams = beams;
    const beamLen = 65;
    const coreGeo = fanGeometry(getSharedGeo('laserCore', () => {
        const g = new THREE.CylinderGeometry(0.12, 0.12, beamLen, 8, 1, true);
        g.translate(0, beamLen / 2, 0);
        g.rotateX(Math.PI / 2);
        return g;
    }), beams);

    const tubeGeo = fanGeometry(getSharedGeo('laserTube', () => {
        const g = new THREE.CylinderGeometry(0.22, 0.0, beamLen, 8, 1, true);
        g.translate(0, beamLen / 2, 0);
        g.rotateX(Math.PI / 2);
        return g;
    }), beams);

    if (!laserCoreMaterial) {
        laserCoreMaterial = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.merge([
                THREE.UniformsLib['common'],
                THREE.UniformsLib['fog'],
                laserUniforms,
                { uOpacityMultiplier: { value: 1 }, uHalo: { value: 0 } }
            ]),
            vertexShader: laserVertexShader,
            fragmentShader: laserFragmentShader,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide
        });
    }

    if (!laserTubeMaterial) {
        laserTubeMaterial = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.merge([
                THREE.UniformsLib['common'],
                THREE.UniformsLib['fog'],
                laserUniforms,
                { uOpacityMultiplier: { value: 1 }, uHalo: { value: 1 } }
            ]),
            vertexShader: laserVertexShader,
            fragmentShader: laserFragmentShader,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide
        });
    }
    applyBeamHaze(true);

    appState.laserCoreIM = new THREE.InstancedMesh(coreGeo, laserCoreMaterial, count);
    appState.laserTubeIM = new THREE.InstancedMesh(tubeGeo, laserTubeMaterial, count);

    [appState.laserBodyIM, appState.laserCoreIM, appState.laserTubeIM].forEach(im => {
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.frustumCulled = false;
        scene.add(im);
    });

    setupShaderAttributes(appState.laserCoreIM, count);
    setupShaderAttributes(appState.laserTubeIM, count);
}

/** Haze in the air right now: the slider "Nebel" plus what the weather brings (src/WeatherMood.js). */
export const hazeNow = () => Math.min(1, CFG.hazeDensity + (CFG.hazeDensity > 0 ? appState.weatherHaze : 0));

/** Brings "Nebel" and "Strahldicke" to the beams. Checked every frame, so every way to change them works. */
export function applyBeamHaze(force = false) {
    const haze = hazeNow();
    if (!force && laserUniforms.uHaze.value === haze && laserUniforms.uThickness.value === beamThickness(CFG.thickness)) return;
    laserUniforms.uHaze.value = haze;
    laserUniforms.uThickness.value = beamThickness(CFG.thickness);
    if (laserCoreMaterial) laserCoreMaterial.uniforms.uOpacityMultiplier.value = coreLevel(haze) * BEAM_HDR_SCALE;
    if (laserTubeMaterial) laserTubeMaterial.uniforms.uOpacityMultiplier.value = haloLevel(haze) * BEAM_HDR_SCALE;
}

// ─── Formation Presets ────────────────────────────────────────────────────────

export function initLasers(count = CFG.laserCount) {
    laserObjects.forEach(l => scene.remove(l.proxy));
    laserObjects.length = 0;

    let slots = [], trusses = [];
    const custom = CFG.stagePreset === 'custom' ? appState.compiledCustomLayout : null;
    let bodyScale = 1;
    if (custom && custom.lasers.length > 0) {
        count = resolveCount('lasers', count, CFG.laserCount, custom.lasers.length);
        slots = custom.lasers.map(l => ({
            x: l.position.x,
            y: l.position.y,
            z: l.position.z,
            baseYaw: l.rotation?.y || 0,
            zone: 'center',
            wallNorm: { x: 0, y: 0, z: 1 },
            color: l.properties?.color
        }));
    } else {
        const plan = currentPlan();
        count = resolveCount('lasers', count, CFG.laserCount, plan.fixed && plan.fixed.lasers.length);
        ({ slots, scale: bodyScale, trusses } = mountLasers(plan, count, CFG.formation));
    }
    appState.laserBodyScale = bodyScale;
    setFormationTrusses(trusses);

    CFG.laserCount = count;
    setupLaserIM(count);

    const cols = CFG.themes[CFG.theme] || [0xffffff];

    for (let i = 0; i < count; i++) {
        const s = slots[i] || { x: 0, y: 5, z: -10, baseYaw: 0, zone: 'center', wallNorm: { x: 0, y: 0, z: 1 } };
        const proxy = new THREE.Group();
        proxy.position.set(s.x, s.y, s.z);
        scene.add(proxy);

        const hitbox = new THREE.Mesh(
            getSharedGeo('laserHitbox', () => new THREE.BoxGeometry(0.8, 0.8, 0.8)),
            getSharedMat('hitbox', () => new THREE.MeshBasicMaterial({ visible: false }))
        );
        hitbox.userData.isProjectorHitbox = true;
        hitbox.userData.isMovingHead = false;
        proxy.add(hitbox);

        if (s.color) {
            _col1.set(s.color);
        } else {
            _col1.set(cols[i % cols.length]);
        }

        laserObjects.push({
            id: i,
            pos:      proxy.position,
            proxy,
            rot:      { x: 0, y: 0, z: 0 },
            color:    _col1.clone(),
            intensity: 1.0,
            beams:    [{ pan: 0, tilt: 0 }],
            baseYaw:  s.baseYaw,
            zone:     s.zone,
            wallNorm: s.wallNorm,
            // Studio inspector state (see syncManualOverrides)
            isManualOverride: false,
            manualPan: 0,
            manualTilt: 0,
            manualIntensity: 1.0,
            manualSpread: 1.0,
            manualColor: _col1.clone(),
            manualPattern: 'auto',
        });

        dummy.position.copy(proxy.position);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(bodyScale);
        dummy.updateMatrix();
        appState.laserBodyIM.setMatrixAt(i, dummy.matrix);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        appState.laserCoreIM.setMatrixAt(i, dummy.matrix);
        appState.laserTubeIM.setMatrixAt(i, dummy.matrix);
    }
    
    appState.laserBodyIM.instanceMatrix.needsUpdate = true;
    appState.laserCoreIM.instanceMatrix.needsUpdate = true;
    appState.laserTubeIM.instanceMatrix.needsUpdate = true;
    
    initLaserSpots(count);
    updateShaderStaticColors();
    updateShaderSectionHues();
    updateShaderBaseYaws();
    syncManualOverrides();
}

export function setupLasers() {
    PATTERN_IDS = SHADER_PATTERN_IDS;
    laserUniforms = {
        uTime: { value: 0 },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uHigh: { value: 0 },
        uKick: { value: 0 },
        uEnergy: { value: 0 },
        uBuildUp: { value: 0 },
        uSpread: { value: 0 },
        uTilt: { value: 0 },
        uIsPeakDrop: { value: 0 },
        uIsSilent: { value: 0 },
        uPattern: { value: 0 },
        uBrightness: { value: 0.6 },
        uOpLevel: { value: 1 },      // brightness level this frame (part + kick/snare punch), see LaserDynamics.js // master laser brightness (Laser-Helligkeit), see LaserBrightness.js
        uSalvoX: { value: 0 },
        uSalvoZ: { value: 0 },
        uTunnelOmega: { value: 0 },
        uMelody: { value: 0 },
        uTransient: { value: 0 },
        uPlaying: { value: 0 },
        uEnergyChaosBase: { value: 0 },
        uActivity: { value: 0 },
        uVariationPhase: { value: 0 },
        uIntensity: { value: 0 },
        uBlackout: { value: 0 },
        uFlashDecay: { value: 0 },
        uStrobeOn: { value: 0 },
        uIsStudioMode: { value: 0 },
        uIsDynamicTheme: { value: 0 },
        uLissXf: { value: 0.5 },
        uLissYf: { value: 0.5 },
        uLissZf: { value: 0.5 },
        uLissXp: { value: 0 },
        uLissYp: { value: 0 },
        uLissZp: { value: 0 },
        uLaserCount: { value: 180 },
        uKfPan: { value: 0 },
        uKfTilt: { value: 0 },
        uThickness: { value: 1 },    // Strahldicke
        uFan: { value: 0 },          // Strahl-Fächer (Strahlen pro Laser > 1)
        uHaze: { value: 0.5 },       // Nebel, see BeamHaze.js
        uFogClouds: { value: 1 },
        ...makeOccluderUniforms(),
    };
    // Custom patterns (pattern editor): aim + gate per laser, written into aMapped
    // with x = 2 + gate so the shaders can tell them apart from the projection (x = 1).
    appState.customPatterns = loadPatterns(typeof window !== 'undefined' ? window.localStorage : null);
    appState.customPoseBuf = new Float32Array(0);
    initLasers();
    initMovingHeads();
}
