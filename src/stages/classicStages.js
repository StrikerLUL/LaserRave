/**
 * src/stages/classicStages.js – the first four locations: open-air festival,
 * Berghain bunker, arena in the round and the basement club.
 */
import { span, both } from './StageKit.js';
import { yawTowards } from './StageRig.js';

export const CLASSIC_BUILDERS = {
    openair(k) {
        k.deck(36, 1.2, 14, 0, -17);
        // main wall behind the deck, held by three masts
        k.screen(26, 13, 0, 8, -25.6);
        [-9, 0, 9].forEach(x => k.leg(x, -26.1, 14.5));
        k.goal(-19.5, 19.5, 17.5, -23);
        k.goal(-19.5, 19.5, 15.8, -17.5);
        k.goal(-19.5, 19.5, 14, -12);
        // 20 m towers with a portrait LED banner in front
        for (const s of [-1, 1]) {
            k.leg(s * 20, -8.2, 20, 0, { size: 2 });
            k.screen(7, 15, s * 20, 10.5, -6.05, { ry: -s * Math.PI / 12 });
        }
        const w = k.wings(25, 40, 9, -13);
        k.lasersOn([[-19, 17.5, -23], [19, 17.5, -23]]);
        k.lasersOn([[-19, 15.8, -17.5], [19, 15.8, -17.5]]);
        k.lasersOn([[-19, 14, -12], [19, 14, -12]]);
        k.lasersOn(...w);
        k.headsUnder([[-18.6, 17.5, -23], [18.6, 17.5, -23]]);
        k.headsUnder([[-18.6, 15.8, -17.5], [18.6, 15.8, -17.5]]);
        k.headsUnder([[-18.6, 14, -12], [18.6, 14, -12]]);
        k.headsUnder([[-39, 9, -13], [-26, 9, -13]], [[26, 9, -13], [39, 9, -13]]);
        // front truss with LED bars and blinders, kinetic balls behind it
        k.goal(-16, 16, 12, -7.8);
        k.barsUnder(span(8, -13.6, 13.6), 12, -7.8, 2);
        k.blindersUnder(both([7.77, 11.66]), 12, -7.8, 1.6, 1);
        k.goal(-18, 18, 18.6, -9.7);
        k.kineticUnder(span(18, -16, 16).map(x => ({ x, z: -9.7 })), 18.35);
        k.booth(1.2, -15);
        k.uplightRow(10, -16, 16, 1.2, -22.2, 28);
        k.tubesAt(both([2.6, 4.2, 5.8, 7.4, 9]).map(x => [x, -19.6]), 1.2);
        k.flamesAt(both([5, 10, 15]).map(x => [x, -9.2]));
        k.speakers(-28, -8); k.speakers(28, -8);
    },

    berghain(k) {
        // 30 × 40 × 5 m concrete bunker, steel beams under the ceiling
        k.room(30, 5, -30, 10, 'concrete');
        const beamZ = span(8, -28, 7);
        beamZ.forEach(z => k.box('steel', 29.9, 0.4, 0.4, 0, 4.78, z));
        // two rows of concrete columns carry the beams
        for (const z of beamZ) for (const s of [-1, 1]) k.boxOn('concrete', 0.9, 4.56, 0.9, s * 12.2, 0, z);
        // raised DJ corner with a wall of speakers behind it
        k.deck(9, 0.5, 5, 0, -15.5);
        for (const s of [-1, 1]) k.speakers(s * 7.4, -16, { subs: 2, tops: 2 });
        k.booth(0.5, -15, { w: 4.6, d: 1.4, h: 1, front: 'dark' });
        k.fixed = {
            headScale: 0.55, laserScale: 0.7,
            heads: beamZ.slice(2, 8).map((z, i) => ({ x: i % 2 ? 1.5 : -1.5, y: 4.57 - 0.8 * 0.55, z })),
            lasers: [[-6, beamZ[3]], [6, beamZ[3]], [-6, beamZ[5]], [6, beamZ[5]]].map(([x, z]) => ({ x, y: 4.38, z })),
        };
        k.barWidth = 1.8;
        k.bars = span(6, -9.5, 9.5).map(x => ({ x, y: 4.72, z: -5.5, ry: 0 }));
        k.blinderSize = { w: 1.4, h: 0.6 };
        k.blinders = both([4.5, 8.5]).map(x => ({ x, y: 4.25, z: beamZ[4], ry: 0 }));
        k.kinetic = { points: span(16, -10, 10).map(x => ({ x, z: -10.5 })), topY: 4.98, baseY: 4.2, travel: 0.35, r: 0.28 };
        k.uplightRow(8, -10.5, 10.5, 0, -25.5, 4.4);
        k.tubesAt(both([2.6, 3.4]).flatMap(x => [[x, -17.6]]), 0.5, 2.6);
        k.tubesAt(both([9.6, 10.4]).map(x => [x, -17]), 0, 2.6);
        k.flamesAt(both([6, 9]).map(x => [x, -12.3]));
        k.flameHeight = 4;
    },

    arena(k) {
        // round stage in the middle, crowd all around it
        k.cyl('deck', 7, 1.2, 0, 0, 0, { seg: 48, kind: 'deck' });
        const ring = (r, y, n, size = 0.5, mat = 'truss') => k.group(() => {
            for (let i = 0; i < n; i++) {
                const a = (i + 0.5) / n * Math.PI * 2, l = 2 * r * Math.sin(Math.PI / n) + size * 0.4;
                k.box(mat, l, size, size, Math.cos(a) * r, y, Math.sin(a) * r, { ry: Math.PI / 2 - a, kind: 'truss', noOcc: true });
            }
        });
        const R = 18, Y = 20;
        ring(R, Y, 32);
        ring(14.6, Y, 24);
        // 360° LED ring of 24 flat panels, hanging inside the trusses
        k.group(() => {
            for (let i = 0; i < 24; i++) {
                const a = i / 24 * Math.PI * 2;
                k.screen(2 * 11.6 * Math.tan(Math.PI / 24), 5.6, Math.sin(a) * 11.6, 13.6, Math.cos(a) * 11.6, { ry: a, uv: [i / 24, 0, (i + 1) / 24, 1], noOcc: true });
            }
        });
        // steel cables up to the 25 m roof
        for (let i = 0; i < 8; i++) {
            const a = (i + 0.25) / 8 * Math.PI * 2;
            for (const [r, y] of [[R, Y + 0.26], [14.6, Y + 0.26], [11.6, 16.42]]) k.cyl('cable', 0.04, 25 - y, Math.cos(a) * r, y, Math.sin(a) * r, { seg: 5, noOcc: true });
        }
        k.booth(1.2, 0.4, { w: 4.4, d: 1.4 });
        const at = (i, n, off = 0) => (i + off) / n * Math.PI * 2;
        k.fixed = {
            laserScale: 0.75, headScale: 0.6,
            heads: Array.from({ length: 16 }, (_, i) => { const a = at(i, 16, 0.5); return { x: Math.cos(a) * R, y: Y - 0.26 - 0.48, z: Math.sin(a) * R }; }),
            lasers: Array.from({ length: 16 }, (_, i) => {
                const a = at(i, 16), x = Math.cos(a) * R, z = Math.sin(a) * R;
                return { x, y: Y + 0.49, z, baseYaw: yawTowards(x, z), wallNorm: i / 15 };
            }),
        };
        k.barWidth = 2.6;
        k.bars = Array.from({ length: 8 }, (_, i) => { const a = at(i, 8); return { x: Math.cos(a) * R, y: Y - 0.48, z: Math.sin(a) * R, ry: Math.PI / 2 - a }; });
        k.blinderSize = { w: 2.4, h: 1 };
        k.blinders = [0, 1, 2, 3].map(i => { const a = i / 4 * Math.PI * 2; return { x: Math.sin(a) * 11.6, y: 10.25, z: Math.cos(a) * 11.6, ry: a }; });
        k.kineticUnder(Array.from({ length: 20 }, (_, i) => { const a = at(i, 20); return { x: Math.cos(a) * 14.6, z: Math.sin(a) * 14.6 }; }), Y - 0.26, { travel: 1.8 });
        for (let i = 0; i < 12; i++) {
            const a = at(i, 12, 0.5);
            k.uplights.push({ x: Math.cos(a) * 8.4, y: 0, z: Math.sin(a) * 8.4, beamLen: 22, aimOut: a });
        }
        k.tubesAt(Array.from({ length: 8 }, (_, i) => { const a = at(i, 8, 0.5); return [Math.cos(a) * 6.3, Math.sin(a) * 6.3]; }), 1.2, 3);
        k.flamesAt(Array.from({ length: 6 }, (_, i) => { const a = at(i, 6); return [Math.cos(a) * 8.4, Math.sin(a) * 8.4]; }));
        k.flames.forEach(f => { f.dir = { x: f.x / 168, y: 1, z: f.z / 168 }; });
    },

    basement(k) {
        // 8 × 8 × 3 m room, DJ against the back wall
        k.room(8, 3, -4, 4, 'brick', { front: true });
        k.booth(0, -2.55, { w: 2.6, d: 0.7, h: 1, front: 'dark' });
        k.dj.standZ = -3.42;
        for (const s of [-1, 1]) k.speakers(s * 2.6, -3.3, { subs: 1, tops: 1 });
        // pipes under the ceiling
        for (const x of [-3.55, 3.55]) k.box('steel', 0.18, 0.18, 7.9, x, 2.88, 0);
        k.fixed = {
            headScale: 0.32, laserScale: 0.5,
            heads: [-2.7, -0.95, 0.95, 2.7].map(x => ({ x, y: 2.98 - 0.8 * 0.32, z: -1.7 })),
            lasers: [-1.8, 1.8].map(x => ({ x, y: 2.85, z: -2.7 })),
        };
        k.barWidth = 0.9;
        k.bars = [-2.6, -1.2, 1.2, 2.6].map(x => ({ x, y: 2.76, z: 0, ry: 0 }));
        k.blinderSize = { w: 0.7, h: 0.35 };
        k.blinders = both([0.5, 1.6]).map(x => ({ x, y: 2.8, z: -0.9, ry: 0 }));
        k.kinetic = { points: span(8, -2.6, 2.6).map(x => ({ x, z: 1.6 })), topY: 2.99, baseY: 2.66, travel: 0.14, r: 0.14 };
        for (const s of [-1, 1]) {
            k.uplights.push({ x: s * 3.4, y: 0, z: -2.2, beamLen: 2.6 }, { x: s * 3.4, y: 0, z: 3.4, beamLen: 2.6 });
        }
        k.tubesAt([-3.85, 3.85].flatMap(x => [[x, -3.4], [x, -2.8]]), 0, 2.2);
        k.flamesAt([[-2, -1.7], [2, -1.7]]);
        k.flameHeight = 1.4;
    },
};
