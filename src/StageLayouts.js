/**
 * src/StageLayouts.js
 *
 * Names, light levels and cameras of the stages, plus the positions of pyro
 * and stage lights. What a stage is built of stands in src/stages/ (one
 * builder function per stage, see src/stages/StageKit.js for the rules).
 *
 * New stage: a builder in src/stages/, a preset here, an <option> in
 * index.html. tests/stagePlans.test.js then checks that nothing overlaps.
 *
 * Coordinates: metres, x = left/right, y = up, z = towards the audience.
 */
import { getStagePlan } from './stages/index.js';
import { StageKit } from './stages/StageKit.js';
import { planItems, fixtureItems, hitsAny, partBoxes } from './stages/StageCheck.js';

const look = (ambient, stage, fill, sun, floor, { rain = false, starfield = true, theme = null } = {}) => ({
    lights: { ambient, stage, fill, sun }, floor, rain, starfield, theme,
});

const preset = (id, name, o) => ({
    id, name, isIndoor: false, bounds: { width: 100, depth: 80, height: null },
    ambientIntensity: 0.12, hazeDensity: 0.5, screensEnabled: true, screenCount: 4, ...o,
});

// Stages with big LED walls (src/stages/ledStages.js)
export const LED_STAGE_PRESETS = {
    ledwall: preset('ledwall', 'Mainstage mit LED-Riesenwand', {
        screenCount: 19, cameraPreset: { x: 0, y: 5, z: 40, fov: 62 },
        layout: look(0.45, 2.4, 1.1, 0.5, 'grass', { rain: 'checkbox' }),
    }),
    ledtunnel: preset('ledtunnel', 'LED-Tunnel', {
        ambientIntensity: 0.06, hazeDensity: 0.6, screenCount: 20, cameraPreset: { x: 0, y: 3, z: 34, fov: 60 },
        layout: look(0.3, 2.0, 0.8, 0.2, 'dark'),
    }),
    ledcube: preset('ledcube', 'LED-Würfel vor dem DJ', {
        ambientIntensity: 0.1, hazeDensity: 0.55, screenCount: 17, cameraPreset: { x: 0, y: 5, z: 36, fov: 62 },
        cameraZone: { minZ: 1 }, // the cube hangs over the front of the stage
        layout: look(0.4, 2.2, 1.0, 0.4, 'dark', { rain: 'checkbox' }),
    }),
    ledpillars: preset('ledpillars', 'Stadion-Bühne mit LED-Säulen', {
        ambientIntensity: 0.14, hazeDensity: 0.45, screenCount: 11, cameraPreset: { x: 0, y: 6, z: 44, fov: 64 },
        layout: look(0.5, 2.6, 1.2, 0.6, 'grass', { rain: 'checkbox' }),
    }),
    ledpyramid: preset('ledpyramid', 'Pyramiden-Bühne (LED)', {
        ambientIntensity: 0.1, hazeDensity: 0.5, screenCount: 12, cameraPreset: { x: 0, y: 5, z: 38, fov: 62 },
        layout: look(0.35, 2.3, 1.0, 0.4, 'dark'),
    }),
};

// Themed stages (src/stages/themeStages.js, src/stages/venueStages.js)
export const THEME_STAGE_PRESETS = {
    castle: preset('castle', 'Märchenschloss', {
        hazeDensity: 0.42, screenCount: 10, cameraPreset: { x: 0, y: 6, z: 42, fov: 62 },
        layout: look(0.6, 2.6, 1.6, 0.6, 'grass', { rain: 'checkbox' }),
    }),
    arches: preset('arches', 'LED-Bögen', {
        hazeDensity: 0.45, screenCount: 6, cameraPreset: { x: 0, y: 5, z: 38, fov: 62 },
        layout: look(0.35, 2.0, 1.0, 0.3, 'dark'),
    }),
    claw: preset('claw', 'Die Klaue (Stadion)', {
        hazeDensity: 0.42, screenCount: 23, cameraPreset: { x: 0, y: 6, z: 38, fov: 64 },
        layout: look(0.55, 2.6, 1.4, 0.6, 'grass', { rain: 'checkbox' }),
    }),
    ufo: preset('ufo', 'UFO-Landung', {
        hazeDensity: 0.45, screenCount: 32, cameraPreset: { x: 0, y: 4, z: 34, fov: 64 },
        cameraZone: { minZ: -1 }, // the saucer reaches far to the front
        layout: look(0.5, 2.4, 1.3, 0.4, 'dark'),
    }),
    warehouse: preset('warehouse', 'Lagerhalle mit Containern', {
        isIndoor: true, bounds: { width: 46, depth: 62, height: 13 }, hazeDensity: 0.55, screenCount: 28,
        cameraPreset: { x: 0, y: 4, z: 22, fov: 66 },
        cameraZone: { minX: -19, maxX: 19, minZ: -2, maxZ: 26, maxY: 8.2, scale: 0.6, focus: { x: 0, y: 4, z: -25 } },
        layout: look(0.7, 2.2, 0.9, 0.3, 'concrete', { starfield: false }),
    }),
    cathedral: preset('cathedral', 'Kathedrale', {
        isIndoor: true, bounds: { width: 38, depth: 70, height: 26 }, hazeDensity: 0.5, screenCount: 18,
        cameraPreset: { x: 0, y: 4, z: 24, fov: 66 },
        cameraZone: { minX: -11, maxX: 11, minZ: -2, maxZ: 27, maxY: 10, scale: 0.5, focus: { x: 0, y: 6, z: -27 } },
        layout: look(0.7, 2.2, 0.9, 0.3, 'stone', { starfield: false }),
    }),
    beach: preset('beach', 'Strand-Bühne', {
        hazeDensity: 0.36, screenCount: 15, cameraPreset: { x: 0, y: 5, z: 36, fov: 60 },
        cameraZone: { minX: -40, maxX: 40 },
        layout: look(0.7, 2.4, 1.4, 0.7, 'sand', { rain: 'checkbox' }),
    }),
    rooftop: preset('rooftop', 'Hochhausdach mit Kran', {
        hazeDensity: 0.4, screenCount: 3, cameraPreset: { x: 0, y: 5, z: 38, fov: 62 },
        layout: look(0.6, 2.4, 1.4, 0.4, 'concrete', { rain: 'checkbox' }),
    }),
};

/** Light levels and ground of the first four locations. */
export const CLASSIC_LOOKS = {
    openair: look(0.5, 2.5, 1.2, 0.6, 'grass', { rain: 'checkbox' }),
    berghain: look(0.35, 1.8, 0.8, 0.2, 'dark', { starfield: false, theme: 'bloodmoon' }),
    arena: look(0.45, 2.2, 1.0, 0.4, 'dark', { starfield: false }),
    basement: look(0.35, 1.2, 0.5, 0.1, 'dark', { starfield: false }),
};

/**
 * Pyro positions of a stage: flame units on the floor or the deck, sparks at
 * both ends of the DJ table. Nothing solid stands above a flame.
 * @returns {{ flames: Array<{x,y,z,emitDir,spread,maxParticles}>, sparks: Array<{x,y,z,emitDir,spread,maxParticles}> }}
 */
export function getPyroLayout(presetKey, stageSize = 'large') {
    const big = stageSize !== 'small';
    const plan = getStagePlan(presetKey) || getStagePlan('openair');
    const flames = big ? plan.flames : thin(plan.flames);
    const low = plan.shell && plan.shell.h < 8;
    return {
        flames: flames.map(f => ({
            x: f.x, y: f.y, z: f.z, emitDir: f.dir || { x: Math.sign(f.x) * 0.05, y: 1, z: 0 }, spread: 0.25,
            maxParticles: low ? 180 : big ? 500 : 300,
        })),
        sparks: plan.sparks.map(s => ({
            x: s.x, y: s.y, z: s.z, emitDir: { x: Math.sign(s.x) * 0.3, y: 1, z: 0.1 }, spread: 0.6,
            maxParticles: low ? 150 : big ? 400 : 200,
        })),
    };
}

/** Half of a mirrored list: keeps the outer pair and every second pair after it. Four or fewer stay. */
const thin = list => (list.length <= 4 ? list : list.filter((_, i) => { const j = Math.min(i, list.length - 1 - i); return j % 2 === 0; }));

/**
 * Lights that belong to the stage: uplights and pixel tubes on the floor, LED
 * bars and blinders below a truss, kinetic balls on cables.
 *
 * @returns {{ uplights: Array<{x,y,z,beamLen,aimOut?}>, tubes: Array<{x,y,z,h}>,
 *   bars: {y,z,halfW,count,points?,width?}, blinders?: {points,w,h}, kinetic?: object, ceiling: number|null }}
 */
export function getFloorRigLayout(presetKey, stageSize = 'large', preset = null, custom = null) {
    const big = stageSize !== 'small';
    const plan = getStagePlan(presetKey);
    if (!plan) {
        // own stage from the editor: a neutral set, minus everything that would stick in it
        const up = custom && custom.uplights && custom.uplights.length
            ? custom.uplights.map(u => ({ x: u.position.x, y: u.position.y || 0, z: u.position.z, beamLen: 24 }))
            : Array.from({ length: 6 }, (_, i) => ({ x: -12 + i * 4.8, y: 0, z: -21, beamLen: 22 }));
        const kit = new StageKit();
        kit.tubesAt([-5.8, -4.6, -3.4, 3.4, 4.6, 5.8].map(x => [x, -13]), 0);
        kit.barsUnder(Array.from({ length: 8 }, (_, i) => -28 + i * 8), 10.25, -5, 3);
        kit.blindersUnder([-12, -4, 4, 12], 9, -7);
        kit.kineticUnder(Array.from({ length: 16 }, (_, i) => ({ x: -22.5 + i * 3, z: -9 })), 16);
        const solids = custom ? planItems({ parts: customParts(custom) }) : [];
        const free = (key, list) => list.filter(it => !hitsAny(
            fixtureItems({ ...EMPTY, barWidth: 3, blinderSize: kit.blinderSize, kinetic: { ...kit.kinetic, points: [] }, ...(key === 'kinetic' ? { kinetic: { ...kit.kinetic, points: [it] } } : { [key]: [it] }) })[0].boxes[0], solids));
        return {
            uplights: up, tubes: free('tubes', kit.tubes),
            bars: { y: 10, z: -5, halfW: 28, count: 8, width: 3, points: free('bars', kit.bars) },
            blinders: { ...kit.blinderSize, points: free('blinders', kit.blinders) },
            kinetic: { ...kit.kinetic, points: free('kinetic', kit.kinetic.points) },
            ceiling: null,
        };
    }
    const xs = plan.bars.map(b => Math.abs(b.x));
    return {
        uplights: big ? plan.uplights : thin(plan.uplights),
        tubes: big ? plan.tubes : thin(plan.tubes),
        bars: {
            y: Math.max(...plan.bars.map(b => b.y)), z: plan.bars[0].z, halfW: Math.max(...xs),
            count: plan.bars.length, width: plan.barWidth, points: plan.bars,
        },
        blinders: { ...plan.blinderSize, points: plan.blinders },
        kinetic: plan.kinetic,
        ceiling: preset && preset.bounds && preset.bounds.height ? preset.bounds.height : null,
    };
}

const EMPTY = { bars: [], blinders: [], uplights: [], tubes: [], flames: [], dj: null, flameHeight: 5 };

/** Solid parts of a stage built in the editor (trusses, screens, DJ table). */
export function customParts(compiled) {
    const kit = new StageKit();
    const r = o => ({ rx: o.rotation?.x || 0, ry: o.rotation?.y || 0, rz: o.rotation?.z || 0, order: 'XYZ' });
    (compiled.trusses || []).forEach(t => kit.box('truss', (t.scale?.x || 1) * 4, (t.scale?.y || 1) * 0.4, (t.scale?.z || 1) * 0.4, t.position.x, t.position.y, t.position.z, { kind: 'truss', ...r(t) }));
    (compiled.screens || []).forEach(s => kit.screen((s.scale?.x || 1) * 6, (s.scale?.y || 1) * 3.5, s.position.x, s.position.y, s.position.z, { ry: s.rotation?.y || 0 }));
    kit.booth(0, -10, { front: 'dark' });
    return kit.parts;
}

/** Plan of a stage from the editor: its solid parts, plus simple truss rows if it has no lights of its own. */
export function customPlan(compiled) {
    const kit = new StageKit();
    kit.goal(-24, 24, 17.4, -24);
    kit.goal(-24, 24, 14.4, -19);
    kit.lasersOn([[-23, 17.4, -24], [23, 17.4, -24]]);
    kit.lasersOn([[-23, 14.4, -19], [23, 14.4, -19]]);
    kit.headsUnder([[-23, 17.4, -24], [23, 17.4, -24]]);
    kit.headsUnder([[-23, 14.4, -19], [23, 14.4, -19]]);
    const own = customParts(compiled || {}), solids = planItems({ parts: own });
    kit.mountParts = kit.parts.filter(p => !partBoxes(p).some(b => hitsAny(b, solids)));
    kit.parts = own;
    return kit;
}
