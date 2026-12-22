// Beams stop at the stage: trusses, towers, screens and walls block them and
// they end on the floor instead of shining through it. The stage is reduced
// to up to MAX_OCCLUDERS axis-aligned boxes that go to the beam shader as
// uniforms; the shader shortens each beam to its first hit
// (src/shaders/laserShaders.js). The same maths in JS is here for tests.

import * as THREE from 'three';

export const MAX_OCCLUDERS = 24;
export const BEAM_LENGTH = 65;

/** Distance along a ray to an AABB, or Infinity. Origins inside a box ignore it. */
export function rayBoxDistance(o, d, min, max) {
    let t0 = -Infinity, t1 = Infinity;
    for (const ax of ['x', 'y', 'z']) {
        if (Math.abs(d[ax]) < 1e-6) {
            if (o[ax] < min[ax] || o[ax] > max[ax]) return Infinity;
            continue;
        }
        let a = (min[ax] - o[ax]) / d[ax], b = (max[ax] - o[ax]) / d[ax];
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (t1 < t0 || t0 <= 0.05) return Infinity; // miss, or the beam starts inside
    return t0;
}

/** How long a beam from o in direction d gets (floor at y = 0 included). */
export function beamLength(o, d, boxes, maxLen = BEAM_LENGTH) {
    let len = maxLen;
    if (d.y < -1e-4) len = Math.min(len, o.y / -d.y);
    for (const b of boxes) len = Math.min(len, rayBoxDistance(o, d, b.min, b.max));
    return Math.max(0, len);
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();

/**
 * World boxes of the meshes under `root` that block light. Skips screens
 * passed in `exclude`, invisible meshes, and boxes that are tiny or that
 * enclose the whole venue (room shells: the beams start inside them).
 */
export function collectOccluderBoxes(root, { exclude = [], max = MAX_OCCLUDERS } = {}) {
    if (!root) return [];
    root.updateMatrixWorld(true);
    const out = [];
    const push = (b) => {
        b.getSize(_size);
        if (_size.x > 150 || _size.z > 150 || Math.max(_size.x, _size.y, _size.z) < 0.3) return;
        out.push({ min: b.min.clone(), max: b.max.clone(), area: _size.x * _size.y + _size.y * _size.z + _size.x * _size.z });
    };
    root.traverse(obj => {
        // stages built from a plan bring their own boxes (their meshes are merged by material)
        if (obj.visible && obj.userData.occluderBoxes) obj.userData.occluderBoxes.forEach(push);
        if (!obj.isMesh || !obj.visible || exclude.includes(obj) || obj.userData.noOcclusion) return;
        if (obj.material && obj.material.side === THREE.BackSide) return;
        if (!obj.geometry) return;
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        _box.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
        _box.getSize(_size);
        const vol = _size.x * _size.y * _size.z;
        if (!Number.isFinite(vol) || Math.max(_size.x, _size.y, _size.z) < 0.3) return;
        if (_size.x > 150 || _size.z > 150) return; // ground plates, sky domes
        out.push({ min: _box.min.clone(), max: _box.max.clone(), area: _size.x * _size.y + _size.y * _size.z + _size.x * _size.z });
    });
    out.sort((a, b) => b.area - a.area);
    return out.slice(0, max);
}

/** Writes boxes into the shader uniform arrays; returns the count. */
export function fillOccluderUniforms(boxes, minArr, maxArr) {
    const n = Math.min(boxes.length, minArr.length, maxArr.length);
    for (let i = 0; i < n; i++) { minArr[i].copy(boxes[i].min); maxArr[i].copy(boxes[i].max); }
    return n;
}

export function makeOccluderUniforms() {
    return {
        uOccMin: { value: Array.from({ length: MAX_OCCLUDERS }, () => new THREE.Vector3()) },
        uOccMax: { value: Array.from({ length: MAX_OCCLUDERS }, () => new THREE.Vector3()) },
        uOccCount: { value: 0 },
        uOccEnabled: { value: 1 },
    };
}
