/**
 * src/stages/StageCheck.js
 *
 * Finds objects that stick in each other. Every part of a stage plan and every
 * light (with the space it needs to move) becomes one or more oriented boxes;
 * two boxes overlap when no separating axis exists (SAT).
 */
import * as THREE from 'three';
import { HEAD_WIDTH, HEAD_DROP, LASER_BOX, BAR_SIZE } from './StageKit.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function obb(center, half, q = null) {
    const ax = [V(1, 0, 0), V(0, 1, 0), V(0, 0, 1)];
    if (q) ax.forEach(a => a.applyQuaternion(q));
    return { c: V(...center), h: half, a: ax, rad: Math.hypot(...half) };
}

const _d = V(0, 0, 0), _c = V(0, 0, 0);
/** How deep two boxes stick in each other (m, 0 = apart or just touching). */
export function overlapDepth(A, B) {
    _d.subVectors(B.c, A.c);
    if (_d.lengthSq() > (A.rad + B.rad) ** 2) return 0;
    let best = Infinity;
    const test = x => {
        const ra = A.h[0] * Math.abs(A.a[0].dot(x)) + A.h[1] * Math.abs(A.a[1].dot(x)) + A.h[2] * Math.abs(A.a[2].dot(x));
        const rb = B.h[0] * Math.abs(B.a[0].dot(x)) + B.h[1] * Math.abs(B.a[1].dot(x)) + B.h[2] * Math.abs(B.a[2].dot(x));
        best = Math.min(best, ra + rb - Math.abs(_d.dot(x)));
        return best <= 0;
    };
    for (let i = 0; i < 3; i++) if (test(A.a[i]) || test(B.a[i])) return 0;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        _c.crossVectors(A.a[i], B.a[j]);
        const l = _c.length();
        if (l > 1e-4 && test(_c.multiplyScalar(1 / l))) return 0;
    }
    return best;
}

/** Boxes that cover a round part: `n` turned boxes per slice, `slices` for cones. */
function cylinderBoxes(p) {
    const [x, y, z] = p.pos;
    const slices = Math.abs(p.r - p.rTop) > 0.05 ? 5 : 1;
    const out = [];
    for (let s = 0; s < slices; s++) {
        const r = p.r + (p.rTop - p.r) * ((s + 0.5) / slices);
        const y0 = y - p.h / 2 + (s + 0.5) * p.h / slices;
        if (r < 0.02) continue;
        const n = r > 0.5 ? 6 : 1;
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI;
            const w = n === 1 ? r : r * Math.sin(Math.PI / (2 * n));
            const l = n === 1 ? r : r * Math.cos(Math.PI / (2 * n));
            out.push(obb([x, y0, z], [l, p.h / slices / 2, w], new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), a)));
        }
    }
    return out;
}

/** Collision boxes of one part. */
export function partBoxes(p) {
    if (p.shape === 'box') return [obb(p.pos, p.size.map(v => v / 2), p.q)];
    if (p.shape === 'cyl') return cylinderBoxes(p);
    if (p.shape === 'ball') return [obb(p.pos, [p.r * 0.85, p.r * 0.85, p.r * 0.85])];
    if (p.shape === 'plane') { // wall: 0.5 m thick, outside the room
        const c = V(...p.pos).addScaledVector(V(...p.normal), -0.25);
        return [obb(c.toArray(), [p.size[0] / 2, p.size[1] / 2, 0.25], p.q)];
    }
    return [];
}

const item = (name, boxes, o = {}) => ({ name, boxes, group: null, ...o });

const near = p => p.map(v => +v.toFixed(1)).join('/');

export function planItems(plan) {
    return plan.parts.filter(p => p.kind !== 'backdrop').map(p => item(`${p.kind}:${p.mat}@${near(p.pos)}`, partBoxes(p), { group: p.group ?? null, kind: p.kind }));
}

/** Lights with the room they need to move. */
export function fixtureItems(plan, { lasers = [], heads = [], laserScale = 1, headScale = 1 } = {}) {
    const out = [];
    const yq = ry => new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), ry || 0);
    const lb = LASER_BOX.map(v => v * laserScale / 2), hw = HEAD_WIDTH * headScale / 2, hd = HEAD_DROP * headScale;
    lasers.forEach((s, i) => out.push(item(`laser ${i}@${near([s.x, s.y, s.z])}`, [obb([s.x, s.y, s.z], lb)], { kind: 'laser' })));
    heads.forEach((s, i) => out.push(item(`head ${i}@${near([s.x, s.y, s.z])}`, [
        obb([s.x, s.y + 0.8 * headScale - hd / 2, s.z], [hw, hd / 2, 0.68 * headScale]),
    ], { kind: 'head' })));
    plan.bars.forEach((b, i) => out.push(item(`bar ${i}`, [obb([b.x, b.y, b.z], [plan.barWidth / 2, BAR_SIZE * 0.7, BAR_SIZE * 0.7], yq(b.ry))], { kind: 'bar' })));
    plan.blinders.forEach((b, i) => out.push(item(`blinder ${i}`, [obb([b.x, b.y, b.z], [plan.blinderSize.w / 2, plan.blinderSize.h / 2, 0.25], yq(b.ry))], { kind: 'blinder' })));
    const k = plan.kinetic;
    k.points.forEach((p, i) => {
        const lo = k.baseY - 1.4 * k.travel - k.r;
        out.push(item(`kinetic ${i}@${near([p.x, k.baseY, p.z])}`, [
            obb([p.x, (lo + k.baseY + k.travel + k.r) / 2, p.z], [k.r * 0.95, (k.baseY + k.travel + k.r - lo) / 2, k.r * 0.95]),
            obb([p.x, (k.baseY + k.topY) / 2 - 0.01, p.z], [0.03, (k.topY - k.baseY) / 2 - 0.02, 0.03]),
        ], { kind: 'kinetic' }));
    });
    plan.uplights.forEach((u, i) => out.push(item(`uplight ${i}@${near([u.x, u.y, u.z])}`, [obb([u.x, u.y + 0.21, u.z], [0.36, 0.2, 0.36])], { kind: 'uplight' })));
    plan.tubes.forEach((t, i) => out.push(item(`tube ${i}@${near([t.x, t.y, t.z])}`, [obb([t.x, t.y + t.h / 2 + 0.01, t.z], [0.075, t.h / 2, 0.075])], { kind: 'tube' })));
    // free column above every flame: nothing may hang in the fire
    plan.flames.forEach((f, i) => out.push(item(`flame ${i}@${near([f.x, f.y, f.z])}`, [obb([f.x, f.y + plan.flameHeight / 2 + 0.02, f.z], [0.35, plan.flameHeight / 2 - 0.04, 0.35])], { kind: 'flame' })));
    if (plan.dj) out.push(item('dj', [obb([plan.dj.x, plan.dj.y + 1.13, plan.dj.standZ], [0.72, 1.1, 0.46])], { kind: 'dj' }));
    return out;
}

/** All pairs that overlap more than `tol` metres: [{ a, b, depth }]. */
export function findOverlaps(items, tol = 0.03) {
    const out = [];
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            const A = items[i], B = items[j];
            if (A.group !== null && A.group === B.group) continue;
            if (A.kind === 'shell' && B.kind === 'shell') continue;
            let depth = 0;
            for (const a of A.boxes) for (const b of B.boxes) depth = Math.max(depth, overlapDepth(a, b));
            if (depth > tol) out.push({ a: A.name, b: B.name, depth });
        }
    }
    return out;
}

/** True when `box` hits any of the items. */
export const hitsAny = (box, items, tol = 0.03) => items.some(it => it.boxes.some(b => overlapDepth(box, b) > tol));
