/**
 * src/stages/StageKit.js
 *
 * Building kit for the stages. A stage is a list of solid parts (trusses,
 * towers, LED panels, walls …) plus the places where lights are mounted.
 * Nothing here touches the scene: src/app/stageMeshes.js turns a plan into
 * meshes, src/stages/StageCheck.js proves that nothing sticks in anything else.
 *
 * Coordinates: metres, x = left/right, y = up, z = towards the audience.
 *
 * Rules every stage follows (tests/stagePlans.test.js checks them):
 *  - parts may touch, but never overlap (parts of the same `group` are one object)
 *  - lasers stand on a truss, moving heads, LED bars and blinders hang below one
 *  - nothing solid stands in the crowd or in the camera zone
 */
import * as THREE from 'three';

export const TRUSS = 0.5;                 // truss profile (m)
export const HEAD_SCALE = 0.6;            // moving head size (1 = the 1.6 m wide mesh)
export const LASER_SCALE = 0.75;          // laser housing size (1 = 0.55 × 0.55 × 0.75 m)
export const LASER_BOX = [0.55, 0.55, 0.75]; // housing at scale 1 (it does not turn, only the beam does)
export const HEAD_WIDTH = 1.6;            // turning circle of a head at scale 1
export const HEAD_DROP = 2.05;            // height of base + head at scale 1
export const LASER_LIFT = TRUSS / 2 + LASER_BOX[1] * LASER_SCALE / 2 + 0.01;
export const BAR_SIZE = 0.3;

const _x = new THREE.Vector3(1, 0, 0);
const v3 = a => (Array.isArray(a) ? new THREE.Vector3(...a) : a.clone());

/** One mounting line: a polyline (list of [a, b] segments) that is filled evenly from left to right. */
export function makeLine(segments) {
    const segs = segments.map(([a, b]) => ({ a: v3(a), b: v3(b) }));
    const lens = segs.map(s => s.a.distanceTo(s.b));
    const length = lens.reduce((s, l) => s + l, 0);
    return {
        segs, length,
        /** n positions; both halves of a split line get the same number. */
        points(n) {
            const out = [];
            if (n <= 0) return out;
            // share the lights between the segments by length, mirrored pairs stay equal
            const counts = lens.map(l => Math.floor(n * l / length));
            let rest = n - counts.reduce((s, c) => s + c, 0);
            for (let i = 0, j = segs.length - 1; rest > 1 && i < j; i++, j--) { counts[i]++; counts[j]++; rest -= 2; }
            counts[Math.floor(segs.length / 2)] += rest;
            segs.forEach((s, k) => {
                const c = counts[k];
                for (let i = 0; i < c; i++) out.push(new THREE.Vector3().lerpVectors(s.a, s.b, (i + 0.5) / c));
            });
            return out;
        },
        /** Smallest distance between neighbours for n lights. */
        spacing(n) {
            const p = this.points(n);
            let best = Infinity;
            for (let i = 1; i < p.length; i++) best = Math.min(best, p[i].distanceTo(p[i - 1]));
            return best;
        },
        /** The same for upright boxes: largest distance along one axis (matters on slanted lines). */
        boxSpacing(n) {
            const p = this.points(n);
            let best = Infinity;
            for (let i = 1; i < p.length; i++) {
                const a = p[i], b = p[i - 1];
                best = Math.min(best, Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z) * 0.73));
            }
            return best;
        },
    };
}

export class StageKit {
    constructor() {
        this.parts = [];
        this.laserRows = [];   // four rows, back to front (same order as the "front" formation)
        this.headLines = [];
        this.bars = [];        // {x, y, z, ry}
        this.barWidth = 3;
        this.blinders = [];    // {x, y, z, ry}
        this.blinderSize = { w: 2.4, h: 1.2 };
        this.kinetic = { points: [], topY: 0, baseY: 0, travel: 0, r: 0.6 };
        this.uplights = [];
        this.tubes = [];
        this.flames = [];
        this.flameHeight = 5;  // free space above a flame unit (m)
        this.sparks = [];
        this.dj = null;
        this.fixed = null;     // { lasers, heads, laserScale, headScale } for stages with a set number of lights
        this.floor = null;     // { w, d, z } when the ground is smaller than the 200 × 150 m default
        this.shell = null;     // inside of the room for indoor stages
        this.crowd = null;     // { x0, x1, z0, z1, n } or null for the festival field
        this._group = 0;
        this._ctx = {};
    }

    /** Everything added inside fn belongs to one object (its own pieces may join). */
    group(fn, ctx = {}) {
        const old = this._ctx;
        this._ctx = { ...old, group: old.group ?? ++this._group, ...ctx };
        fn(this);
        this._ctx = old;
        return this;
    }

    _add(p) {
        const part = { kind: 'solid', mat: 'dark', q: new THREE.Quaternion(), ...this._ctx, ...p };
        this.parts.push(part);
        return part;
    }

    /** Box by its centre. o: { rx, ry, rz, uv, noOcc, kind } */
    box(mat, w, h, d, x, y, z, o = {}) {
        const { rx = 0, ry = 0, rz = 0, order = 'YXZ', ...rest } = o;
        return this._add({
            shape: 'box', mat, size: [w, h, d], pos: [x, y, z],
            q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, order)), ...rest,
        });
    }

    /** Box standing on height y0. */
    boxOn(mat, w, h, d, x, y0, z, o) { return this.box(mat, w, h, d, x, y0 + h / 2, z, o); }

    /** Upright cylinder / cone (rTop) standing on height y0. */
    cyl(mat, r, h, x, y0, z, o = {}) {
        const { rTop = r, seg = 24, ...rest } = o;
        return this._add({ shape: 'cyl', mat, r, rTop, seg, h, pos: [x, y0 + h / 2, z], ...rest });
    }

    /** Flat ground far away from the stage (water …). */
    sheet(mat, w, d, x, y, z) {
        return this._add({ shape: 'sheet', kind: 'backdrop', mat, size: [w, d], pos: [x, y, z], noOcc: true });
    }

    ball(mat, r, x, y, z, o = {}) { return this._add({ shape: 'ball', mat, r, pos: [x, y, z], ...o }); }

    /** LED panel (a thin box, picture on the +z side) by its centre. uv: [u0, v0, u1, v1] part of the picture. */
    screen(w, h, x, y, z, o = {}) {
        return this.box('led', w, h, 0.3, x, y, z, { kind: 'screen', ...o });
    }

    /** Straight truss between two points. o.size = profile. */
    truss(a, b, o = {}) {
        const A = v3(a), B = v3(b), dir = B.clone().sub(A), len = dir.length();
        const { size = TRUSS, ...rest } = o;
        const q = new THREE.Quaternion().setFromUnitVectors(_x, dir.clone().normalize());
        if (Math.abs(dir.y) < 1e-6) q.setFromEuler(new THREE.Euler(0, Math.atan2(-dir.z, dir.x), 0));
        return this._add({
            shape: 'box', kind: 'truss', mat: 'truss', size: [len, size, size],
            pos: A.add(B).multiplyScalar(0.5).toArray(), q, ...rest,
        });
    }

    /** Vertical truss from y0 up to y1. */
    leg(x, z, y1, y0 = 0, o = {}) {
        const { size = TRUSS, ...rest } = o;
        return this._add({
            shape: 'box', kind: 'truss', mat: 'truss', size: [y1 - y0, size, size], pos: [x, (y0 + y1) / 2, z],
            q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), ...rest,
        });
    }

    /**
     * Flat truss from x0 to x1 at height y (centre) with its legs.
     * The legs end under the truss, so they touch and do not cross.
     */
    goal(x0, x1, y, z, { legs = [x0 + TRUSS / 2, x1 - TRUSS / 2], y0 = 0 } = {}) {
        this.truss([x0, y, z], [x1, y, z]);
        legs.forEach(x => this.leg(x, z, y - TRUSS / 2, y0));
        return this;
    }

    // ── Mounting ────────────────────────────────────────────────────────────

    /** One laser row standing on truss segments [[a, b], …] (truss centre lines). */
    lasersOn(...segments) {
        this.laserRows.push(makeLine(segments.map(s => s.map(p => [p[0], p[1] + LASER_LIFT, p[2]]))));
        return this;
    }

    /** One laser row at exact positions. */
    lasersAt(...segments) { this.laserRows.push(makeLine(segments)); return this; }

    /** Moving heads hanging below truss segments (truss centre lines). */
    headsUnder(...segments) {
        this.headLines.push(makeLine(segments.map(s => s.map(p => [p[0], p[1] - TRUSS / 2 - 0.01, p[2]]))));
        return this;
    }

    /** n LED bars below a flat truss (y = truss centre). */
    barsUnder(xs, y, z, width = 3) {
        this.barWidth = width;
        xs.forEach(x => this.bars.push({ x, y: y - TRUSS / 2 - 0.23, z, ry: 0 }));
        return this;
    }

    /** Blinders below a flat truss (y = truss centre). */
    blindersUnder(xs, y, z, w = 2.4, h = 1.2) {
        this.blinderSize = { w, h };
        xs.forEach(x => this.blinders.push({ x, y: y - TRUSS / 2 - h / 2 - 0.02, z, ry: 0 }));
        return this;
    }

    /** Kinetic balls on cables below `topY`; they move from baseY − 1.4·travel to baseY + travel. */
    kineticUnder(points, topY, { travel = 2.5, r = 0.6, gap = 0.3 } = {}) {
        this.kinetic = { points, topY, baseY: topY - gap - r - travel, travel, r };
        return this;
    }

    // ── DJ, floor lights, pyro ──────────────────────────────────────────────

    /** DJ table with players on height y; the DJ stands behind it. */
    booth(y, z, { w = 6, d = 1.6, h = 1.1, front = 'led', x = 0 } = {}) {
        this.boxOn('table', w, h, d, x, y, z);
        const s = Math.min(1, w / 5);
        [-1.4, 0, 1.4].forEach((dx, i) => this.boxOn(i === 1 ? 'mixer' : 'cdj', 1.15 * s, 0.16, Math.min(1.2, d * 0.75), x + dx * s, y + h, z));
        if (front === 'led') this.screen(w, h, x, y + h / 2, z + d / 2 + 0.15);
        this.dj = { x, y, z, standZ: z - d / 2 - 0.62, top: y + h, w };
        this.sparks = [-1, 1].map(k => ({ x: x + k * (w / 2 - 0.35), y: y + h + 0.02, z }));
        return this;
    }

    uplightRow(n, x0, x1, y, z, beamLen = 24) {
        for (let i = 0; i < n; i++) this.uplights.push({ x: n > 1 ? x0 + (i / (n - 1)) * (x1 - x0) : (x0 + x1) / 2, y, z, beamLen });
        return this;
    }

    tubesAt(points, y, h = 3.5) { points.forEach(([x, z]) => this.tubes.push({ x, y, z, h })); return this; }

    /** Flame units: a small box on the floor/deck, the flame starts on its lid. */
    flamesAt(points, y = 0) {
        points.forEach(([x, z]) => {
            this.boxOn('unit', 0.7, 0.4, 0.7, x, y, z);
            this.flames.push({ x, y: y + 0.42, z });
        });
        return this;
    }

    // ── Bigger pieces ───────────────────────────────────────────────────────

    deck(w, h, d, x, z, o = {}) {
        this.boxOn('deck', w, h, d, x, 0, z, { kind: 'deck', ...o });
        return this;
    }

    /** LED wall made of n flat panels along an arc (seen from the crowd), like a real curved LED wall. */
    curvedWall({ cx = 0, cz, r, a0, a1, y, h, n, uv = [0, 0, 1, 1], back = false }) {
        this.group(() => {
            const da = (a1 - a0) / n, w = 2 * r * Math.tan(da / 2);
            for (let i = 0; i < n; i++) {
                const a = a0 + da * (i + 0.5);
                const du = (uv[2] - uv[0]) / n;
                this.screen(w, h, cx + Math.sin(a) * r, y, cz + (back ? -1 : 1) * Math.cos(a) * r, {
                    ry: back ? -a : a, uv: [uv[0] + du * i, uv[1], uv[0] + du * (i + 1), uv[3]],
                });
            }
        }, { join: true });
        return this;
    }

    /** Arch out of short straight pieces in the x/y plane. make(center, length, angle, i) adds one piece. */
    arch({ cx = 0, cy = 0, r, a0 = 0, a1 = Math.PI, n = 16 }, make) {
        const da = (a1 - a0) / n;
        this.group(() => {
            for (let i = 0; i < n; i++) {
                const a = a0 + da * (i + 0.5);
                make([cx + Math.cos(a) * r, cy + Math.sin(a) * r], 2 * r * Math.sin(da / 2) + 0.02, a - Math.PI / 2, i);
            }
        });
        return this;
    }

    /** Wing trusses left and right of the stage with legs; returns the two segments. */
    wings(x0, x1, y, z, { legs = 2 } = {}) {
        for (const s of [-1, 1]) {
            const a = s < 0 ? -x1 : x0, b = s < 0 ? -x0 : x1;
            const xs = legs === 1 ? [(a + b) / 2] : [a + TRUSS / 2, b - TRUSS / 2];
            this.goal(a, b, y, z, { legs: xs });
        }
        return [[[-x1, y, z], [-x0, y, z]], [[x0, y, z], [x1, y, z]]];
    }

    /** Ground stack: subs with a line array on top. */
    speakers(x, z, { y = 0, subs = 2, tops = 5, ry = 0 } = {}) {
        this.group(() => {
            for (let i = 0; i < subs; i++) this.boxOn('speaker', 2.2, 1.1, 1.2, x, y + i * 1.12, z, { ry });
            for (let i = 0; i < tops; i++) this.boxOn('speaker', 1.6, 0.5, 0.9, x, y + subs * 1.12 + i * 0.53, z, { ry });
        });
        return this;
    }

    /** Room shell: one-sided planes facing inside (open towards the camera if front is false). */
    room(w, h, z0, z1, mat, { front = false } = {}) {
        const d = z1 - z0, cz = (z0 + z1) / 2;
        this.shell = { w, h, z0, z1 };
        const wall = (sz, pos, n, rot) => this._add({
            kind: 'shell', shape: 'plane', mat, size: sz, pos, normal: n,
            q: new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
        });
        wall([w, d], [0, h, cz], [0, -1, 0], [Math.PI / 2, 0, 0]);
        wall([w, h], [0, h / 2, z0], [0, 0, 1], [0, 0, 0]);
        wall([d, h], [-w / 2, h / 2, cz], [1, 0, 0], [0, Math.PI / 2, 0]);
        wall([d, h], [w / 2, h / 2, cz], [-1, 0, 0], [0, -Math.PI / 2, 0]);
        if (front) wall([w, h], [0, h / 2, z1], [0, 0, -1], [0, Math.PI, 0]);
        return this;
    }
}

/** n values from a to b. */
export const span = (n, a, b) => Array.from({ length: n }, (_, i) => (n > 1 ? a + (i / (n - 1)) * (b - a) : (a + b) / 2));
/** ±x pairs. */
export const both = xs => [...xs.map(x => -x).reverse(), ...xs];
