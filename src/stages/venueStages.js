/**
 * src/stages/venueStages.js – themed stages, part 2: warehouse, cathedral,
 * beach and the roof of a skyscraper.
 */
import { span, both } from './StageKit.js';

export const VENUE_BUILDERS = {
    warehouse(k) {
        // 46 × 62 × 13 m factory hall with containers and a ceiling full of LED strips
        const H = 13, Z0 = -34;
        k.room(46, H, Z0, 28, 'brick');
        const zs = span(8, -30, 26);
        for (const z of zs) {
            k.box('steel', 45.8, 0.7, 0.5, 0, H - 0.36, z);
            for (const s of [-1, 1]) k.boxOn('steel', 0.6, H - 0.72, 0.6, s * 21.8, 0, z);
        }
        k.deck(24, 1.3, 11, 0, -26.5);
        k.screen(21, 7.4, 0, 6.2, -33.2);
        // container stacks left and right of the stage
        const cont = (mat, x, y, z, ry = 0) => k.boxOn(mat, 6.06, 2.55, 2.44, x, y, z, { ry });
        const cols = ['container1', 'container2', 'container3', 'container4'];
        for (const s of [-1, 1]) {
            for (let l = 0; l < 3; l++) for (let j = 0; j < 2; j++) cont(cols[(l * 2 + j + (s > 0 ? 1 : 0)) % 4], s * (17 - (l === 2 ? 0.8 : 0)), l * 2.56, -31 + j * 2.7);
            cont(cols[s > 0 ? 0 : 2], s * 17.6, 0, -22.4, s * 0.25);
            k.screen(5.4, 6, s * 17, 4.4, -26.6);
        }
        // four ceiling trusses on chains
        const T = [[10.6, -28.4], [10.2, -20.2], [9.8, -12.2], [9.4, -4.2]];
        for (const [y, z] of T) {
            k.truss([-20.5, y, z], [20.5, y, z]);
            for (const x of [-10.5, 10.5]) k.cyl('cable', 0.05, H - y - 0.27, x, y + 0.26, z, { seg: 6 });
            // lasers leave room for the chains
            k.lasersOn([[-20.2, y, z], [-11, y, z]], [[-10, y, z], [10, y, z]], [[11, y, z], [20.2, y, z]]);
            k.headsUnder([[-19.8, y, z], [19.8, y, z]]);
        }
        // LED strips between the roof beams, looking down
        for (let i = 0; i < 5; i++) for (const x of [-14, -7, 0, 7, 14]) {
            k.screen(1.1, 6.6, x, H - 0.5, (zs[i + 1] + zs[i + 2]) / 2, { rx: Math.PI / 2, noOcc: true, uv: [(x + 14) / 35, i / 5, (x + 14) / 35 + 0.08, (i + 1) / 5] });
        }
        k.truss([-20.5, 9.6, -16.2], [20.5, 9.6, -16.2]);
        for (const x of [-10.5, 10.5]) k.cyl('cable', 0.05, H - 9.87, x, 9.86, -16.2, { seg: 6 });
        k.barsUnder(span(8, -17.5, 17.5), 9.6, -16.2, 2.6);
        k.truss([-20.5, 9.8, -8.2], [20.5, 9.8, -8.2]);
        for (const x of [-10.5, 10.5]) k.cyl('cable', 0.05, H - 10.07, x, 10.06, -8.2, { seg: 6 });
        k.kineticUnder(span(18, -18, 18).map(x => ({ x, z: -8.2 })), 9.55, { travel: 1.2, r: 0.45 });
        k.blinderSize = { w: 1.6, h: 0.8 };
        k.blinders = both([7.6, 10.4]).map(x => ({ x, y: 1.0, z: -20.35, ry: 0 })); // on the front of the stage
        k.booth(1.3, -25);
        k.uplightRow(8, -10.5, 10.5, 1.3, -31.2, 7);
        k.tubesAt(both([4.6, 6, 7.4, 8.8]).map(x => [x, -27.6]), 1.3, 3);
        k.flamesAt(both([4, 9]).map(x => [x, -18.8]));
        k.speakers(-13.2, -18.6, { tops: 4 }); k.speakers(13.2, -18.6, { tops: 4 });
        k.crowd = { x0: -18.5, x1: 18.5, z0: -9, z1: 25, n: 180 };
    },

    cathedral(k) {
        // Gothic nave: piers, pointed ribs, stained glass made of LED
        const H = 26, W = 38, Z0 = -40;
        k.room(W, H, Z0, 30, 'stone');
        const zs = span(8, -34, 24.8), P = 13.2;
        zs.forEach((z, i) => {
            for (const s of [-1, 1]) {
                k.group(() => {
                    k.boxOn('stone', 2, 0.8, 2, s * P, 0, z);
                    k.cyl('stone', 0.8, 12.6, s * P, 0.8, z, { seg: 12 });
                    k.boxOn('stone', 2, 0.6, 2, s * P, 13.4, z);
                    // pointed rib from the pier up to the ridge
                    const pts = [[P, 14], [12, 17.6], [9.4, 20.8], [5.4, 23.3], [0.2, 25]];
                    for (let j = 0; j < 4; j++) k.truss([s * pts[j][0], pts[j][1], z], [s * pts[j + 1][0], pts[j + 1][1], z], { mat: 'stone', size: 0.7, noOcc: true });
                }, { group: `bay${i}` });
                // window between two piers, on the outer wall
                if (i < 7) {
                    const zm = (z + zs[i + 1]) / 2;
                    k.screen(4.4, 11, s * (W / 2 - 0.4), 8.4, zm, { ry: -s * Math.PI / 2, uv: [i / 8, 0, i / 8 + 0.16, 1] });
                }
            }
            if (i < 7) k.truss([0, 25.1, z + 0.36], [0, 25.1, zs[i + 1] - 0.36], { mat: 'stone', size: 0.5, noOcc: true });
        });
        // choir: rose window (turned LED squares) above three lancets
        k.group(() => {
            for (let i = 0; i < 6; i++) k.box('led', 8.6, 2.31, 0.3, 0, 17.2, -39, { rz: i * Math.PI / 6, kind: 'screen', uv: [0.2, 0.5 - 0.1, 0.8, 0.5 + 0.1] });
        });
        [-6.6, 0, 6.6].forEach((x, i) => k.screen(4.6, 9.6, x, 7, -39, { uv: [i / 3, 0, (i + 1) / 3, 1] }));
        k.deck(22, 1.4, 11, 0, -27.5);
        k.deck(8, 2, 4, 0, -35);
        // four trusses across the nave, hanging from the ribs
        const T = [[15.6, -29.8], [14.4, -21.4], [13.2, -13], [12, -4.6]];
        for (const [y, z] of T) {
            k.truss([-11.4, y, z], [11.4, y, z]);
            for (const s of [-1, 1]) k.cyl('cable', 0.05, 21.2 - y - 0.26, s * 8, y + 0.26, z, { seg: 6 });
            k.lasersOn([[-11.2, y, z], [-8.5, y, z]], [[-7.5, y, z], [7.5, y, z]], [[8.5, y, z], [11.2, y, z]]);
            k.headsUnder([[-10.8, y, z], [10.8, y, z]]);
        }
        const hang = (y, z) => { k.truss([-11.4, y, z], [11.4, y, z]); for (const s of [-1, 1]) k.cyl('cable', 0.05, 21 - y - 0.26, s * 8, y + 0.26, z, { seg: 6 }); };
        hang(12.6, -17.2);
        k.barsUnder(span(6, -9.5, 9.5), 12.6, -17.2, 2.6);
        // chandeliers: kinetic balls in two circles
        hang(14, -8.8);
        k.kineticUnder(span(14, -10.4, 10.4).map(x => ({ x, z: -8.8 })), 13.75, { travel: 2, r: 0.45 });
        k.blinderSize = { w: 1.6, h: 0.9 };
        k.blinders = both([4.6, 9]).map(x => ({ x, y: 1.0, z: -21.7, ry: 0 }));
        k.booth(1.4, -25, { w: 5.4, front: 'led' });
        k.uplightRow(8, -10, 10, 1.4, -32.2, 13);
        k.tubesAt(both([4.6, 6.2, 7.8, 9.4]).map(x => [x, -27.2]), 1.4, 3);
        k.flamesAt(both([3, 7]).map(x => [x, -20.4]));
        k.speakers(-10.2, -19.4, { tops: 4 }); k.speakers(10.2, -19.4, { tops: 4 });
        k.crowd = { x0: -11, x1: 11, z0: -8, z1: 26, n: 150 };
    },

    beach(k) {
        // wooden stage at the sea: thatched roof, LED surfboards, palms
        k.boxOn('wood', 30, 0.9, 13, 0, 0, -18.5, { kind: 'deck' });
        k.sheet('water', 420, 260, 0, 0.07, -162.5);
        const roof = (x, z, w, y, hr) => {
            k.group(() => {
                for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl('wood', 0.22, y - 0.9, x + sx * w * 0.42, 0.9, z + sz * w * 0.3, { seg: 8 });
                k.boxOn('wood', w, 0.3, w * 0.72, x, y, z);
                for (let i = 0; i < 4; i++) k.boxOn('thatch', w * (1.14 - i * 0.26), hr / 4, w * (0.86 - i * 0.2), x, y + 0.3 + i * hr / 4, z);
            });
        };
        roof(0, -17.6, 10.5, 7.2, 3);
        // LED surfboards: a wide wave behind the bar
        both([1.5, 4.5, 7.5, 10.5, 13.5, 16.5, 19.5]).forEach((x, i, l) => {
            const h = 9 + Math.sin(i / (l.length - 1) * Math.PI * 3) * 2.2;
            k.group(() => {
                const u0 = i / l.length, u1 = (i + 1) / l.length;
                k.screen(2.3, h * 0.62, x, 1 + h / 2, -26.6, { uv: [u0, 0.2, u1, 0.8] });
                [1, -1].forEach(s => {
                    k.screen(1.8, h * 0.11, x, 1 + h / 2 + s * h * 0.365, -26.6, { uv: [u0, s > 0 ? 0.8 : 0.1, u1, s > 0 ? 0.9 : 0.2] });
                    k.screen(1.1, h * 0.08, x, 1 + h / 2 + s * h * 0.46, -26.6, { uv: [u0, s > 0 ? 0.9 : 0, u1, s > 0 ? 1 : 0.1] });
                });
                k.boxOn('wood', 0.2, 1 + h * 0.6, 0.2, x, 0, -26.86);
            });
        });
        // big LED sun low over the sea
        k.group(() => {
            const R = 9;
            for (let i = 0; i < 8; i++) {
                const y0 = i * R / 8, w = 2 * Math.sqrt(R * R - (y0 + R / 16) ** 2);
                k.screen(w, R / 8 - 0.16, 0, 9.6 + y0 + R / 16, -30.5, { uv: [0.5 - w / 36, i / 8, 0.5 + w / 36, (i + 1) / 8], edge: 'lr' });
            }
            [-6, 0, 6].forEach(x => k.leg(x, -31, 10.4));
        });
        const palm = (x, z, h, lean) => k.group(() => {
            let px = x, y = 0;
            for (let i = 0; i < 6; i++) { k.cyl('bark', 0.34 - i * 0.03, h / 6 + 0.05, px, y, z, { seg: 8, rTop: 0.3 - i * 0.03 }); px += lean * (0.1 + i * 0.05); y += h / 6; }
            // leaves: three pieces each, rising first and then hanging down
            for (let i = 0; i < 9; i++) {
                const a = i / 9 * Math.PI * 2 + 0.2;
                for (const [len, w, r, dy, rz] of [[1.9, 0.75, 0.95, 0.3, 0.3], [1.9, 1.05, 2.7, 0.3, -0.3], [1.7, 0.6, 4.05, -0.65, -0.95]]) {
                    k.box('leaf', len, 0.1, w, px + Math.cos(a) * r, y + dy, z + Math.sin(a) * r, { ry: -a, rz, noOcc: true });
                }
            }
        });
        for (const s of [-1, 1]) {
            palm(s * 24.6, -22, 9, s * 0.8); palm(s * 45.5, -16, 10, s * 0.7);
            palm(s * 34, -26, 12.5, s * 0.5); palm(s * 48, -7, 7, s * 0.4);
        }
        // rig: two trusses in a V on each side and one across the bar
        const V = [], V2 = [];
        for (const s of [-1, 1]) {
            const a = [s * 17.5, 12.6, -21.5], b = [s * 42, 8.6, -10.5];
            k.truss(a, b, { noOcc: true });
            V.push(s < 0 ? [[-41.2, 8.85, -10.86], [-18.2, 12.6, -21.2]] : [[18.2, 12.6, -21.2], [41.2, 8.85, -10.86]]);
            k.leg(s * 17.2, -21.6, 12.2); k.leg(s * 42.3, -10.2, 8.2);
            k.truss([s * 21, 4.4, -11.5], [s * 40, 4.4, -11.5]);
            [21.4, 39.6].forEach(x => k.leg(s * x, -11.5, 4.15));
            V2.push(s < 0 ? [[-39.4, 4.4, -11.5], [-21.6, 4.4, -11.5]] : [[21.6, 4.4, -11.5], [39.4, 4.4, -11.5]]);
        }
        k.goal(-16.6, 16.6, 13.4, -23.8);
        k.goal(-16.6, 16.6, 11.8, -10.6);
        k.lasersOn(V[0], [[-16, 13.4, -23.8], [16, 13.4, -23.8]], V[1]);
        k.lasersOn([[-16, 11.8, -10.6], [16, 11.8, -10.6]]);
        k.lasersOn(...V2);
        k.goal(-15.6, 15.6, 8.6, -6.2);
        k.lasersOn([[-15, 8.6, -6.2], [15, 8.6, -6.2]]);
        k.headsUnder([[-15.4, 13.4, -23.8], [15.4, 13.4, -23.8]]);
        k.headsUnder([[-15.4, 11.8, -10.6], [15.4, 11.8, -10.6]]);
        k.headsUnder([[-15, 8.6, -6.2], [15, 8.6, -6.2]]);
        k.headsUnder([[-38.6, 4.4, -11.5], [-22.4, 4.4, -11.5]], [[22.4, 4.4, -11.5], [38.6, 4.4, -11.5]]);
        // festoon: kinetic lanterns between two poles, LED bars on the stage front
        k.goal(-19, 19, 10.2, -8.4);
        k.kineticUnder(span(18, -17, 17).map(x => ({ x, z: -8.4 })), 9.95, { travel: 1.3, r: 0.42 });
        k.barWidth = 2.6;
        k.bars = span(8, -13, 13).map(x => ({ x, y: 0.5, z: -11.74, ry: 0 }));
        k.blinderSize = { w: 1.4, h: 0.7 };
        k.blinders = both([17.2, 18.8]).map(x => ({ x, y: 1.3, z: -13, ry: 0 }));
        for (const s of [-1, 1]) k.boxOn('wood', 3.4, 0.9, 1, s * 18, 0, -13);
        // torches with a glowing tip
        for (const x of both([13.8, 22.6])) k.group(() => { k.cyl('wood', 0.09, 2.6, x, 0, -6 - (Math.abs(x) < 20 ? 1.6 : 0), { seg: 6 }); k.ball('fireglow', 0.26, x, 2.8, -6 - (Math.abs(x) < 20 ? 1.6 : 0)); });
        k.booth(0.9, -16.4, { w: 5.4 });
        k.uplightRow(8, -13.4, 13.4, 0.9, -24.2, 8);
        k.tubesAt(both([7.4, 9, 10.6, 12.2]).map(x => [x, -17]), 0.9, 3);
        k.flamesAt(both([9, 13]).map(x => [x, -13.4]), 0.9);
    },

    rooftop(k) {
        // party on a skyscraper: skyline all around, billboard, crane
        k.deck(26, 1.1, 12, 0, -18);
        // parapet and roof edge behind the stage
        for (const s of [-1, 1]) k.boxOn('concrete', 0.6, 1.3, 100, s * 51.6, 0, 12.3);
        k.boxOn('concrete', 103.8, 1.3, 0.6, 0, 0, -38.02);
        k.floor = { w: 104, d: 101, z: 12.2 };
        // billboard on a steel scaffold
        k.screen(24, 13, 0, 10.6, -27);
        for (const x of [-11, -4, 4, 11]) k.leg(x, -27.6, 17);
        k.group(() => { for (const y of [5, 10, 15]) k.box('steel', 22.6, 0.2, 0.2, 0, y, -28.1); });
        // stair houses with vertical neon signs
        for (const s of [-1, 1]) {
            k.boxOn('concrete', 9, 7, 8, s * 21.6, 0, -28);
            k.screen(3, 12, s * 21.6, 8, -23.7, { uv: s < 0 ? [0, 0, 0.15, 1] : [0.85, 0, 1, 1] });
            k.group(() => { // air conditioning
                k.boxOn('steel', 3, 1.6, 2.4, s * 35, 0, -30); k.cyl('dark', 0.9, 0.12, s * 35, 1.6, -30);
            });
        }
        // water tower
        k.group(() => {
            for (const [dx, dz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) k.boxOn('wood', 0.3, 5, 0.3, -36 + dx, 0, -21 + dz);
            k.cyl('wood', 2.6, 4.2, -36, 5, -21); k.cyl('roof', 2.9, 1.8, -36, 9.2, -21, { rTop: 0 });
        });
        // tower crane: its jib crosses the whole roof and carries the top laser row
        const cx = 33, cy = 23, cz = -21;
        k.group(() => {
            k.leg(cx, cz, cy - 0.6, 0, { size: 1.4 });
            k.box('crane', 2, 1.8, 2, cx, cy + 0.2, cz);
            k.truss([-33, cy, cz], [cx - 1, cy, cz], { mat: 'crane', size: 0.8 });
            k.truss([cx + 1, cy, cz], [cx + 10, cy, cz], { mat: 'crane', size: 0.8 });
            k.box('concrete', 2.4, 2.6, 1.6, cx + 9, cy - 1.7, cz);
            k.leg(cx, cz, cy + 6, cy + 1.1, { size: 0.6, mat: 'crane' });
        });
        k.lasersAt([[-32, cy + 0.63, cz], [30, cy + 0.63, cz]]);
        k.goal(-16, 16, 14.4, -13.2);
        k.headsUnder([[-32, cy - 0.15, cz], [31, cy - 0.15, cz]]);
        k.headsUnder([[-15, 14.4, -13.2], [15, 14.4, -13.2]]);
        k.lasersOn([[-15.4, 14.4, -13.2], [15.4, 14.4, -13.2]]);
        const w = k.wings(19, 42, 10, -13.2);
        k.lasersOn(...w);
        k.headsUnder([[-41, 10, -13.2], [-20, 10, -13.2]], [[20, 10, -13.2], [41, 10, -13.2]]);
        k.lasersOn(...[-1, 1].map(s => { k.truss([s * 19.5, 5, -13.2], [s * 41.5, 5, -13.2]); return s < 0 ? [[-41, 5, -13.2], [-20, 5, -13.2]] : [[20, 5, -13.2], [41, 5, -13.2]]; }));
        k.barsUnder(both([22, 27.4, 32.8, 38.2]), 5, -13.2, 3);
        k.goal(-14.4, 14.4, 8.4, -6.8);
        k.blindersUnder(both([4, 11]), 8.4, -6.8, 2.2, 1.1);
        k.goal(-15.4, 15.4, 13.2, -8.6);
        k.kineticUnder(span(16, -14, 14).map(x => ({ x, z: -8.6 })), 12.95, { travel: 2, r: 0.5 });
        k.booth(1.1, -15.6);
        k.uplightRow(8, -11.6, 11.6, 1.1, -23, 22);
        k.tubesAt(both([4.6, 6.2, 7.8, 9.4]).map(x => [x, -18.4]), 1.1);
        k.flamesAt(both([8, 12]).map(x => [x, -11]));
        k.speakers(-17.4, -6.4); k.speakers(17.4, -6.4);
        // skyline: far houses with lit windows, below and above the roof edge
        let seed = 7;
        const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
        for (let i = 0; i < 46; i++) {
            const a = Math.PI * (0.97 + 1.06 * (i / 45)), r = 82 + rnd() * 45;
            const w1 = 8 + rnd() * 10, h = 48 + rnd() * 40;
            k.boxOn('windows', w1, h, w1, Math.cos(a) * r, -45, -8 + Math.sin(a) * r, { kind: 'backdrop', noOcc: true });
        }
    },
};
