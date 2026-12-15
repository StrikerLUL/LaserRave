/**
 * src/StageLayouts.js
 *
 * Data-driven stage presets with big LED video walls, plus the pyro positions
 * for every preset. main.js builds a preset that has a `layout` generically
 * (see buildLayoutStage there), so a new stage is just a new entry here.
 *
 * Coordinates: metres, x = left/right, y = up, z = towards the audience.
 * The stage sits at negative z, the crowd at positive z. Moving heads and
 * lasers use the default festival truss rows (y 11–19, z −16…−28), so every
 * layout puts trusses there.
 */
import * as THREE from 'three';

// [w, h, d, x, y, z, rx?, ry?, rz?]
const FESTIVAL_TRUSS_ROWS = [
    [44, 0.5, 0.5, 0, 19, -28],
    [40, 0.5, 0.5, 0, 15, -22],
    [36, 0.5, 0.5, 0, 11, -16],
];

const legs = (x, h, z) => [0.5, h, 0.5, x, h / 2, z];

export const LED_STAGE_PRESETS = {
    ledwall: {
        id: 'ledwall',
        name: 'Mainstage mit LED-Riesenwand',
        isIndoor: false,
        bounds: { width: 70, depth: 70, height: null },
        ambientIntensity: 0.12,
        hazeDensity: 0.5,
        screensEnabled: true,
        screenCount: 4,
        cameraPreset: { x: 0, y: 5, z: 40, fov: 62 },
        layout: {
            lights: { ambient: 0.45, stage: 2.4, fill: 1.1, sun: 0.5 },
            rain: 'checkbox',
            floor: 'grass',
            starfield: true,
            deck: { w: 40, d: 16, h: 1.5, z: -18 },
            dj: { z: -14 },
            trusses: [
                ...FESTIVAL_TRUSS_ROWS,
                legs(-22, 19, -28), legs(22, 19, -28),
                legs(-20, 15, -22), legs(20, 15, -22),
            ],
            screens: [
                // Curved main wall, 60 m wide and 18 m high, behind everything
                { shape: 'curved', radius: 48, arc: 1.25, h: 18, x: 0, y: 11, z: 14 },
                // Two portrait side screens, angled towards the crowd
                { w: 10, h: 16, x: -33, y: 10, z: -14, ry: Math.PI / 7 },
                { w: 10, h: 16, x: 33, y: 10, z: -14, ry: -Math.PI / 7 },
                // LED front of the DJ booth
                { w: 9, h: 1.6, x: 0, y: 2.3, z: -12.6 },
            ],
            pyro: {
                flames: [-18, -12, -6, 6, 12, 18].map(x => ({ x, y: 1.6, z: -10.5 })),
                sparks: [{ x: -2, y: 3.2, z: -14 }, { x: 2, y: 3.2, z: -14 }],
            },
        },
    },
    ledtunnel: {
        id: 'ledtunnel',
        name: 'LED-Tunnel',
        isIndoor: false,
        bounds: { width: 50, depth: 60, height: null },
        ambientIntensity: 0.06,
        hazeDensity: 0.7,
        screensEnabled: true,
        screenCount: 19,
        cameraPreset: { x: 0, y: 3, z: 34, fov: 60 },
        layout: {
            lights: { ambient: 0.3, stage: 2.0, fill: 0.8, sun: 0.2 },
            rain: false,
            floor: 'dark',
            starfield: true,
            deck: { w: 30, d: 14, h: 1.2, z: -19 },
            dj: { z: -16 },
            trusses: [...FESTIVAL_TRUSS_ROWS],
            // Six LED portals that open up towards the crowd, plus a back wall
            screens: [
                { w: 18, h: 9, x: 0, y: 5.7, z: -27.5 },
                ...[0, 1, 2, 3, 4, 5].flatMap(k => {
                    const z = -25 + k * 3.8;
                    const w = 18 + k * 4.5;
                    const h = 10 + k * 1.8;
                    const bar = 1.4;
                    return [
                        { w: bar, h, x: -w / 2, y: 1.2 + h / 2, z },
                        { w: bar, h, x: w / 2, y: 1.2 + h / 2, z },
                        { w: w + bar, h: bar, x: 0, y: 1.2 + h, z },
                    ];
                }),
            ],
            pyro: {
                flames: [-14, -9, 9, 14].map(x => ({ x, y: 1.3, z: -12.5 })),
                sparks: [{ x: -2, y: 2.9, z: -16 }, { x: 2, y: 2.9, z: -16 }],
            },
        },
    },
    ledcube: {
        id: 'ledcube',
        name: 'LED-Würfel vor dem DJ',
        isIndoor: false,
        bounds: { width: 60, depth: 60, height: null },
        ambientIntensity: 0.1,
        hazeDensity: 0.55,
        screensEnabled: true,
        screenCount: 7,
        cameraPreset: { x: 0, y: 5, z: 36, fov: 62 },
        cameraZone: { minZ: 1 }, // the cube hangs over the front of the stage
        layout: {
            lights: { ambient: 0.4, stage: 2.2, fill: 1.0, sun: 0.4 },
            rain: 'checkbox',
            floor: 'dark',
            starfield: true,
            deck: { w: 32, d: 14, h: 1.4, z: -18 },
            dj: { z: -15 },
            trusses: [
                ...FESTIVAL_TRUSS_ROWS,
                legs(-21, 19, -28), legs(21, 19, -28),
                // hangers for the cube
                [0.12, 8, 0.12, -3, 18, -7.5], [0.12, 8, 0.12, 3, 18, -7.5],
            ],
            screens: [
                // 7 m cube floating in front of and above the DJ
                { w: 7, h: 7, x: 0, y: 10.5, z: -4 },
                { w: 7, h: 7, x: 0, y: 10.5, z: -11 },
                { w: 7, h: 7, x: -3.5, y: 10.5, z: -7.5, ry: Math.PI / 2 },
                { w: 7, h: 7, x: 3.5, y: 10.5, z: -7.5, ry: Math.PI / 2 },
                { w: 7, h: 7, x: 0, y: 7, z: -7.5, rx: Math.PI / 2 },
                // wide back wall
                { w: 46, h: 12, x: 0, y: 7.4, z: -29 },
                // DJ booth front
                { w: 7, h: 1.4, x: 0, y: 2.1, z: -13.6 },
            ],
            pyro: {
                flames: [-14, -10, 10, 14].map(x => ({ x, y: 1.5, z: -11.5 })),
                sparks: [{ x: -1.8, y: 3.1, z: -15 }, { x: 1.8, y: 3.1, z: -15 }],
            },
        },
    },
    ledpillars: {
        id: 'ledpillars',
        name: 'Stadion-Bühne mit LED-Säulen',
        isIndoor: false,
        bounds: { width: 80, depth: 70, height: null },
        ambientIntensity: 0.14,
        hazeDensity: 0.45,
        screensEnabled: true,
        screenCount: 10,
        cameraPreset: { x: 0, y: 6, z: 44, fov: 64 },
        layout: {
            lights: { ambient: 0.5, stage: 2.6, fill: 1.2, sun: 0.6 },
            rain: 'checkbox',
            floor: 'grass',
            starfield: true,
            deck: { w: 52, d: 16, h: 1.6, z: -19 },
            dj: { z: -15 },
            trusses: [...FESTIVAL_TRUSS_ROWS, legs(-24, 19, -28), legs(24, 19, -28)],
            screens: [
                // Seven tall LED columns in a V (outer ones further forward)
                ...[-3, -2, -1, 0, 1, 2, 3].map(i => ({
                    w: 3.2, h: 20 - Math.abs(i) * 1.5,
                    x: i * 7, y: 1.6 + (20 - Math.abs(i) * 1.5) / 2,
                    z: -27 + Math.abs(i) * 2.2,
                    ry: -i * 0.12,
                })),
                // LED banner across the top
                { w: 54, h: 3.5, x: 0, y: 23.5, z: -27.5 },
                // Two big IMAG screens left and right
                { w: 14, h: 8, x: -36, y: 9, z: -16, ry: Math.PI / 8 },
                { w: 14, h: 8, x: 36, y: 9, z: -16, ry: -Math.PI / 8 },
            ],
            pyro: {
                flames: [-24, -18, -12, 12, 18, 24].map(x => ({ x, y: 1.7, z: -11.5 })),
                sparks: [{ x: -2, y: 3.3, z: -15 }, { x: 2, y: 3.3, z: -15 }],
            },
        },
    },
    ledpyramid: {
        id: 'ledpyramid',
        name: 'Pyramiden-Bühne (LED)',
        isIndoor: false,
        bounds: { width: 60, depth: 60, height: null },
        ambientIntensity: 0.1,
        hazeDensity: 0.6,
        screensEnabled: true,
        screenCount: 3,
        cameraPreset: { x: 0, y: 5, z: 38, fov: 62 },
        layout: {
            lights: { ambient: 0.35, stage: 2.3, fill: 1.0, sun: 0.4 },
            rain: false,
            floor: 'dark',
            starfield: true,
            deck: { w: 34, d: 14, h: 1.4, z: -17 },
            dj: { z: -12.5 },
            trusses: [...FESTIVAL_TRUSS_ROWS, legs(-22, 19, -28), legs(22, 19, -28)],
            screens: [
                // 30 m wide, 20 m high LED pyramid behind the DJ
                { shape: 'pyramid', radius: 21, h: 20, x: 0, y: 11.4, z: -32 },
                { w: 9, h: 14, x: -27, y: 8.4, z: -14, ry: Math.PI / 9 },
                { w: 9, h: 14, x: 27, y: 8.4, z: -14, ry: -Math.PI / 9 },
            ],
            pyro: {
                flames: [-15, -10, 10, 15].map(x => ({ x, y: 1.5, z: -10.5 })),
                sparks: [{ x: -2, y: 3.1, z: -12.5 }, { x: 2, y: 3.1, z: -12.5 }],
            },
        },
    },
};

/**
 * Geometry for one screen entry of a layout. Planes by default; 'curved' is
 * an open cylinder segment facing the crowd, 'pyramid' a 4-sided cone with
 * one face to the front.
 */
export function createScreenGeometry(screen) {
    if (screen.shape === 'curved') {
        const arc = screen.arc || 1.0;
        // Cylinder angle 0 points to +z; the segment around π lies at −z of
        // the centre, i.e. behind the stage, facing the crowd.
        return new THREE.CylinderGeometry(screen.radius, screen.radius, screen.h, 48, 1, true, Math.PI - arc / 2, arc);
    }
    if (screen.shape === 'pyramid') {
        const g = new THREE.ConeGeometry(screen.radius, screen.h, 4, 1, true);
        g.rotateY(Math.PI / 4);
        return g;
    }
    return new THREE.PlaneGeometry(screen.w, screen.h);
}

/**
 * Where the curved wall actually stands (for checks): z of the wall centre.
 */
export function screenFrontZ(screen) {
    if (screen.shape === 'curved') return screen.z - screen.radius;
    return screen.z;
}

/**
 * Pyro positions for a preset. Before, the presets shared one festival layout,
 * which put flame units inside the walls of the Berghain bunker and the
 * basement, and the spark fountains 5 m in front of the DJ table.
 * @returns {{ flames: Array<{x,y,z,emitDir,spread,maxParticles}>, sparks: Array<{x,y,z,emitDir,spread,maxParticles}> }}
 */
export function getPyroLayout(presetKey, stageSize = 'large', preset = null) {
    const flame = (x, y, z, n) => ({ x, y, z, emitDir: { x: Math.sign(x) * 0.05, y: 1, z: 0 }, spread: 0.25, maxParticles: n });
    const spark = (x, y, z, n) => ({ x, y, z, emitDir: { x: Math.sign(x) * 0.3, y: 1, z: 0.1 }, spread: 0.6, maxParticles: n });
    const big = stageSize !== 'small';

    if (preset && preset.layout && preset.layout.pyro) {
        const p = preset.layout.pyro;
        return {
            flames: p.flames.map(f => flame(f.x, f.y ?? 0.1, f.z, big ? 500 : 300)),
            sparks: p.sparks.map(s => spark(s.x, s.y, s.z, big ? 400 : 200)),
        };
    }
    switch (presetKey) {
        case 'berghain': // 30 m wide bunker, walls at x = ±15, ceiling 5 m
            return {
                flames: [-7, -4, 4, 7].map(x => flame(x, 0.1, -12.5, 250)),
                sparks: [spark(-1.5, 1.2, -15, 200), spark(1.5, 1.2, -15, 200)],
            };
        case 'basement': // 8 × 8 m room, ceiling 3 m
            return {
                flames: [flame(-3, 0.1, -3.4, 150), flame(3, 0.1, -3.4, 150)],
                sparks: [spark(-1, 1.1, -3, 120), spark(1, 1.1, -3, 120)],
            };
        case 'arena': { // round centre stage, radius 7 m, table on top (y ≈ 2.3)
            const flames = [];
            for (let i = 0; i < 6; i++) {
                const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
                const f = flame(Math.cos(a) * 7.6, 0.1, Math.sin(a) * 7.6, big ? 450 : 250);
                f.emitDir = { x: Math.cos(a) * 0.05, y: 1, z: Math.sin(a) * 0.05 };
                flames.push(f);
            }
            return { flames, sparks: [spark(-1.5, 2.4, 0, 300), spark(1.5, 2.4, 0, 300)] };
        }
        default: // open-air festival: DJ table at z = −15, top at y = 1.2
            if (big) {
                const flames = [];
                for (const side of [-1, 1]) {
                    for (let k = 0; k < 3; k++) flames.push(flame(side * (8 + k * 4), 0.1, -12 + k * 2, 500));
                }
                return { flames, sparks: [spark(-1.5, 1.4, -15, 400), spark(1.5, 1.4, -15, 400)] };
            }
            return {
                flames: [flame(-5, 0.1, -12.5, 300), flame(5, 0.1, -12.5, 300)],
                sparks: [spark(-1.5, 1.4, -15, 200), spark(1.5, 1.4, -15, 200)],
            };
    }
}

/**
 * Where the lights on the floor stand, per stage: uplights (beams that shoot
 * up through the haze), pixel tubes, plus the height of the LED bars and the
 * ceiling. Before, every stage got the same 70 m row of uplights at z = −28,
 * which stood inside the walls of the Berghain bunker and far outside the
 * arena, and the pixel tubes stood inside the LED stage decks.
 *
 * @returns {{ uplights: Array<{x,y,z,beamLen,aimOut?}>, tubes: Array<{x,y,z,h}>,
 *   bars: {y,z,halfW,count}, ceiling: number|null }}
 */
export function getFloorRigLayout(presetKey, stageSize = 'large', preset = null, custom = null) {
    const big = stageSize !== 'small';
    const row = (n, x0, x1, y, z, beamLen) => Array.from({ length: n }, (_, i) => ({
        x: n > 1 ? x0 + (i / (n - 1)) * (x1 - x0) : (x0 + x1) / 2, y, z, beamLen,
    }));
    const arc = (n, cx, cz, r, y, h, a0 = Math.PI * 0.1, a1 = Math.PI * 0.9) => Array.from({ length: n }, (_, i) => {
        const a = a0 + (n > 1 ? i / (n - 1) : 0.5) * (a1 - a0);
        return { x: cx + Math.cos(a) * r, y, z: cz - Math.sin(a) * r * 0.5, h };
    });
    const ceiling = preset && preset.bounds && preset.bounds.height ? preset.bounds.height : null;

    if (presetKey === 'custom' && custom && custom.uplights && custom.uplights.length) {
        return {
            uplights: custom.uplights.map(u => ({ x: u.position.x, y: u.position.y || 0, z: u.position.z, beamLen: 24 })),
            tubes: arc(8, 0, -17, 6, 0, 3.5),
            bars: { y: 10, z: -5, halfW: 28, count: 8 },
            ceiling: null,
        };
    }
    if (preset && preset.layout && preset.layout.deck) {
        const d = preset.layout.deck;
        const djZ = preset.layout.dj ? preset.layout.dj.z : d.z + 3;
        const half = d.w * 0.44;
        return {
            // on the deck, along its back edge, shooting up past the trusses
            uplights: row(big ? 10 : 6, -half, half, d.h, d.z - d.d / 2 + 1.2, 26),
            // an arc behind the DJ, standing on the deck
            tubes: arc(big ? 10 : 6, 0, djZ - 1.5, Math.min(7, d.w * 0.2), d.h, 3.5),
            bars: { y: 10, z: -5, halfW: Math.min(28, d.w * 0.7), count: 8 },
            ceiling,
        };
    }
    switch (presetKey) {
        case 'berghain': // 30 m wide bunker, walls at x = ±15, back wall z = −30, ceiling 5 m
            return {
                uplights: row(8, -12, 12, 0, -27.5, 4.6),
                tubes: arc(8, 0, -17.5, 4.5, 0, 2.6),
                bars: { y: 4.4, z: -6, halfW: 12, count: 8 },
                ceiling: 5,
            };
        case 'basement': // 8 × 8 m room, ceiling 3 m, DJ at z = −3
            return {
                uplights: [
                    { x: -3.5, y: 0, z: -3.6, beamLen: 2.8 }, { x: 3.5, y: 0, z: -3.6, beamLen: 2.8 },
                    { x: -3.6, y: 0, z: 3.5, beamLen: 2.8 }, { x: 3.6, y: 0, z: 3.5, beamLen: 2.8 },
                ],
                tubes: [-3, -2.2, 2.2, 3].map(x => ({ x, y: 0, z: -3.75, h: 2.2 })),
                bars: { y: 2.7, z: 0, halfW: 3, count: 4 },
                ceiling: 3,
            };
        case 'arena': { // round centre stage, radius 7 m, platform top y = 1.2
            const n = big ? 12 : 8;
            const uplights = [];
            const tubes = [];
            for (let i = 0; i < n; i++) {
                const a = (i / n) * Math.PI * 2;
                uplights.push({ x: Math.cos(a) * 8.6, y: 0, z: Math.sin(a) * 8.6, beamLen: 22, aimOut: a });
            }
            for (let i = 0; i < 8; i++) {
                const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
                tubes.push({ x: Math.cos(a) * 6.2, y: 1.2, z: Math.sin(a) * 6.2, h: 3 });
            }
            return { uplights, tubes, bars: { y: 12, z: 14, halfW: 20, count: 8 }, ceiling: 25 };
        }
        default: // open-air festival: DJ table at z = −15, truss rows z −16 … −28
            return {
                uplights: big ? row(10, -18, 18, 0, -25, 30) : row(6, -12, 12, 0, -21, 22),
                tubes: arc(big ? 10 : 6, 0, -17.5, big ? 7 : 5, 0, 3.5),
                bars: { y: 10, z: -5, halfW: big ? 28 : 16, count: 8 },
                ceiling: null,
            };
    }
}
