/**
 * src/stages/ledStages.js – the stages with big LED walls.
 */
import { span, both, makeLine, LASER_LIFT } from './StageKit.js';

/** Panels of a cube with edge s: four sides and the underside around a dark core. */
export function ledCube(k, s, x, y, z) {
    k.group(() => {
        const t = 0.3, i = s - 2 * t;
        k.box('dark', i, i, i, x, y, z);
        k.screen(s, s, x, y, z + s / 2 - t / 2, { edge: 'tblr' });
        k.screen(s, s, x, y, z - s / 2 + t / 2, { edge: 'tblr', ry: Math.PI });
        k.screen(i, s, x + s / 2 - t / 2, y, z, { edge: 'tblr', ry: Math.PI / 2 });
        k.screen(i, s, x - s / 2 + t / 2, y, z, { edge: 'tblr', ry: -Math.PI / 2 });
        k.screen(i, i, x, y - s / 2 + t / 2, z, { edge: 'tblr', rx: Math.PI / 2 });
    });
}

export const LED_BUILDERS = {
    ledwall(k) {
        k.deck(44, 1.5, 15, 0, -17.5);
        // curved wall, 56 m wide and 18 m high, out of 16 panels
        const R = 48, cz = 14, A = 0.62;
        k.curvedWall({ cz, r: R, a0: -A, a1: A, y: 11, h: 18, n: 16, back: true });
        // a truss follows the top edge of the wall and carries the first laser row
        const top = 20.3, pts = span(9, -A - 0.012, A + 0.012).map(a => [Math.sin(a) * R, top, cz - Math.cos(a) * R]);
        k.group(() => pts.slice(1).forEach((p, i) => k.truss(pts[i], p, { noOcc: true })));
        for (const s of [-1, 1]) k.leg(s * 28.75, -24.35, 20.04);
        k.laserRows.push(makeLine(pts.slice(1).map((p, i) => [pts[i], p].map(q => [q[0], top + LASER_LIFT, q[2]]))));
        k.goal(-25, 25, 17.4, -20);
        k.goal(-25, 25, 14, -13);
        k.lasersOn([[-24.6, 17.4, -20], [24.6, 17.4, -20]]);
        k.lasersOn([[-24.6, 14, -13], [24.6, 14, -13]]);
        k.headsUnder([[-24, 17.4, -20], [24, 17.4, -20]]);
        k.headsUnder([[-24, 14, -13], [24, 14, -13]]);
        // portrait side screens in their own frame, lasers on top
        const w = k.wings(28, 40, 19, -13);
        for (const s of [-1, 1]) k.screen(9.6, 15, s * 34, 10, -13, { ry: -s * Math.PI / 9 });
        k.lasersOn(...w);
        k.goal(-20, 20, 10.8, -7.6);
        k.barsUnder(span(8, -17.2, 17.2), 10.8, -7.6, 2.8);
        k.blindersUnder(both([4.914, 14.743]), 10.8, -7.6, 1.7, 1.1);
        k.goal(-23, 23, 18.4, -9.6);
        k.kineticUnder(span(20, -20, 20).map(x => ({ x, z: -9.6 })), 18.15);
        k.booth(1.5, -14, { w: 8 });
        k.uplightRow(10, -20, 20, 1.5, -23.6, 12);
        k.tubesAt(both([3, 5, 7, 9, 11]).map(x => [x, -17.6]), 1.5);
        k.flamesAt(both([6, 12, 18]).map(x => [x, -10.6]), 1.5);
        k.speakers(-25.6, -7.5); k.speakers(25.6, -7.5);
    },

    ledtunnel(k) {
        k.deck(18, 1.2, 13, 0, -20);
        k.screen(18, 9.5, 0, 6, -27.6);
        [-6, 6].forEach(x => k.leg(x, -28.1, 10.7));
        // six LED gates that open up towards the crowd; a truss hangs behind each top bar
        const bar = 1.3;
        const gate = i => ({ z: -25 + i * 3.7, w: 20 + i * 4.4, h: 11 + i * 1.7 });
        for (let i = 0; i < 6; i++) {
            const { z, w, h } = gate(i);
            k.group(() => {
                for (const s of [-1, 1]) k.screen(bar, h, s * w / 2, h / 2, z, { uv: s < 0 ? [0, 0, 0.12, 1] : [0.88, 0, 1, 1], edge: s < 0 ? 'r' : 'l' });
                k.screen(w + bar, bar, 0, h + bar / 2, z, { uv: [0, 0.8, 1, 1], edge: 't' });
            });
            const y = h + bar + 0.25, zt = z - 0.75;
            k.goal(-w / 2 - 0.6, w / 2 + 0.6, y, zt);
            k.headsUnder([[-w / 2 + 0.6, y, zt], [w / 2 - 0.6, y, zt]]);
        }
        const f = gate(5), fy = f.h + bar + 0.25, fz = f.z - 0.75;
        k.lasersOn([[-f.w / 2 - 0.4, fy, fz], [f.w / 2 + 0.4, fy, fz]]);
        // wings with three laser levels frame the tunnel
        const hi = k.wings(25, 42, 16, -10);
        for (const y of [11, 6]) for (const s of [-1, 1]) k.truss([s * 25.5, y, -10], [s * 41.5, y, -10]);
        k.lasersOn(...hi);
        k.lasersOn([[-41, 11, -10], [-26, 11, -10]], [[26, 11, -10], [41, 11, -10]]);
        k.lasersOn([[-41, 6, -10], [-26, 6, -10]], [[26, 6, -10], [41, 6, -10]]);
        k.barsUnder(both([28, 32, 36, 40]).map(x => x * 0.98), 16, -10, 2.6);
        k.blindersUnder(both([30, 37]), 11, -10, 2.4, 1.1);
        // kinetic balls hang as two lanes through the tunnel, held by the gates
        const ly = gate(1).h - 0.6, pts = [];
        for (const s of [-1, 1]) {
            k.truss([s * 7.2, ly, gate(1).z + 0.4], [s * 7.2, ly, gate(5).z - 1.3]);
            for (let i = 2; i < 5; i++) k.cyl('cable', 0.04, gate(i).h - ly - 0.25, s * 7.2, ly + 0.25, gate(i).z, { seg: 6 });
            for (const z of span(9, gate(1).z + 1.2, gate(5).z - 2)) pts.push({ x: s * 7.2, z });
        }
        k.kineticUnder(pts, ly - 0.25, { travel: 1.6, r: 0.45 });
        k.booth(1.2, -17);
        k.uplightRow(8, -8, 8, 1.2, -26, 10);
        k.tubesAt(both([4.4, 5.6, 6.8, 8]).map(x => [x, -19]), 1.2, 3);
        k.flamesAt(both([9.8, 13.4]).map(x => [x, -11.8]));
        k.speakers(-23.4, -5.6, { tops: 4 }); k.speakers(23.4, -5.6, { tops: 4 });
    },

    ledcube(k) {
        k.deck(32, 1.4, 12, 0, -19.4);
        k.screen(46, 12, 0, 7.6, -28);
        [-20, -7, 7, 20].forEach(x => k.leg(x, -28.5, 13.6));
        k.goal(-24, 24, 17.5, -26.2);
        // square truss frame that carries the cube
        const y = 18, x1 = 10, zb = -13, zf = -2.2;
        k.truss([-x1, y, zb], [x1, y, zb]); k.truss([-x1, y, zf], [x1, y, zf]);
        for (const s of [-1, 1]) {
            k.truss([s * (x1 - 0.25), y, zb + 0.25], [s * (x1 - 0.25), y, zf - 0.25]);
            k.leg(s * (x1 - 0.25), zf, y - 0.25); k.leg(s * (x1 - 0.25), zb, y - 0.25);
            k.truss([s * 2.5, y, zb + 0.25], [s * 2.5, y, zf - 0.25]);
            for (const z of [-10, -5.2]) k.cyl('cable', 0.05, y - 0.25 - 14.1, s * 2.5, 14.1, z, { seg: 6 });
        }
        ledCube(k, 7, 0, 10.6, -7.6);
        // a small cube on each side
        const side = k.wings(14, 22, 15.5, -8);
        for (const s of [-1, 1]) {
            ledCube(k, 3.6, s * 18, 9.5, -8);
            k.cyl('cable', 0.05, 15.25 - 11.3, s * 18, 11.3, -8, { seg: 6 });
        }
        const w = k.wings(26, 40, 12, -12);
        for (const s of [-1, 1]) k.truss([s * 26.5, 6.5, -12], [s * 39.5, 6.5, -12]);
        k.lasersOn([[-23.6, 17.5, -26.2], [23.6, 17.5, -26.2]]);
        k.lasersOn(side[0], [[-9.4, y, zb], [9.4, y, zb]], side[1]);
        k.lasersOn(...w);
        k.lasersOn([[-39, 6.5, -12], [-27, 6.5, -12]], [[27, 6.5, -12], [39, 6.5, -12]]);
        k.headsUnder([[-23, 17.5, -26.2], [23, 17.5, -26.2]]);
        k.headsUnder([[-9, y, zb], [9, y, zb]]);
        k.headsUnder([[-39, 12, -12], [-27, 12, -12]], [[27, 12, -12], [39, 12, -12]]);
        k.headsUnder([[-21, 15.5, -8], [-18.6, 15.5, -8]], [[18.6, 15.5, -8], [21, 15.5, -8]]);
        k.barsUnder(both([2, 5.8]), y, zf, 2.6);
        k.blinderSize = { w: 2.4, h: 1.1 };
        k.blindersUnder(both([29.5, 36.5]), 6.5, -12, 2.4, 1.1);
        const pts = [];
        for (const s of [-1, 1]) for (const z of span(7, -11.4, -3.6)) pts.push({ x: s * (x1 - 0.25), z });
        k.kineticUnder(pts, y - 0.25, { travel: 2.6, r: 0.5 });
        k.booth(1.4, -15.6);
        k.uplightRow(10, -14.5, 14.5, 1.4, -24.4, 14);
        k.tubesAt(both([4, 5.6, 7.2, 8.8]).map(x => [x, -19.4]), 1.4);
        k.flamesAt(both([12, 15]).map(x => [x, -14.2]), 1.4);
        k.speakers(-24, -7.4); k.speakers(24, -7.4);
    },

    ledpillars(k) {
        k.deck(54, 1.6, 15, 0, -18.7);
        // seven LED columns in a V on the deck
        for (let i = -3; i <= 3; i++) {
            const h = 19 - Math.abs(i) * 1.6;
            k.screen(3.2, h, i * 7.2, 1.6 + h / 2, -25 + Math.abs(i) * 1.1, { ry: -i * 0.1, uv: [(i + 3) / 7, 0, (i + 4) / 7, 1], edge: 'tlr' });
        }
        // LED banner on two masts across the top
        k.screen(54, 3.4, 0, 23.6, -27.2, { uv: [0, 0.35, 1, 0.65] });
        for (const s of [-1, 1]) k.leg(s * 20, -27.7, 25.2);
        k.goal(-28.5, 28.5, 20.4, -20);
        k.goal(-28.5, 28.5, 16.6, -13.4);
        k.lasersOn([[-28, 20.4, -20], [28, 20.4, -20]]);
        k.lasersOn([[-28, 16.6, -13.4], [28, 16.6, -13.4]]);
        k.headsUnder([[-27.4, 20.4, -20], [27.4, 20.4, -20]]);
        k.headsUnder([[-27.4, 16.6, -13.4], [27.4, 16.6, -13.4]]);
        // IMAG screens left and right in a frame, lasers above and below
        const w = k.wings(31, 47, 14.4, -13);
        for (const s of [-1, 1]) {
            k.screen(14, 7.8, s * 39, 9.4, -12, { ry: -s * 0.12 });
            k.truss([s * 31.5, 4.4, -13], [s * 46.5, 4.4, -13]);
        }
        k.lasersOn(...w);
        k.lasersOn([[-46, 4.4, -13], [-32, 4.4, -13]], [[32, 4.4, -13], [46, 4.4, -13]]);
        k.goal(-24, 24, 11.4, -7.8);
        k.barsUnder(span(8, -21, 21), 11.4, -7.8, 3.4);
        k.blindersUnder(both([6, 18]), 11.4, -7.8, 2.2, 1.2);
        k.goal(-27, 27, 19.6, -10);
        k.kineticUnder(span(20, -24, 24).map(x => ({ x, z: -10 })), 19.35, { travel: 3 });
        k.booth(1.6, -15.5, { w: 7 });
        k.uplightRow(8, -24.5, 24.5, 1.6, -21, 26);
        k.tubesAt(both([4.6, 6.4, 8.2, 10, 11.8]).map(x => [x, -17.6]), 1.6);
        k.flamesAt(both([12, 18, 24]).map(x => [x, -12]), 1.6);
        k.speakers(-29.2, -8, { subs: 3, tops: 7 }); k.speakers(29.2, -8, { subs: 3, tops: 7 });
    },

    ledpyramid(k) {
        k.deck(38, 1.4, 14, 0, -17.4);
        // the pyramid: nine LED steps, each one shorter
        k.group(() => {
            for (let i = 0; i < 9; i++) {
                const w = 34 - i * 3.8;
                k.screen(w, 2.1, 0, 1.4 + 1.1 + i * 2.2, -26 - i * 0.32, { uv: [0.5 - w / 68, i / 9, 0.5 + w / 68, (i + 1) / 9], edge: 'tlr' });
            }
            k.box('dark', 0.5, 19, 0.5, 0, 9.5, -29.4);
        });
        // two truss pyramids around it carry lasers on their slopes
        const slope = (x0, z, y1) => {
            const y0 = 0.35, dir = 0.886, xt = 0.45;
            const yt = y0 + (x0 - xt) / dir;
            const seg = [];
            k.group(() => {
                for (const s of [-1, 1]) k.truss([s * x0, y0, z], [s * xt, yt, z], { noOcc: true });
                k.box('truss', 1.5, 0.5, 0.5, 0, yt + 0.12, z, { kind: 'truss', noOcc: true });
            });
            const n = [0.75, 0.6641], o = LASER_LIFT + 0.05; // normal of the slope
            const p = (s, t) => [s * (x0 + (xt - x0) * t + n[0] * o), y0 + (yt - y0) * t + n[1] * o, z];
            seg.push([p(-1, 0.06), p(-1, y1)], [p(1, y1), p(1, 0.06)]);
            return seg;
        };
        k.laserRows.push(makeLine(slope(23.4, -27.4, 0.97)));
        k.laserRows.push(makeLine(slope(27.4, -21.2, 0.97)));
        const w = k.wings(30, 44, 12, -13);
        for (const s of [-1, 1]) {
            k.truss([s * 30.5, 6, -13], [s * 43.5, 6, -13]);
            k.screen(8, 13, s * 25, 8, -12, { ry: -s * Math.PI / 10 });
            k.leg(s * 25, -13.2, 14.5);
        }
        k.lasersOn(...w);
        k.lasersOn([[-43, 6, -13], [-31, 6, -13]], [[31, 6, -13], [43, 6, -13]]);
        k.goal(-20, 20, 18.6, -14.6);
        k.goal(-20, 20, 15.2, -9.6);
        k.headsUnder([[-19, 18.6, -14.6], [19, 18.6, -14.6]]);
        k.headsUnder([[-19, 15.2, -9.6], [19, 15.2, -9.6]]);
        k.headsUnder([[-43, 12, -13], [-31, 12, -13]], [[31, 12, -13], [43, 12, -13]]);
        k.barsUnder(both([32.6, 37, 41.4]), 6, -13, 2.6);
        k.goal(-18, 18, 8.8, -6.6);
        k.blindersUnder(both([6, 12]), 8.8, -6.6, 2.4, 1.2);
        // kinetic balls in the shape of a Λ would hide the pyramid: two short rows left and right
        const pts = both(span(9, 7.4, 16.6)).map(x => ({ x, z: -7.9 }));
        k.goal(-18.6, 18.6, 17.4, -7.9);
        k.kineticUnder(pts, 17.15, { travel: 2.2, r: 0.5 });
        k.booth(1.4, -13);
        k.uplightRow(10, -17, 17, 1.4, -23.4, 8);
        k.tubesAt(both([4, 5.6, 7.2, 8.8]).map(x => [x, -17]), 1.4);
        k.flamesAt(both([10, 15]).map(x => [x, -11.4]), 1.4);
    },
};
