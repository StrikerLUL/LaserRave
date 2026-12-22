/**
 * src/stages/themeStages.js – themed stages, part 1: fairy-tale castle,
 * LED arches, the claw and the UFO.
 */
import { span, both, makeLine, LASER_LIFT, LASER_BOX, LASER_SCALE } from './StageKit.js';

const LIFT = 0.3 + LASER_BOX[0] * 0.72 * LASER_SCALE; // distance laser – centre of a slanted truss

export const THEME_BUILDERS = {
    castle(k) {
        k.deck(42, 1.5, 13, 0, -16.5);
        const Z = -27;
        const tower = (x, z, r, h, roof, mat = 'stone') => {
            k.group(() => {
                k.cyl(mat, r, h, x, 0, z);
                k.cyl(mat, r + 0.35, 1, x, h, z);
                k.cyl('roof', r + 0.7, roof, x, h + 1, z, { rTop: 0 });
                k.cyl('gold', 0.1, 1.6, x, h + 1 + roof - 0.15, z, { seg: 6 });
            });
            // tall window: LED panel in front of the tower
            k.screen(r * 0.8, h * 0.42, x, h * 0.62, z + r + 0.2, { uv: [0.35, 0, 0.65, 1] });
        };
        const wall = (x0, x1, h, z, d = 1.4) => k.group(() => {
            k.boxOn('stone', x1 - x0, h, d, (x0 + x1) / 2, 0, z);
            const n = Math.max(2, Math.round((x1 - x0) / 1.6)); // battlements
            span(n, x0 + 0.45, x1 - 0.45).forEach(x => k.boxOn('stone', 0.8, 0.8, d, x, h, z));
        });
        // keep: gate house with the big LED gate, two high towers, curtain walls, corner towers
        wall(-9.4, 9.4, 14, Z, 1.6);
        k.screen(16, 10.5, 0, 7.2, Z + 1);
        for (const s of [-1, 1]) {
            tower(s * 12, Z, 2.3, 18, 7);
            wall(Math.min(s * 14.6, s * 22.2), Math.max(s * 14.6, s * 22.2), 9.5, Z);
            k.screen(6, 5.5, s * 18.4, 5.2, Z + 0.9, { uv: s < 0 ? [0, 0.1, 0.3, 0.9] : [0.7, 0.1, 1, 0.9] });
            tower(s * 25, Z, 2.6, 13, 6);
            wall(Math.min(s * 27.9, s * 36), Math.max(s * 27.9, s * 36), 7, Z);
            tower(s * 38, Z + 1, 2, 9.5, 4.6);
            tower(s * 25, -11.5, 1.6, 7.5, 3.8);
        }
        // the middle spire behind the gate house
        k.group(() => {
            k.cyl('stone', 3, 21, 0, 0, Z - 4.4);
            k.cyl('stone', 3.4, 1.1, 0, 21, Z - 4.4);
            k.cyl('roof', 3.8, 9, 0, 22.1, Z - 4.4, { rTop: 0 });
            k.cyl('gold', 0.12, 2, 0, 30.9, Z - 4.4, { seg: 6 });
        });
        // rig: lasers on the walls, on a front truss and on wings
        k.goal(-21.8, 21.8, 16.6, -20.6);
        k.goal(-21.8, 21.8, 13.4, -12.6);
        k.lasersOn([[-21.4, 16.6, -20.6], [21.4, 16.6, -20.6]]);
        k.lasersOn([[-21.4, 13.4, -12.6], [21.4, 13.4, -12.6]]);
        const w = k.wings(28, 44, 14, -20.6);
        const w2 = k.wings(29, 43, 7.5, -12);
        k.lasersOn(...w); k.lasersOn(...w2);
        k.headsUnder([[-20.8, 16.6, -20.6], [20.8, 16.6, -20.6]]);
        k.headsUnder([[-20.8, 13.4, -12.6], [20.8, 13.4, -12.6]]);
        k.headsUnder([[-43, 14, -20.6], [-29, 14, -20.6]], [[29, 14, -20.6], [43, 14, -20.6]]);
        k.barsUnder(both([31.3, 34.4, 37.6, 40.7]), 7.5, -12, 2.4);
        k.goal(-19, 19, 9.6, -7.6);
        k.blindersUnder(both([5.5, 13]), 9.6, -7.6, 2.4, 1.2);
        k.goal(-20.5, 20.5, 17.6, -9.3);
        k.kineticUnder(span(18, -18, 18).map(x => ({ x, z: -9.3 })), 17.35);
        k.booth(1.5, -14.6, { w: 7 });
        k.uplightRow(10, -19, 19, 1.5, -22.2, 9);
        k.tubesAt(both([4.8, 6.4, 8, 9.6]).map(x => [x, -17]), 1.5);
        k.flamesAt(both([8, 13, 18]).map(x => [x, -10.8]), 1.5);
    },

    arches(k) {
        k.deck(16, 1.2, 11, 0, -23);
        k.curvedWall({ cz: -45.8, r: 17, a0: -0.42, a1: 0.42, y: 5.4, h: 8, n: 6 });
        // five half circles of LED, each with a truss right behind it
        const A = [0, 1, 2, 3, 4].map(i => ({ r: 11 + i * 3.6, z: -25 + i * 4.1 }));
        A.forEach(({ r, z }, i) => {
            const n = 14 + i * 2;
            k.arch({ r, n }, ([x, y], len, a, j) => k.box('led', len, 1.1, 0.3, x, y, z, {
                rz: a, kind: 'screen', noOcc: true, uv: [1 - (j + 1) / n, i / 5, 1 - j / n, (i + 1) / 5], edge: 'tb',
            }));
            k.arch({ r, n }, ([x, y], len, a) => k.box('truss', len, 0.5, 0.5, x, y, z - 0.45, { rz: a, kind: 'truss', noOcc: true }));
        });
        // lasers stand on the outer edge of the arches: every row is a half circle
        const arcRow = ({ r, z }, a = 0.16) => {
            const R = r + 0.56 + LIFT, n = 20;
            const p = i => { const t = Math.PI - a - (Math.PI - 2 * a) * i / n; return [Math.cos(t) * R, Math.sin(t) * R, z - 0.45]; };
            return makeLine(Array.from({ length: n }, (_, i) => [p(i), p(i + 1)]));
        };
        [4, 3, 2, 1].forEach(i => k.laserRows.push(arcRow(A[i])));
        // flat trusses across the arches for the heads
        for (const i of [1, 2, 3, 4]) {
            const { r, z } = A[i], y = r * 0.66, x = Math.sqrt((r - 0.75) ** 2 - (y + 0.3) ** 2) - 0.35;
            k.truss([-x, y, z - 0.45], [x, y, z - 0.45]);
            k.headsUnder([[-x + 0.8, y, z - 0.45], [x - 0.8, y, z - 0.45]]);
        }
        const w = k.wings(29, 42, 10, -11);
        k.headsUnder(...w.map(([a, b]) => [[a[0] + 1, a[1], a[2]], [b[0] - 1, b[1], b[2]]]));
        for (const s of [-1, 1]) k.truss([s * 29.5, 5, -11], [s * 41.5, 5, -11]);
        k.barsUnder(both([31.6, 35.5, 39.4]), 5, -11, 2.8);
        // blinders and kinetic balls in front of the last arch, on their own goal
        k.goal(-21, 21, 7.4, -6.4);
        k.blindersUnder(both([12, 17.5]), 7.4, -6.4, 2.4, 1.2);
        const zK = -7.55;
        k.goal(-22, 22, 13, zK);
        k.kineticUnder(both(span(9, 3, 19)).map(x => ({ x, z: zK })), 12.75, { travel: 1.5, r: 0.5 });
        k.booth(1.2, -20);
        k.uplightRow(8, -7, 7, 1.2, -27.4, 22);
        k.tubesAt(both([4.2, 5.4, 6.6]).map(x => [x, -23]), 1.2, 3);
        k.flamesAt(both([10, 14]).map(x => [x, -11]));
        k.speakers(-26, -5.8, { tops: 4 }); k.speakers(26, -5.8, { tops: 4 });
    },

    claw(k) {
        // round stage under a four-legged claw, LED cylinder in the middle
        const C = -19;
        k.cyl('deck', 9, 1.4, 0, 0, C, { seg: 48, kind: 'deck' });
        const legPts = (sx, sz) => span(9, 0, 1).map(t => {
            // from the ground outwards-up, then over to the hub
            const a = t * Math.PI / 2;
            const rr = 4 + Math.cos(a) * 20;
            return [sx * rr * 0.86, 0.4 + Math.sin(a) * 23, C + sz * rr * 0.5];
        });
        const rows = { back: [], front: [] };
        for (const sz of [-1, 1]) for (const sx of [-1, 1]) {
            const p = legPts(sx, sz);
            k.group(() => {
                for (let i = 0; i < 8; i++) k.truss(p[i], p[i + 1], { size: 1.5 - i * 0.09, mat: 'claw', noOcc: true });
                k.boxOn('claw', 2.4, 0.5, 2.4, p[0][0], 0, p[0][2]);
            }, { group: 'claw' });
            const out = p.map(q => { // outside of the curve
                const n = [q[0], 0, q[2] - C], l = Math.hypot(n[0], n[2]), t = Math.atan2(q[1], l);
                const d = 1.35;
                return [q[0] + n[0] / l * Math.cos(t) * d, q[1] + Math.sin(t) * d, q[2] + n[2] / l * Math.cos(t) * d];
            });
            const seg = [];
            for (let i = 1; i < 7; i++) seg.push([out[i], out[i + 1]]);
            rows[sz < 0 ? 'back' : 'front'].push(sx < 0 ? seg : seg.map(([a, b]) => [b, a]).reverse());
        }
        k.group(() => { // hub and spire
            k.cyl('claw', 4.6, 1.2, 0, 22.9, C);
            k.cyl('claw', 1.6, 5, 0, 24.1, C, { rTop: 0.2 });
        }, { group: 'claw' });
        // LED cylinder (16 panels) hanging below the hub
        k.group(() => {
            for (let i = 0; i < 16; i++) {
                const a = i / 16 * Math.PI * 2, r = 5.4;
                k.screen(2 * r * Math.tan(Math.PI / 16), 5.6, Math.sin(a) * r, 14.2, C + Math.cos(a) * r, { ry: a, uv: [(i / 16 + 0.5) % 1, 0, ((i / 16 + 0.5) % 1) + 1 / 16, 1], noOcc: true });
            }
            k.cyl('dark', 5.2, 0.3, 0, 17.05, C, { seg: 32 });
        });
        for (let i = 0; i < 6; i++) { const a = (i + 0.5) / 6 * Math.PI * 2; k.cyl('cable', 0.06, 22.88 - 17.36, Math.cos(a) * 4, 17.36, C + Math.sin(a) * 4, { seg: 6 }); }
        k.laserRows.push(makeLine(rows.back.flat()));
        k.laserRows.push(makeLine(rows.front.flat()));
        const w = k.wings(25, 41, 12, -12), low = [];
        for (const s of [-1, 1]) { k.truss([s * 25.5, 6, -12], [s * 40.5, 6, -12]); low.push([[s < 0 ? -40 : 26, 6, -12], [s < 0 ? -26 : 40, 6, -12]]); }
        k.lasersOn(...w); k.lasersOn(...low);
        k.headsUnder([[-40, 12, -12], [-26, 12, -12]], [[26, 12, -12], [40, 12, -12]]);
        // LED fins left and right of the stage, heads on a goal behind the stage
        for (const s of [-1, 1]) [13.4, 16.6, 19.8].forEach((x, i) => {
            k.screen(2.2, 10 - i * 1.6, s * x, 5 - i * 0.8, -21 - i * 1.2 + 4.2, { ry: -s * 0.3, uv: s < 0 ? [0.3 - i * 0.13, 0, 0.42 - i * 0.13, 1] : [0.58 + i * 0.13, 0, 0.7 + i * 0.13, 1] });
        });
        k.goal(-23, 23, 13, -35);
        k.screen(38, 11, 0, 6.4, -34.4);
        k.headsUnder([[-22, 13, -35], [22, 13, -35]]);
        k.goal(-15, 15, 9.8, -6.2);
        k.headsUnder([[-14, 9.8, -6.2], [14, 9.8, -6.2]]);
        k.barsUnder(both([28, 31.4, 34.8, 38.2]), 6, -12, 2.6);
        k.goal(-24.5, 24.5, 8, -4.9);
        k.blindersUnder(both([17.5, 21.6]), 8, -4.9, 2.4, 1.2);
        // ring of kinetic balls below the LED cylinder's edge
        k.group(() => { for (let i = 0; i < 20; i++) { const a = (i + 0.5) / 20 * Math.PI * 2; k.box('truss', 2 * 7.4 * Math.sin(Math.PI / 20) + 0.1, 0.35, 0.35, Math.cos(a) * 7.4, 15.4, C + Math.sin(a) * 7.4, { ry: Math.PI / 2 - a, kind: 'truss', noOcc: true }); } });
        for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2; k.cyl('cable', 0.05, 5, Math.cos(a) * 7.4, 15.6, C + Math.sin(a) * 7.4, { seg: 6 }); }
        k.kineticUnder(Array.from({ length: 16 }, (_, i) => { const a = i / 16 * Math.PI * 2; return { x: Math.cos(a) * 7.4, z: C + Math.sin(a) * 7.4 }; }), 15.2, { travel: 1.9, r: 0.5 });
        k.booth(1.4, C + 2);
        for (let i = 0; i < 12; i++) { const a = (i + 0.5) / 12 * Math.PI * 2; k.uplights.push({ x: Math.cos(a) * 8.3, y: 1.4, z: C + Math.sin(a) * 8.3, beamLen: 11 }); }
        k.tubesAt(both([4, 5, 6]).map(x => [x, C - 2.4]), 1.4, 3);
        k.flamesAt(both([4.5, 8]).map((x, i) => [x, C + (Math.abs(x) > 6 ? 8.2 : 10.2)]));
    },

    ufo(k) {
        // a saucer hovers over the DJ, held by three slanted legs
        const C = -19, Y = 15;
        k.cyl('deck', 8.5, 1.3, 0, 0, C, { seg: 48, kind: 'deck' });
        k.group(() => {
            k.cyl('ufo', 11.6, 1.4, 0, Y - 2.4, C, { rTop: 13.4, seg: 48, noOcc: true, bottom: 6 });
            k.cyl('ufo', 13.4, 1.4, 0, Y + 1.2, C, { rTop: 8.5, seg: 48, noOcc: true });
            k.cyl('ufo', 8.5, 1.3, 0, Y + 2.6, C, { rTop: 6, seg: 48, noOcc: true });
            k.ball('glass', 5.2, 0, Y + 3.6, C, { noOcc: true });
            // LED belt out of 28 panels and an LED disc below
            for (let i = 0; i < 28; i++) {
                const a = i / 28 * Math.PI * 2, r = 13.5;
                k.screen(2 * r * Math.tan(Math.PI / 28), 2.2, Math.sin(a) * r, Y + 0.1, C + Math.cos(a) * r, { ry: a, uv: [(i / 28 + 0.5) % 1, 0.25, ((i / 28 + 0.5) % 1) + 1 / 28, 0.75], edge: 'tb', noOcc: true });
            }
            for (const [w, d, x, z] of [[15, 7.4, 0, 0], [10, 3.6, 0, 5.5], [10, 3.6, 0, -5.5]]) k.screen(w, d, x, Y - 2.6, C + z, { rx: Math.PI / 2, uv: [0.5 - w / 40, 0.5 - (z + d / 2) / 20, 0.5 + w / 40, 0.5 - (z - d / 2) / 20], noOcc: true });
        });
        // legs with feet
        const legs = [[-1, 0.62], [1, 0.62], [0, -1]];
        legs.forEach(([lx, lz]) => k.group(() => {
            const foot = [lx * 20, 0.4, C + lz * 17], top = [lx * 10.5, Y - 3.1, C + lz * 9.5];
            k.truss(foot, top, { size: 0.9, mat: 'claw', noOcc: true });
            k.cyl('claw', 1.7, 0.4, foot[0], 0, foot[2]);
        }));
        // rows: two half rings around the saucer, wings and a low truss
        const halfRing = (r, y) => {
            const n = 18, p = i => { const a = Math.PI * (1 - i / n); return [Math.cos(a) * r, y, C + Math.sin(a) * r]; };
            return Array.from({ length: n }, (_, i) => [p(i), p(i + 1)]);
        };
        k.group(() => halfRing(14.9, Y + 2.2).forEach(([a, b]) => k.truss(a, b, { size: 0.4, noOcc: true })));
        for (const a of span(6, 0.12, Math.PI - 0.12)) k.truss([Math.cos(a) * 12.9, Y + 2.2, C + Math.sin(a) * 12.9], [Math.cos(a) * 14.6, Y + 2.2, C + Math.sin(a) * 14.6], { size: 0.14, group: 'arm' });
        k.laserRows.push(makeLine(halfRing(14.9, Y + 2.2 + 0.2 + LASER_BOX[1] * LASER_SCALE / 2 + 0.01)));
        const w = k.wings(24, 41, 15.5, -14);
        const lv = [10.5, 5.5];
        for (const y of lv) for (const s of [-1, 1]) k.truss([s * 24.5, y, -14], [s * 40.5, y, -14]);
        k.lasersOn(...w);
        for (const y of lv) k.lasersOn([[-40, y, -14], [-25, y, -14]], [[25, y, -14], [40, y, -14]]);
        k.headsUnder([[-40, 15.5, -14], [-25, 15.5, -14]], [[25, 15.5, -14], [40, 15.5, -14]]);
        k.headsUnder([[-40, 10.5, -14], [-25, 10.5, -14]], [[25, 10.5, -14], [40, 10.5, -14]]);
        k.goal(-22, 22, 13.6, -39.4);
        k.screen(38, 11.5, 0, 6.6, -38.6);
        k.headsUnder([[-21, 13.6, -39.4], [21, 13.6, -39.4]]);
        k.barsUnder(both([26.8, 30.6, 34.4, 38.2]), 5.5, -14, 2.8);
        k.goal(-17.5, 17.5, 8, -5.2, { legs: [-17.25, 17.25] });
        k.blindersUnder(both([7, 13.5]), 8, -5.2, 2.4, 1.2);
        // two short rows of kinetic balls left and right of the stage
        const xs = both(span(7, 6.6, 15.4));
        k.goal(-16.6, 16.6, 11, -7.2);
        k.kineticUnder(xs.map(x => ({ x, z: -7.2 })), 10.75, { travel: 1.6, r: 0.5 });
        k.booth(1.3, C + 1.8);
        for (let i = 0; i < 12; i++) { const a = (i + 0.5) / 12 * Math.PI * 2; k.uplights.push({ x: Math.cos(a) * 7.8, y: 1.3, z: C + Math.sin(a) * 7.8, beamLen: 10 }); }
        k.tubesAt(both([4.2, 5.4, 6.4]).map(x => [x, C - 2]), 1.3, 3);
        k.flamesAt(both([4, 9]).map(x => [x, -9.3]));
    },
};
