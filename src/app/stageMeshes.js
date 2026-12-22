// Turns a stage plan (src/stages/) into meshes. Parts with the same material
// become one mesh, so a castle with 120 pieces costs about ten draw calls.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { partBoxes } from '../stages/StageCheck.js';
import { createProceduralGrassTexture } from '../StagePresets.js';

// ── Small drawn textures ────────────────────────────────────────────────────
function canvasTexture(size, draw, { repeat = true } = {}) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c);
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
}

let _seed = 1;
const rnd = () => { _seed = (_seed * 16807) % 2147483647; return _seed / 2147483647; };

const TEXTURES = {
    // lattice of a truss: two tubes and a zigzag, the rest is see-through
    truss: () => canvasTexture(64, (g, s) => {
        g.clearRect(0, 0, s, s);
        g.strokeStyle = g.fillStyle = '#ffffff';
        g.fillRect(0, 0, s, 11); g.fillRect(0, s - 11, s, 11);
        g.lineWidth = 9;
        g.beginPath(); g.moveTo(0, s - 6); g.lineTo(s / 2, 6); g.lineTo(s, s - 6); g.stroke();
    }),
    noise: () => canvasTexture(128, (g, s) => {
        g.fillStyle = '#c4c4c4'; g.fillRect(0, 0, s, s);
        for (let i = 0; i < 900; i++) { const v = 150 + rnd() * 100 | 0; g.fillStyle = `rgba(${v},${v},${v},0.35)`; g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 7, 1 + rnd() * 4); }
    }),
    blocks: () => canvasTexture(128, (g, s) => {
        g.fillStyle = '#5a5a5a'; g.fillRect(0, 0, s, s);
        for (let r = 0; r < 4; r++) for (let i = -1; i < 3; i++) {
            const v = 165 + rnd() * 80 | 0;
            g.fillStyle = `rgb(${v},${v},${v})`;
            g.fillRect(i * 64 + (r % 2) * 32 + 2, r * 32 + 2, 60, 28);
        }
    }),
    planks: () => canvasTexture(128, (g, s) => {
        for (let i = 0; i < 8; i++) {
            const v = 150 + rnd() * 90 | 0;
            g.fillStyle = `rgb(${v},${v * 0.93 | 0},${v * 0.85 | 0})`; g.fillRect(0, i * 16, s, 16);
            g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, i * 16, s, 1.6);
        }
    }),
    ribs: () => canvasTexture(64, (g, s) => {
        const l = g.createLinearGradient(0, 0, 16, 0);
        l.addColorStop(0, '#6a6a6a'); l.addColorStop(0.4, '#ffffff'); l.addColorStop(0.7, '#cccccc'); l.addColorStop(1, '#6a6a6a');
        g.fillStyle = l;
        for (let i = 0; i < 4; i++) { g.save(); g.translate(i * 16, 0); g.fillRect(0, 0, 16, s); g.restore(); }
    }),
    grille: () => canvasTexture(64, (g, s) => {
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
        g.fillStyle = '#707070';
        for (let y = 4; y < s; y += 8) for (let x = 4; x < s; x += 8) { g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill(); }
    }),
    windows: () => canvasTexture(256, (g, s) => {
        g.fillStyle = '#05060b'; g.fillRect(0, 0, s, s);
        for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
            if (rnd() > 0.42) continue;
            const w = rnd();
            g.fillStyle = w > 0.3 ? `rgba(255,${200 + rnd() * 40 | 0},${130 + rnd() * 60 | 0},${0.35 + rnd() * 0.6})` : `rgba(150,190,255,${0.3 + rnd() * 0.5})`;
            g.fillRect(x * 8 + 2, y * 8 + 2, 4, 4);
        }
    }),
    sand: () => canvasTexture(128, (g, s) => {
        g.fillStyle = '#8a7350'; g.fillRect(0, 0, s, s);
        for (let i = 0; i < 2600; i++) { const v = 90 + rnd() * 90 | 0; g.fillStyle = `rgba(${v + 30},${v + 8},${v - 22},0.5)`; g.fillRect(rnd() * s, rnd() * s, 1.5, 1.5); }
    }),
};
const _tex = {};
const tex = name => (_tex[name] ||= TEXTURES[name]());

// ── Materials ───────────────────────────────────────────────────────────────
// glow = part of the own colour that is always visible: outside the beams the
// scenery would be pure black. tile = metres per texture repeat.
// wash = how strongly the scenery is lit in the colour of the show (setStageWash).
const MATERIALS = {
    dark: { color: 0x101014, rough: 0.75 },
    deck: { color: 0x17171c, rough: 0.6, map: 'planks', tile: 2.4 },
    table: { color: 0x111114, rough: 0.5 },
    mixer: { color: 0x2c2c33, rough: 0.4, metal: 0.5, glow: 0.25 },
    cdj: { color: 0x202027, rough: 0.35, metal: 0.5, glow: 0.25 },
    unit: { color: 0x1c1c20, rough: 0.6 },
    speaker: { color: 0x1d1d22, rough: 0.85, map: 'grille', tile: 0.5, glow: 0.2 },
    truss: { color: 0x9a9aa4, rough: 0.45, metal: 0.4, map: 'truss', lattice: true, glow: 0.16 },
    crane: { color: 0xd89a18, rough: 0.6, map: 'truss', lattice: true, glow: 0.22 },
    claw: { color: 0x7d8794, wash: 0.4, rough: 0.4, metal: 0.45, glow: 0.14 },
    ufo: { color: 0x8a93a2, wash: 0.6, rough: 0.28, metal: 0.55, glow: 0.12 },
    steel: { color: 0x3a3d45, wash: 0.4, rough: 0.5, metal: 0.5, glow: 0.12 },
    cable: { color: 0x26262b, rough: 0.8 },
    concrete: { color: 0x3b3b41, wash: 0.4, rough: 0.95, map: 'noise', tile: 4, glow: 0.07 },
    brick: { color: 0x3d2c28, wash: 0.5, rough: 0.95, map: 'blocks', tile: 2, glow: 0.06 },
    stone: { color: 0x77717e, wash: 0.42, rough: 0.95, map: 'blocks', tile: 2.6, glow: 0.13 },
    roof: { color: 0x3c4fa0, wash: 1.0, rough: 0.7, glow: 0.3 },
    gold: { color: 0xe0b040, rough: 0.3, metal: 0.6, glow: 0.6 },
    glass: { color: 0x66ddff, rough: 0.1, metal: 0.1, glow: 0.35, opacity: 0.55 },
    wood: { color: 0x7a5533, wash: 0.4, rough: 0.9, map: 'planks', tile: 1.6, glow: 0.12 },
    bark: { color: 0x6a4e35, wash: 0.7, rough: 0.95, map: 'ribs', tile: 0.6, glow: 0.12 },
    thatch: { color: 0x9a7c45, wash: 0.4, rough: 1, map: 'noise', tile: 1.5, glow: 0.14 },
    leaf: { color: 0x2f7a3a, wash: 1.0, rough: 0.9, glow: 0.18, side: THREE.DoubleSide },
    container1: { color: 0xa8361f, wash: 0.45, rough: 0.7, map: 'ribs', tile: 1.2, glow: 0.12 },
    container2: { color: 0x1f5f9e, wash: 0.45, rough: 0.7, map: 'ribs', tile: 1.2, glow: 0.12 },
    container3: { color: 0xc98a1c, wash: 0.45, rough: 0.7, map: 'ribs', tile: 1.2, glow: 0.12 },
    container4: { color: 0x2f7d57, wash: 0.45, rough: 0.7, map: 'ribs', tile: 1.2, glow: 0.12 },
    windows: { basic: true, color: 0xffffff, map: 'windows', tile: 22, fog: false },
    fireglow: { basic: true, color: 0xffa040 },
    neon: { basic: true, color: 0x000000 }, // coloured by setStageWash
    water: { color: 0x0d3550, rough: 0.12, metal: 0.55, glow: 0.35, fog: false },
};
const _mats = {};

// Scenery light: floodlights at the foot of walls, towers and trees, so the shape
// of a stage stays visible at night. One uniform set for all washed materials.
const washUniforms = { uWash: { value: new THREE.Color(0, 0, 0) } };

function addWash(material, strength) {
    material.onBeforeCompile = shader => {
        shader.uniforms.uWash = washUniforms.uWash;
        shader.uniforms.uWashAmt = { value: strength };
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying float vWashY;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWashY = (modelMatrix * vec4(position, 1.0)).y;');
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying float vWashY;\nuniform vec3 uWash;\nuniform float uWashAmt;')
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                float washFall = mix(1.0, 0.4, clamp(vWashY / 24.0, 0.0, 1.0));
                float washTex = dot(diffuseColor.rgb, vec3(0.333)) * 1.6 + 0.04;
                totalEmissiveRadiance += uWash * uWashAmt * washFall * washTex;`);
    };
    material.customProgramCacheKey = () => 'stage-wash';
}

/** Colour (THREE.Color) and level of the scenery light and the light strips; level 0 = off. */
export function setStageWash(color, level) {
    washUniforms.uWash.value.copy(color).multiplyScalar(Math.max(0, level));
    stageMaterial('neon').color.copy(color).multiplyScalar(Math.max(0, level) * 1.1);
}

export function stageMaterial(name) {
    if (_mats[name]) return _mats[name];
    const d = MATERIALS[name] || MATERIALS.dark;
    const map = d.map ? tex(d.map) : null;
    const base = { color: d.color, map, side: d.lattice ? THREE.DoubleSide : (d.side || THREE.FrontSide) };
    if (d.fog === false) base.fog = false;
    if (d.lattice) base.alphaTest = 0.35;
    if (d.opacity) { base.transparent = true; base.opacity = d.opacity; }
    if (d.basic) return (_mats[name] = new THREE.MeshBasicMaterial(base));
    const m = new THREE.MeshStandardMaterial({ ...base, roughness: d.rough ?? 0.8, metalness: d.metal ?? 0 });
    if (d.glow) { m.emissive.set(d.color); m.emissiveIntensity = d.glow; m.emissiveMap = map; }
    if (d.wash) addWash(m, d.wash);
    return (_mats[name] = m);
}

// ── Geometry ────────────────────────────────────────────────────────────────
const _m = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1), _q0 = new THREE.Quaternion();
const place = (g, p) => g.applyMatrix4(_m.compose(new THREE.Vector3(...p.pos), p.q || _q0, _one));

/** Texture repeats in metres instead of once per face. Face order of BoxGeometry: ±x, ±y, ±z. */
function tileBox(g, [w, h, d], tile, lattice) {
    const uv = g.attributes.uv;
    const faces = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    faces.forEach(([a, b], f) => {
        const su = lattice ? Math.max(1, Math.round(a / Math.max(b, 0.1))) : a / tile;
        const sv = lattice ? 1 : b / tile;
        for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    });
}

function partGeometry(p) {
    const def = MATERIALS[p.mat] || {};
    let g;
    if (p.shape === 'box') {
        g = new THREE.BoxGeometry(...p.size);
        if (def.map) tileBox(g, p.size, def.tile || 1, def.lattice);
    } else if (p.shape === 'cyl') {
        g = new THREE.CylinderGeometry(p.rTop, p.r, p.h, p.seg, 1);
        if (def.map) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(6.28 * p.r / def.tile)), uv.getY(i) * p.h / def.tile); }
    } else if (p.shape === 'ball') {
        g = new THREE.SphereGeometry(p.r, 24, 16);
    } else { // plane (wall) / sheet (ground)
        g = new THREE.PlaneGeometry(...p.size);
        if (p.shape === 'sheet') g.rotateX(-Math.PI / 2);
        if (def.map) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * p.size[0] / def.tile, uv.getY(i) * p.size[1] / def.tile); }
    }
    return place(g, p);
}

/** Picture side of an LED panel, just in front of its dark housing. */
function ledFace(p) {
    const [w, h, d] = p.size, [u0, v0, u1, v1] = p.uv || [0, 0, 1, 1];
    const g = new THREE.PlaneGeometry(w, h);
    g.translate(0, 0, d / 2 + 0.01);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
    return place(g, p);
}

/** Light strips on the rim of an LED panel. p.edge lists the sides: t(op), b(ottom), l(eft), r(ight). */
function edgeStrips(p) {
    const [w, h, d] = p.size, s = 0.2;
    const sides = { t: [w, s, 0, h / 2 - s / 2], b: [w, s, 0, s / 2 - h / 2], l: [s, h, s / 2 - w / 2, 0], r: [s, h, w / 2 - s / 2, 0] };
    return [...p.edge].map(k => {
        const [sw, sh, x, y] = sides[k];
        return place(new THREE.PlaneGeometry(sw, sh).translate(x, y, d / 2 + 0.03), p);
    });
}

/** World boxes that stop laser beams (see src/BeamOcclusion.js). */
export function planOccluders(parts) {
    const out = [];
    for (const p of parts) {
        if (p.noOcc || p.kind === 'backdrop') continue;
        const box = new THREE.Box3();
        const v = new THREE.Vector3();
        for (const b of partBoxes(p)) for (let i = 0; i < 8; i++) {
            v.copy(b.c);
            b.a.forEach((a, k) => v.addScaledVector(a, (i >> k & 1 ? 1 : -1) * b.h[k]));
            box.expandByPoint(v);
        }
        if (!box.isEmpty()) out.push(box);
    }
    return out;
}

/**
 * Meshes for a list of plan parts.
 * @returns {{ group: THREE.Group, screens: THREE.Mesh[] }}
 */
export function buildPartMeshes(parts, ledMaterial) {
    const group = new THREE.Group();
    group.name = 'stage-parts';
    const byMat = new Map(), screens = [];
    const add = (mat, g) => { if (!byMat.has(mat)) byMat.set(mat, []); byMat.get(mat).push(g); };
    const leds = [];
    for (const p of parts) {
        if (p.mat === 'led') { leds.push(ledFace(p)); add('dark', partGeometry({ ...p, mat: 'dark' })); if (p.edge) edgeStrips(p).forEach(g => add('neon', g)); } else add(p.mat, partGeometry(p));
    }
    const mesh = (list, mat) => {
        const merged = mergeGeometries(list.map(g => (g.index ? g.toNonIndexed() : g)));
        list.forEach(g => g.dispose());
        const m = new THREE.Mesh(merged, mat);
        m.userData.noOcclusion = true; // the plan's own boxes are used instead
        m.userData.ownGeometry = true;
        group.add(m);
        return m;
    };
    for (const [name, list] of byMat) mesh(list, stageMaterial(name)).name = `stage-${name}`;
    if (leds.length) { const m = mesh(leds, ledMaterial); m.name = 'stage-led'; screens.push(m); }
    group.userData.occluderBoxes = planOccluders(parts);
    return { group, screens };
}

/** Frees the merged geometries of buildPartMeshes (materials are shared and stay). */
export function disposePartMeshes(root) {
    root.traverse(o => { if (o.userData && o.userData.ownGeometry) o.geometry.dispose(); });
}

// ── Ground ──────────────────────────────────────────────────────────────────
export function applyFloorLook(floor, grid, kind, size = null) {
    const m = floor.material;
    m.map = null; m.color.set(0x050505); m.roughness = 0.6; m.metalness = 0.1;
    grid.visible = kind !== 'sand' && kind !== 'stone' && kind !== 'concrete' && kind !== 'planks';
    const mapped = (name, rx, rz, color, rough) => {
        const t = tex(name).clone();
        t.needsUpdate = true;
        t.repeat.set(rx, rz);
        m.map = t; m.color.set(color); m.roughness = rough;
    };
    if (kind === 'grass') { const t = createProceduralGrassTexture(); if (t) m.map = t; }
    if (kind === 'sand') mapped('sand', 34, 26, 0x9a8a70, 1);
    if (kind === 'stone') mapped('blocks', 40, 30, 0x2a2830, 0.55);
    if (kind === 'concrete') mapped('noise', 26, 20, 0x222226, 0.8);
    m.needsUpdate = true;
    floor.scale.set(size ? size.w / 200 : 1, size ? size.d / 150 : 1, 1);
    floor.position.z = size ? size.z : 0;
    grid.position.y = 0.02;
}
