// ── Pyro safety distances in the stage editor ────────────────────────────────
// Pure logic (tests/pyroSafety.test.js): which flame or CO₂ unit stands too
// close to the crowd, to other devices or under something that would burn.
// The numbers are a planning aid for the 3D show, not a permit: on a real
// stage the pyrotechnician and the manual of the device decide.

/** Free distances per unit (m). column: height of the jet, over: free radius above the unit. */
export const SAFETY = {
    flame: { crowd: 6, gear: 2, over: 1.2, column: 6.5, name: 'Flamme' },
    co2: { crowd: 3, gear: 0.8, over: 0.6, column: 6, name: 'CO₂-Düse' },
};

/** Where the crowd stands on an own stage: everything in front of this line (Crowd.js, open field). */
export const CROWD_LINE_Z = 15;

const TYPE_NAME = { truss: 'Truss', screen: 'Leinwand', laser: 'Laser', movinghead: 'Moving Head', uplight: 'Uplight' };
/** half length (along local x) and half depth of a device as the editor draws it */
const HALF = { truss: [2, 0.2], screen: [3, 0.1], laser: [0.4, 0.4], movinghead: [0.5, 0.5], uplight: [0.5, 0.5] };
/** half height */
const HALF_Y = { truss: 0.2, screen: 1.75, laser: 0.3, movinghead: 0.4, uplight: 0.15 };

/** Free distance on the floor plan between a point and a device (m). */
export function planDistance(x, z, dev) {
    const [hw, hd] = HALF[dev.type] || [0.5, 0.5];
    const sx = dev.scale && dev.scale.x > 0 ? dev.scale.x : 1;
    const yaw = (dev.rotation && dev.rotation.y) || 0;
    const dx = x - dev.position.x, dz = z - dev.position.z;
    // into the frame of the device (three.js yaw: local x points to (cos, -sin))
    const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw), lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    return Math.hypot(Math.max(0, Math.abs(lx) - hw * sx), Math.max(0, Math.abs(lz) - hd));
}

/**
 * @param {Array} fixtures the fixtures of the stage editor
 * @returns {Array<{id, type, x, z, radius, ok, problems: Array<{text, x, z}>}>} one entry per flame / CO₂ unit
 */
export function checkPyroSafety(fixtures, { crowdZ = CROWD_LINE_Z } = {}) {
    const list = Array.isArray(fixtures) ? fixtures.filter(f => f && f.position) : [];
    return list.filter(f => SAFETY[f.type]).map(unit => {
        const rule = SAFETY[unit.type], { x, y, z } = unit.position;
        const problems = [];
        const toCrowd = crowdZ - z;
        if (toCrowd < rule.crowd) {
            problems.push({ text: `${toCrowd <= 0 ? 'steht im Publikum' : `nur ${fmt(toCrowd)} m bis zum Publikum`} (nötig ${rule.crowd} m)`, x, z: crowdZ });
        }
        for (const dev of list) {
            if (dev === unit || SAFETY[dev.type]) continue; // units may stand next to each other
            const hy = HALF_Y[dev.type] ?? 0.4;
            const above = dev.position.y - hy - y, below = y - (dev.position.y + hy);
            if (above > rule.column || below > 0.5) continue;
            const d = planDistance(x, z, dev);
            const over = above > 1.5;
            if (d >= (over ? rule.over : rule.gear)) continue;
            const what = TYPE_NAME[dev.type] || 'Gerät';
            problems.push({
                text: over ? `${what} hängt ${fmt(above)} m darüber (frei bis ${rule.column} m)` : `${what} nur ${fmt(d)} m entfernt (nötig ${rule.gear} m)`,
                x: dev.position.x, z: dev.position.z,
            });
        }
        return { id: unit.id, type: unit.type, x, z, radius: rule.gear, ok: problems.length === 0, problems };
    });
}

const fmt = v => Math.max(0, v).toFixed(1).replace('.', ',');

/** Lines for the panel: a summary first, then one line per problem. */
export function safetyReport(results) {
    if (!results.length) return { ok: true, title: 'Keine Flammen oder CO₂-Düsen gesetzt', lines: [] };
    const bad = results.filter(r => !r.ok);
    if (!bad.length) return { ok: true, title: `Alle ${results.length} Pyro-Geräte haben genug Abstand`, lines: [] };
    return {
        ok: false,
        title: `${bad.length} von ${results.length} Pyro-Geräten zu nah`,
        lines: bad.flatMap(r => r.problems.map(p => ({ id: r.id, text: `${SAFETY[r.type].name}: ${p.text}` }))),
    };
}
