/**
 * src/stages/StageRig.js
 *
 * Puts lasers and moving heads on a stage plan. The "front" formation uses the
 * stage's own trusses. The other formations (sides, corners, dance floor …)
 * keep their positions, but every laser that would stick in the stage moves to
 * the nearest free spot, and the lasers get a truss to stand on.
 */
import { computeFormationPositions } from '../utils/formations.js';
import { StageKit, HEAD_SCALE, LASER_SCALE, LASER_LIFT, LASER_BOX, HEAD_WIDTH, TRUSS } from './StageKit.js';
import { planItems, fixtureItems, hitsAny, obb } from './StageCheck.js';

/** Shares n lights between lines by weight; keeps the total exact. */
function share(n, weights) {
    const sum = weights.reduce((s, w) => s + w, 0) || 1;
    const out = weights.map(w => Math.floor(n * w / sum));
    let rest = n - out.reduce((s, c) => s + c, 0);
    for (let i = 0; rest > 0; i = (i + 1) % out.length, rest--) out[i]++;
    return out;
}

/** Moving heads below the stage's trusses: { slots: [{x, y, z}], scale }. */
export function mountHeads(plan, count) {
    if (plan.fixed && plan.fixed.heads) return { slots: plan.fixed.heads.map(p => ({ ...p })), scale: plan.fixed.headScale || HEAD_SCALE };
    const lines = plan.headLines;
    const counts = share(count, lines.map(l => l.length));
    let scale = HEAD_SCALE;
    lines.forEach((l, i) => { if (counts[i] > 1) scale = Math.min(scale, l.spacing(counts[i]) / (HEAD_WIDTH * 1.04)); });
    const slots = [];
    // slot = underside of the housing, which is 0.8 m high at scale 1
    lines.forEach((l, i) => l.points(counts[i]).forEach(p => slots.push({ x: p.x, y: p.y - 0.8 * scale, z: p.z })));
    return { slots, scale };
}

const laserBox = (s, scale) => obb([s.x, s.y, s.z], LASER_BOX.map(v => v * scale / 2));

/** Nearest free spot for a laser (indoors: in the room): small steps forward, back, up, down and sideways. */
function freeSpot(s, scale, solids, room = null) {
    const inside = t => !room || (Math.abs(t.x) < room.w / 2 - 0.4 && t.y < room.h - 0.4 && t.z > room.z0 + 0.4 && t.z < room.z1 - 0.4);
    if (!hitsAny(laserBox(s, scale), solids)) return s;
    for (let d = 0.5; d <= 9; d += 0.5) {
        for (const [dx, dy, dz] of [[0, 0, 1], [0, 1, 0], [0, 0, -1], [Math.sign(s.x) || 1, 0, 0], [0, -1, 0], [-Math.sign(s.x) || -1, 0, 0], [0, 1, 1], [0, -1, 1]]) {
            const t = { ...s, x: s.x + dx * d, y: s.y + dy * d, z: s.z + dz * d };
            if (t.y > 0.6 && inside(t) && !hitsAny(laserBox(t, scale), solids)) return t;
        }
    }
    return s;
}

/** Trusses under free-standing laser rows, with legs where there is room. */
function supportTrusses(slots, solids) {
    const kit = new StageKit();
    const boxesOf = (c, h) => obb(c, h);
    const placed = [];
    const free = box => !hitsAny(box, solids, 0.01) && !hitsAny(box, placed, 0.01);
    const lasers = slots.map(s => ({ boxes: [laserBox(s, LASER_SCALE)] }));
    const rows = new Map();
    slots.forEach(s => {
        const along = Math.abs(Math.sin(s.baseYaw)) > 0.8 ? 'z' : 'x';
        const key = `${along}|${s.y.toFixed(1)}|${along === 'x' ? s.z.toFixed(1) : s.x.toFixed(1)}`;
        if (!rows.has(key)) rows.set(key, { along, list: [] });
        rows.get(key).list.push(s);
    });
    const leg = (x, z, top) => {
        const box = boxesOf([x, top / 2, z], [TRUSS / 2, top / 2 - 0.02, TRUSS / 2]);
        if (z > 14 && Math.abs(x) < 50) return; // not between the people
        if (top < 1 || !free(box) || hitsAny(box, lasers, 0.01)) return;
        placed.push({ boxes: [box] });
        kit.leg(x, z, top);
    };
    for (const { along, list } of rows.values()) {
        list.sort((a, b) => a[along] - b[along]);
        let run = [];
        const flush = () => {
            if (!run.length) return;
            const a = run[0], b = run[run.length - 1];
            const y = a.y - LASER_LIFT, m = 0.45;
            const A = { ...a, [along]: a[along] - m }, B = { ...b, [along]: b[along] + m };
            const len = B[along] - A[along];
            const n = Math.max(1, Math.ceil(len / 4));
            let start = null;
            const piece = i => {
                const p = A[along] + len * i / n;
                return along === 'x' ? [p, y, a.z] : [a.x, y, p];
            };
            const add = (i, j) => {
                const p = piece(i), q = piece(j);
                kit.truss(p, q);
                const c = p.map((v, k) => (v + q[k]) / 2), h = [TRUSS / 2, TRUSS / 2, TRUSS / 2];
                h[along === 'x' ? 0 : 2] = (len * (j - i) / n) / 2;
                placed.push({ boxes: [boxesOf(c, h)] });
                const o = along === 'x' ? 0 : 2;
                const e0 = [...p], e1 = [...q];
                e0[o] += TRUSS / 2; e1[o] -= TRUSS / 2;
                leg(e0[0], e0[2], y - TRUSS / 2);
                if (e1[o] - e0[o] > 1.5) leg(e1[0], e1[2], y - TRUSS / 2);
            };
            for (let i = 0; i < n; i++) {
                const p = piece(i), q = piece(i + 1);
                const c = p.map((v, k) => (v + q[k]) / 2), h = [TRUSS / 2, TRUSS / 2, TRUSS / 2];
                h[along === 'x' ? 0 : 2] = len / n / 2;
                const box = boxesOf(c, h);
                const ok = free(box) && !hitsAny(box, lasers, 0.01);
                if (ok && start === null) start = i;
                if (!ok && start !== null) { add(start, i); start = null; }
            }
            if (start !== null) add(start, n);
            run = [];
        };
        for (const s of list) {
            if (run.length && s[along] - run[run.length - 1][along] > 9) flush();
            run.push(s);
        }
        flush();
    }
    return kit.parts;
}

/**
 * Lasers for a stage plan.
 * @returns {{ slots: Array<{x,y,z,baseYaw,zone,wallNorm}>, scale: number, trusses: Array }}
 */
export function mountLasers(plan, count, formation = 'front') {
    if (plan.fixed && plan.fixed.lasers) {
        return { slots: plan.fixed.lasers.map(s => ({ zone: 'center', wallNorm: 0.5, baseYaw: 0, ...s })), scale: plan.fixed.laserScale || LASER_SCALE, trusses: [] };
    }
    const ownRig = formation === 'front' || !['twin', 'sides', 'surround', 'corners', 'aerial', 'vshape', 'dancefloor'].includes(formation);
    if (ownRig && plan.laserRows.length) {
        // same split as the plain "front" formation: equal rows, back to front, left to right
        const rows = plan.laserRows, perRow = Math.ceil(count / rows.length);
        const slots = [];
        let scale = LASER_SCALE;
        for (let r = 0; r < rows.length; r++) {
            const n = Math.min(perRow, count - slots.length);
            if (n <= 0) break;
            const pts = rows[r].points(n);
            if (n > 1) scale = Math.min(scale, rows[r].boxSpacing(n) / (LASER_BOX[0] * 1.06));
            pts.forEach((p, i) => slots.push({ x: p.x, y: p.y, z: p.z, baseYaw: 0, zone: 'front', wallNorm: n > 1 ? i / (n - 1) : 0.5 }));
        }
        return { slots, scale, trusses: plan.mountParts || [] };
    }
    // keep clear of the moving heads, however many hang there
    const h = mountHeads(plan, plan.headLines.reduce((s, l) => s + Math.floor(l.length / (HEAD_WIDTH * HEAD_SCALE * 1.05)), 0));
    const solids = [...planItems(plan), ...fixtureItems(plan, { heads: h.slots, headScale: h.scale })];
    const taken = [];
    // indoors the formation shrinks into the room (its side rows stand 63 m out)
    const room = plan.shell;
    const base = computeFormationPositions(count, formation).map(s => (room ? {
        ...s,
        x: Math.max(1.6 - room.w / 2, Math.min(room.w / 2 - 1.6, s.x * (room.w / 2 - 1.6) / 64)),
        y: Math.min(s.y, 18) * Math.min(1, (room.h - 2.2) / 18) + 0.6,
        z: Math.max(room.z0 + 1.5, Math.min(room.z1 - 1.5, s.z)),
    } : s));
    let scale = LASER_SCALE;
    // neighbours closer than a housing (corner towers with many lasers): smaller housings
    for (let i = 1; i < base.length; i++) {
        const a = base[i - 1], b = base[i], d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        if (d > 1e-6 && a.zone === b.zone) scale = Math.min(scale, Math.max(0.3, d / (LASER_BOX[0] * 1.4)));
    }
    const slots = base.map(s => {
        const t = freeSpot(s, scale, solids.concat(taken), room);
        taken.push({ boxes: [laserBox(t, scale)] });
        return t;
    });
    return { slots, scale, trusses: supportTrusses(slots, solids) };
}

/** Is the direction (yaw) of a laser that looks at the middle of a round stage. */
export const yawTowards = (x, z, tx = 0, tz = 0) => Math.atan2(tx - x, tz - z);
