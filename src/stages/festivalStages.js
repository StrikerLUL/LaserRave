/**
 * src/stages/festivalStages.js – festival main stage with an LED sunburst,
 * concert hall with balconies, big club with an LED ceiling and a clearing in
 * the woods at night.
 */
import { span, both } from './StageKit.js';

export const FESTIVAL_BUILDERS = {
    festival(k) {
        // 88 m main stage: LED blades fan out behind the wall like the rays of a sun
        k.deck(39, 1.4, 13, 0, -16.6);
        k.screen(17, 9.4, 0, 7, -26.4);
        [-6.5, 0, 6.5].forEach(x => k.leg(x, -26.9, 11.7));
        const cy = 5, n = 13;
        k.group(() => {
            for (let i = 0; i < n; i++) {
                const a = Math.PI * (0.06 + 0.88 * i / (n - 1)), long = i % 2 ? 8 : 11.4, r = 12.6 + long / 2;
                k.box('led', long, 1.7, 0.3, Math.cos(a) * r, cy + Math.sin(a) * r, -28.6, {
                    rz: a, kind: 'screen', uv: [0.5 + Math.cos(a) * 0.3, Math.max(0, Math.sin(a) * 0.55), 0.5 + Math.cos(a) * 0.3 + 0.2, Math.max(0, Math.sin(a) * 0.55) + 0.25],
                });
            }
        }, { join: true });
        // the ring that carries the blades, on masts
        k.arch({ cx: 0, cy, r: 12.2, a0: 0, a1: Math.PI, n: 20 }, ([x, y], len, rz) => k.box('truss', len, 0.7, 0.7, x, y, -29.4, { rz, kind: 'truss' }));
        for (const x of [-12.2, 12.2]) k.leg(x, -30.2, cy + 0.2, 0, { size: 0.7 });
        for (const s of [-1, 1]) {
            // LED steps down to the sides
            [[25.4, 14.5], [31.4, 11], [37.4, 7.5]].forEach(([x, h], i) => {
                k.screen(5, h, s * x, 1.2 + h / 2, -23, { uv: s < 0 ? [0.3 - i * 0.14, 0, 0.42 - i * 0.14, 1] : [0.58 + i * 0.14, 0, 0.7 + i * 0.14, 1] });
                k.boxOn('dark', 5.4, 1.2, 1.2, s * x, 0, -23);
                k.leg(s * x, -23.5, h + 0.8, 1.2);
            });
            // towers for the sound left and right of the crowd
            k.group(() => { k.leg(s * 47, -9, 13, 0, { size: 1.6 }); k.box('dark', 4, 0.5, 3, s * 47, 13.26, -9); });
        }
        k.goal(-20.4, 20.4, 18.4, -21.6);
        k.goal(-20.4, 20.4, 15.8, -15.8);
        k.goal(-20.4, 20.4, 13.2, -10);
        const w = k.wings(23, 43, 10, -14.6);
        k.lasersOn([[-20, 18.4, -21.6], [20, 18.4, -21.6]]);
        k.lasersOn([[-20, 15.8, -15.8], [20, 15.8, -15.8]]);
        k.lasersOn([[-20, 13.2, -10], [20, 13.2, -10]]);
        k.lasersOn(...w);
        k.headsUnder([[-19.4, 18.4, -21.6], [19.4, 18.4, -21.6]]);
        k.headsUnder([[-19.4, 15.8, -15.8], [19.4, 15.8, -15.8]]);
        k.headsUnder([[-19.4, 13.2, -10], [19.4, 13.2, -10]]);
        k.headsUnder([[-42, 10, -14.6], [-24, 10, -14.6]], [[24, 10, -14.6], [42, 10, -14.6]]);
        k.goal(-17, 17, 11.2, -7.6);
        k.barsUnder(span(8, -14.4, 14.4), 11.2, -7.6, 2);
        k.blindersUnder(both([8.23, 12.34]), 11.2, -7.6, 1.6, 1);
        k.goal(-20.4, 20.4, 17.4, -12.8);
        k.kineticUnder(span(18, -17, 17).map(x => ({ x, z: -12.8 })), 17.15, { travel: 1.2 });
        k.booth(1.4, -15.6, { w: 7 });
        k.uplightRow(10, -18.4, 18.4, 1.4, -22.6, 26);
        k.tubesAt(both([4.6, 6.4, 8.2, 10, 11.8]).map(x => [x, -19.4]), 1.4);
        k.flamesAt(both([4, 8, 12, 16]).map(x => [x, -8.9]));
        k.speakers(-27, -9); k.speakers(27, -9);
    },

    concerthall(k) {
        // 50 × 66 × 18 m hall: two balconies with LED parapets, screens beside the stage
        const H = 18, Z0 = -36;
        k.room(50, H, Z0, 30, 'concrete');
        k.deck(28, 1.5, 12, 0, -28);
        k.screen(25, 9.6, 0, 7.4, -35.2);
        for (const s of [-1, 1]) {
            k.screen(8, 5, s * 19.6, 10.6, -34.6, { uv: [0.25, 0.2, 0.75, 0.8] });
            // stage portal
            k.boxOn('dark', 1.2, 15.4, 1.6, s * 15.6, 0, -33.4);
            for (const [i, y] of [4.6, 9.8].entries()) {
                k.group(() => {
                    k.box('concrete', 5, 0.5, 46, s * 22.4, y, 5);
                    k.box('led', 46, 0.8, 0.3, s * 19.74, y + 0.35, 5, { ry: -s * Math.PI / 2, kind: 'screen', uv: s < 0 ? [0, 0.1 + i * 0.4, 1, 0.3 + i * 0.4] : [1, 0.1 + i * 0.4, 0, 0.3 + i * 0.4] });
                    for (const z of span(5, -16, 26)) k.boxOn('concrete', 0.8, y - 0.25 - (i ? 4.85 : 0), 0.8, s * 23.6, i ? 4.85 : 0, z);
                });
            }
        }
        // acoustic sails under the ceiling
        for (const z of span(4, -6, 24)) k.box('wood', 26, 0.2, 5.4, 0, 16.6, z, { rx: 0.14, noOcc: true });
        const T = [[13.8, -31], [13, -24.6], [12.2, -18.2], [11.4, -11.8]];
        for (const [y, z] of T) {
            k.truss([-14.6, y, z], [14.6, y, z]);
            for (const s of [-1, 1]) k.cyl('cable', 0.05, H - y - 0.27, s * 9, y + 0.26, z, { seg: 6 });
            k.lasersOn([[-14.4, y, z], [-9.5, y, z]], [[-8.5, y, z], [8.5, y, z]], [[9.5, y, z], [14.4, y, z]]);
            k.headsUnder([[-14, y, z], [14, y, z]]);
        }
        const hang = (y, z) => { k.truss([-14.6, y, z], [14.6, y, z]); for (const s of [-1, 1]) k.cyl('cable', 0.05, H - y - 0.27, s * 9, y + 0.26, z, { seg: 6 }); };
        hang(11.6, -21.4);
        k.barsUnder(span(7, -12, 12), 11.6, -21.4, 2.6);
        hang(12.6, -15);
        k.kineticUnder(span(16, -13.4, 13.4).map(x => ({ x, z: -15 })), 12.35, { travel: 1.8, r: 0.45 });
        k.blinderSize = { w: 1.8, h: 0.9 };
        k.blinders = both([4.4, 10.4]).map(x => ({ x, y: 0.95, z: -21.7, ry: 0 })); // on the front of the stage
        k.booth(1.5, -26.6, { w: 6 });
        k.uplightRow(8, -12, 12, 1.5, -32.8, 11);
        k.tubesAt(both([5, 6.6, 8.2, 9.8]).map(x => [x, -28.6]), 1.5, 3);
        k.flamesAt(both([3.4, 8]).map(x => [x, -20.4]));
        k.speakers(-13.2, -19.8, { tops: 5 }); k.speakers(13.2, -19.8, { tops: 5 });
        k.crowd = { x0: -17, x1: 17, z0: -12, z1: 27, n: 190 };
    },

    nightclub(k) {
        // 30 × 40 × 8 m club: LED ceiling, LED bow behind the DJ, neon columns, bar at the side
        const H = 8, Z0 = -26;
        k.room(30, H, Z0, 14, 'dark');
        k.deck(13, 1, 5.4, 0, -21.4);
        k.curvedWall({ cz: -15.4, r: 9.6, a0: -0.78, a1: 0.78, y: 4.4, h: 5.4, n: 9, back: true });
        // ceiling: panels look down on the dance floor, trusses hang in the gaps
        const rows = [-14.4, -9.6, -4.8, 0, 4.8, 9.6];
        rows.forEach((z, i) => span(5, -9.6, 9.6).forEach((x, j) => {
            k.screen(4.2, 3, x, H - 0.2, z, { rx: Math.PI / 2, noOcc: true, uv: [j / 5, i / 6, (j + 0.85) / 5, (i + 0.85) / 6] });
        }));
        // mirrored columns with a glowing edge
        for (const s of [-1, 1]) for (const z of [-15.6, -8.4, -1.2, 6]) k.group(() => {
            k.boxOn('steel', 0.9, H - 0.02, 0.9, s * 12.4, 0, z);
            for (const e of [-1, 1]) k.box('neon', 0.08, H - 1, 0.08, s * 12.4 - s * 0.47, H / 2, z + e * 0.4);
        });
        const T = [[6.5, -19.2], [6.3, -12], [6.1, -7.2], [5.9, -2.4]];
        for (const [y, z] of T) {
            k.truss([-11.4, y, z], [11.4, y, z]);
            for (const s of [-1, 1]) k.cyl('cable', 0.04, H - y - 0.27, s * 6, y + 0.26, z, { seg: 6 });
            k.lasersOn([[-11.2, y, z], [-6.5, y, z]], [[-5.5, y, z], [5.5, y, z]], [[6.5, y, z], [11.2, y, z]]);
            k.headsUnder([[-11, y, z], [11, y, z]]);
        }
        const hang = (y, z) => { k.truss([-11.4, y, z], [11.4, y, z]); for (const s of [-1, 1]) k.cyl('cable', 0.04, H - y - 0.27, s * 6, y + 0.26, z, { seg: 6 }); };
        hang(6, -16.9);
        k.barsUnder(span(7, -9.6, 9.6), 6, -16.9, 2);
        hang(6.2, -14.4);
        k.kineticUnder(span(16, -10.5, 10.5).map(x => ({ x, z: -14.4 })), 5.95, { travel: 0.5, r: 0.26 });
        // bar with bottles of light along the right wall
        k.group(() => {
            k.boxOn('wood', 1, 1.15, 13, 13.9 - 0.4, 0, -8.6);
        });
        k.blinderSize = { w: 1.2, h: 0.6 };
        k.blinders = both([2.6, 5.2]).map(x => ({ x, y: 0.62, z: -18.4, ry: 0 }));
        k.booth(1, -20.6, { w: 4.8, d: 1.4 });
        k.uplightRow(6, -5.4, 5.4, 1, -23.4, 6);
        k.tubesAt(both([3.9, 4.7, 5.5]).map(x => [x, -21]), 1, 2.4);
        k.flamesAt(both([2.6, 6.8]).map(x => [x, -16.8]));
        k.flameHeight = 3.4;
        k.speakers(-8.6, -19.8, { subs: 2, tops: 3 }); k.speakers(8.6, -19.8, { subs: 2, tops: 3 });
        k.crowd = { x0: -11, x1: 11, z0: -11, z1: 12, n: 130 };
    },

    forest(k) {
        // clearing in the woods at night: LED moon between the trees, lanterns, mushrooms
        k.boxOn('wood', 28, 1, 12, 0, 0, -18, { kind: 'deck' });
        k.group(() => {
            const R = 7.6, n = 12;
            for (let i = 0; i < n; i++) {
                const y = -R + (i + 0.5) * 2 * R / n, w = 2 * Math.sqrt(R * R - y * y);
                k.screen(w, 2 * R / n, 0, 10.4 + y, -26.6, { uv: [0.5 - w / 34, i / n, 0.5 + w / 34, (i + 1) / n], edge: 'lr' });
            }
            for (const x of [-4, 0, 4]) k.leg(x, -27.1, 14, 0, { mat: 'wood' });
        });
        // LED leaves left and right of the moon
        for (const s of [-1, 1]) [[11.4, 8.2, 0.24], [15.2, 6.6, 0.42]].forEach(([x, h, tilt], i) => k.group(() => {
            k.screen(2.2, h, s * x, 1.4 + h / 2, -25.8, { rz: -s * tilt, uv: s < 0 ? [0.1 - i * 0.05, 0, 0.2, 1] : [0.8, 0, 0.9 + i * 0.05, 1] });
            k.boxOn('wood', 0.3, 2.4, 0.3, s * (x - tilt * h * 0.42), 0, -26.2);
        }, { join: true }));
        let seed = 11;
        const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
        const pine = (x, z, h) => k.group(() => {
            k.cyl('bark', 0.42, h * 0.34, x, 0, z, { seg: 8, rTop: 0.34 });
            for (let i = 0; i < 4; i++) k.cyl('leaf', h * (0.21 - i * 0.04), h * 0.3, x, h * (0.24 + i * 0.17), z, { seg: 9, rTop: h * 0.02, noOcc: true });
        });
        for (const s of [-1, 1]) {
            [[25, -31, 17], [33, -27, 20], [41.5, -31, 23], [48, -22, 18], [53.5, -10, 16], [17.4, -36, 21]].forEach(([x, z, h]) => pine(s * x, z, h + rnd() * 3));
            // mushrooms with a glowing cap
            [[29.6, -9.4, 3.4], [34.4, -7.6, 2.2], [26.4, -7.4, 1.5]].forEach(([x, z, h]) => k.group(() => {
                k.cyl('stone', h * 0.13, h, s * x, 0, z, { seg: 12 });
                k.cyl('neon', h * 0.56, h * 0.06, s * x, h, z, { seg: 20 });
                k.cyl('container1', h * 0.6, h * 0.34, s * x, h * 1.06, z, { seg: 20, rTop: h * 0.14 });
            }));
        }
        [-8.6, 8.6, 0].forEach((x, i) => pine(x, i === 2 ? -48 : -39, 22 + i * 2));
        // second row of trees far behind, only a dark edge
        for (let i = 0; i < 22; i++) {
            const a = Math.PI * (1.02 + 0.96 * i / 21), r = 74 + rnd() * 16, h = 20 + rnd() * 14;
            k.cyl('leaf', h * 0.2, h, Math.cos(a) * r, 0, -4 + Math.sin(a) * r, { seg: 7, rTop: 0.2, kind: 'backdrop', noOcc: true });
        }
        k.goal(-15.4, 15.4, 19.2, -23.2);
        k.goal(-15.4, 15.4, 14.6, -13);
        k.goal(-15.4, 15.4, 11.4, -8.8);
        const w = k.wings(18.6, 40, 8.6, -14.4);
        k.lasersOn([[-15, 19.2, -23.2], [15, 19.2, -23.2]]);
        k.lasersOn([[-15, 14.6, -13], [15, 14.6, -13]]);
        k.lasersOn([[-15, 11.4, -8.8], [15, 11.4, -8.8]]);
        k.lasersOn(...w);
        k.headsUnder([[-14.6, 19.2, -23.2], [14.6, 19.2, -23.2]]);
        k.headsUnder([[-14.6, 14.6, -13], [14.6, 14.6, -13]]);
        k.headsUnder([[-14.6, 11.4, -8.8], [14.6, 11.4, -8.8]]);
        k.headsUnder([[-39, 8.6, -14.4], [-19.6, 8.6, -14.4]], [[19.6, 8.6, -14.4], [39, 8.6, -14.4]]);
        // chain of lanterns over the stage
        k.goal(-17.4, 17.4, 12.8, -10.8);
        k.kineticUnder(span(16, -15.6, 15.6).map(x => ({ x, z: -10.8 })), 12.55, { travel: 1.4, r: 0.44 });
        k.goal(-14, 14, 8.2, -6.6);
        k.barsUnder(span(6, -10.8, 10.8), 8.2, -6.6, 2);
        k.blindersUnder(both([4.32, 8.64]), 8.2, -6.6, 1.5, 0.9);
        for (const x of both([19.8, 23.4])) k.group(() => { k.cyl('wood', 0.09, 2.4, x, 0, -7.6, { seg: 6 }); k.ball('fireglow', 0.24, x, 2.6, -7.6); });
        k.booth(1, -16.4, { w: 5.4 });
        k.uplightRow(8, -12.4, 12.4, 1, -22.6, 20);
        k.tubesAt(both([4.4, 6, 7.6, 9.2]).map(x => [x, -18.6]), 1, 3.2);
        k.flamesAt(both([5, 10]).map(x => [x, -10.2]));
        k.speakers(-17, -7.2, { tops: 4 }); k.speakers(17, -7.2, { tops: 4 });
    },
};
