/**
 * src/CameraDirector.js
 *
 * Pure camera-direction rules for the automatic cameras (Auto-Cam, TV-Modus,
 * Crowd-POV). No three.js and no DOM, so all of it is unit-testable.
 *
 * Three problems this solves:
 *  1. Cuts came far too often (TV mode could cut every 0.4 s, the crowd POV
 *     hopped every 4 beats). Every shot now has a minimum length.
 *  2. Cameras ended up behind the stage (two TV shots sat behind the DJ booth)
 *     or outside the room in small indoor presets. Every camera position is
 *     clamped into a per-stage "audience zone" in front of the stage.
 *  3. Cameras flew through the laser fans. Positions are pushed out of the
 *     currently active laser beams.
 */

export const CAMERA_RULES = {
    minShotSec: 7,          // a normal shot lasts at least this long
    dropMinShotSec: 4,      // on a drop a cut may come a bit earlier
    sectionMinShotSec: 4,   // a new song section may cut after this
    maxShotSec: 16,         // after this the TV mode cuts on the next downbeat
    beamClearance: 2.5,     // metres between camera and any laser beam
    beamLength: 65,         // matches the laser beam geometry in main.js
    maxBeamPush: 6,         // never push the camera further than this per frame target
    povHopBeats: 16,        // crowd POV: change person every 4 bars at most
    povMinHopSec: 8,
    povMaxAbsX: 26,         // crowd POV: only people that actually see the stage
};

/**
 * Where the camera may be, per stage preset. `focus` is the point the cameras
 * look at (DJ booth / stage centre). `minZ` is the stage front: no camera goes
 * further back than that. Arena stages use a ring instead (keep outside it).
 */
const BOUNDS = {
    openair:  { minX: -45, maxX: 45, minY: 1.2, maxY: 22, minZ: -4,  maxZ: 60, focus: { x: 0, y: 5, z: -15 }, scale: 1 },
    berghain: { minX: -10.5, maxX: 10.5, minY: 1.2, maxY: 3, minZ: -6, maxZ: 9,  focus: { x: 0, y: 2.5, z: -15 }, scale: 0.3 },
    basement: { minX: -3.1, maxX: 3.1, minY: 1.2, maxY: 2, minZ: -1, maxZ: 3.5, focus: { x: 0, y: 1.6, z: -3.8 }, scale: 0.08 },
    arena:    { minX: -50, maxX: 50, minY: 1.2, maxY: 17, minZ: -50, maxZ: 50, ring: { x: 0, z: 0, minR: 21 }, focus: { x: 0, y: 4, z: 0 }, scale: 0.9 },
    small:    { minX: -30, maxX: 30, minY: 1.2, maxY: 16, minZ: -2,  maxZ: 40, focus: { x: 0, y: 3, z: -11 }, scale: 0.6 },
};

/**
 * Camera zone for a preset. Unknown presets (new LED stages, custom layouts)
 * get the open-air zone, optionally narrowed by the preset's own `cameraZone`.
 * @param {string} presetKey
 * @param {object} [opts] { stageSize, cameraZone }
 */
export function getCameraBounds(presetKey, opts = {}) {
    let b = BOUNDS[presetKey];
    if (!b) b = (opts.stageSize === 'small') ? BOUNDS.small : BOUNDS.openair;
    const out = { ...b, focus: { ...b.focus }, ring: b.ring ? { ...b.ring } : null };
    if (opts.cameraZone && typeof opts.cameraZone === 'object') {
        for (const k of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ', 'scale']) {
            if (Number.isFinite(opts.cameraZone[k])) out[k] = opts.cameraZone[k];
        }
        if (opts.cameraZone.focus) out.focus = { ...out.focus, ...opts.cameraZone.focus };
    }
    return out;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Clamps a camera position into the audience zone. Returns a new object. */
export function clampToBounds(p, b) {
    let x = clamp(p.x, b.minX, b.maxX);
    let y = clamp(p.y, b.minY, b.maxY);
    let z = clamp(p.z, b.minZ, b.maxZ);
    if (b.ring) {
        const dx = x - b.ring.x, dz = z - b.ring.z;
        const r = Math.hypot(dx, dz);
        if (r < b.ring.minR) {
            const k = r > 1e-6 ? b.ring.minR / r : 0;
            x = k ? b.ring.x + dx * k : b.ring.x;
            z = k ? b.ring.z + dz * k : b.ring.z + b.ring.minR;
        }
    }
    return { x, y, z };
}

/** True if the point is inside the audience zone (with a small tolerance). */
export function isInBounds(p, b, eps = 1e-6) {
    const c = clampToBounds(p, b);
    return Math.abs(c.x - p.x) < eps && Math.abs(c.y - p.y) < eps && Math.abs(c.z - p.z) < eps;
}

// ─── Laser beam avoidance ─────────────────────────────────────────────────

/**
 * Closest distance from point p to a beam (ray segment from origin o along
 * unit direction d, length len). Returns { dist, px, py, pz } where p* is the
 * vector from the closest beam point to p.
 */
export function distanceToBeam(p, o, d, len = CAMERA_RULES.beamLength) {
    const vx = p.x - o.x, vy = p.y - o.y, vz = p.z - o.z;
    const tRaw = vx * d.x + vy * d.y + vz * d.z;
    const t = clamp(tRaw, 0, len);
    const px = vx - d.x * t, py = vy - d.y * t, pz = vz - d.z * t;
    return { dist: Math.hypot(px, py, pz), px, py, pz };
}

/**
 * Pushes a camera position out of all beams closer than `clearance`.
 * `beams` is a flat array [ox, oy, oz, dx, dy, dz, ...] (direction normalised).
 * Returns a new position; the push is capped at CAMERA_RULES.maxBeamPush.
 */
export function avoidBeams(p, beams, clearance = CAMERA_RULES.beamClearance) {
    if (!beams || beams.length < 6) return { x: p.x, y: p.y, z: p.z };
    let sx = 0, sy = 0, sz = 0;
    const o = { x: 0, y: 0, z: 0 }, d = { x: 0, y: 0, z: 0 };
    for (let i = 0; i + 5 < beams.length; i += 6) {
        o.x = beams[i]; o.y = beams[i + 1]; o.z = beams[i + 2];
        d.x = beams[i + 3]; d.y = beams[i + 4]; d.z = beams[i + 5];
        const r = distanceToBeam(p, o, d);
        if (r.dist >= clearance) continue;
        const need = clearance - r.dist;
        if (r.dist > 1e-4) {
            sx += (r.px / r.dist) * need; sy += (r.py / r.dist) * need; sz += (r.pz / r.dist) * need;
        } else {
            sy -= need; // exactly on the beam: drop below it
        }
    }
    const m = Math.hypot(sx, sy, sz);
    if (m > CAMERA_RULES.maxBeamPush) {
        const k = CAMERA_RULES.maxBeamPush / m;
        sx *= k; sy *= k; sz *= k;
    }
    return { x: p.x + sx, y: p.y + sy, z: p.z + sz };
}

/** Smallest distance from p to any beam (Infinity without beams). */
export function minBeamDistance(p, beams) {
    let best = Infinity;
    if (!beams) return best;
    const o = { x: 0, y: 0, z: 0 }, d = { x: 0, y: 0, z: 0 };
    for (let i = 0; i + 5 < beams.length; i += 6) {
        o.x = beams[i]; o.y = beams[i + 1]; o.z = beams[i + 2];
        d.x = beams[i + 3]; d.y = beams[i + 4]; d.z = beams[i + 5];
        best = Math.min(best, distanceToBeam(p, o, d).dist);
    }
    return best;
}

/** Final camera position: clamp, push out of beams, clamp again. */
export function safeCameraPosition(p, bounds, beams, clearance) {
    const a = clampToBounds(p, bounds);
    const b = avoidBeams(a, beams, clearance);
    return clampToBounds(b, bounds);
}

// ─── Cut timing ───────────────────────────────────────────────────────────

/** Shot clock: remembers when the last cut happened (seconds). */
export function createShotClock(now = 0) {
    return { lastCut: now, cuts: 0 };
}

/**
 * Whether a cut is allowed now.
 * reason: 'beat' (normal musical cut), 'section' (new song part),
 *         'drop', 'force' (user switched camera / mode).
 */
export function canCut(clock, now, reason = 'beat', rules = CAMERA_RULES) {
    if (reason === 'force') return true;
    const held = now - clock.lastCut;
    if (held < 0) return true; // time jumped back (seek): allow
    if (reason === 'drop') return held >= rules.dropMinShotSec;
    if (reason === 'section') return held >= rules.sectionMinShotSec;
    return held >= rules.minShotSec;
}

/** True when a shot has run long enough that the next downbeat should cut. */
export function shotOverdue(clock, now, rules = CAMERA_RULES) {
    return now - clock.lastCut >= rules.maxShotSec;
}

export function markCut(clock, now) {
    clock.lastCut = now;
    clock.cuts++;
    return clock;
}

/**
 * Picks the next shot index: never the current one and not one of the last
 * few, so the edit doesn't ping-pong between two angles.
 */
export function pickNextShot(count, current, recent = [], rand = Math.random) {
    if (count <= 1) return 0;
    const avoid = new Set([current, ...recent.slice(-Math.min(recent.length, Math.max(0, count - 2)))]);
    const options = [];
    for (let i = 0; i < count; i++) if (!avoid.has(i)) options.push(i);
    if (options.length === 0) return (current + 1) % count;
    return options[Math.floor(rand() * options.length) % options.length];
}

// ─── Shots ────────────────────────────────────────────────────────────────

/**
 * TV shots, relative to the audience zone: u = x across the zone (-1..1),
 * v = height (0 floor .. 1 top), w = depth (0 stage front .. 1 back of zone).
 * Look targets are offsets from the stage focus. Every shot is in front of
 * the stage by construction (w >= 0) — the old "behind the DJ booth" angles
 * are gone.
 */
const TV_SHOTS = [
    { u: -0.55, v: 0.05, w: 0.55, look: { x: 8, y: 6 } },    // wide front left, low
    { u: 0.55,  v: 0.05, w: 0.55, look: { x: -8, y: 6 } },   // wide front right, low
    { u: -0.95, v: 0.15, w: 0.25, look: { x: 10, y: 3 } },   // side profile left
    { u: 0.95,  v: 0.15, w: 0.25, look: { x: -10, y: 3 } },  // side profile right
    { u: -0.4,  v: 0.95, w: 0.7,  look: { x: 4, y: -3 } },   // high overview from the back
    { u: 0.7,   v: 0.3,  w: 0.75, look: { x: -6, y: 5 } },   // corner, diagonal through the show
    { u: 0.0,   v: 0.02, w: 0.08, look: { x: 0, y: 9 } },    // front of stage, looking up
    { u: -0.25, v: 0.05, w: 0.95, look: { x: 2, y: 7 } },    // far back, ground level
    { u: 0.3,   v: 0.6,  w: 0.9,  look: { x: -2, y: 2 } },   // FOH tower height
];

export const TV_SHOT_COUNT = TV_SHOTS.length;

/**
 * Named camera views for camera paths, in the same stage-independent form as
 * the TV shots: u, v, w = place in the audience zone, lx, ly = look target as
 * an offset from the stage focus. Views with u ≠ 0 stand on the right side;
 * "-links" / "-rechts" pick a side ("seite-links").
 */
export const CAMERA_VIEWS = {
    totale: { u: 0, v: 0.28, w: 0.7, lx: 0, ly: 4 },      // whole stage from the front
    weit: { u: 0, v: 0.08, w: 0.95, lx: 0, ly: 6 },       // far back, over the crowd
    hoch: { u: 0, v: 0.95, w: 0.95, lx: 0, ly: 0 },       // drone view from the back
    himmel: { u: 0, v: 0.08, w: 0.95, lx: 0, ly: 14 },    // far back, looking up (fireworks)
    graben: { u: 0, v: 0.06, w: 0.18, lx: 0, ly: 8 },     // front of the stage, looking up
    pult: { u: 0.15, v: 0.12, w: 0.25, lx: 0, ly: 1 },    // close to the DJ
    front: { u: 0.5, v: 0.08, w: 0.5, lx: -4, ly: 5 },    // in the crowd, slightly from the side
    ecke: { u: 0.75, v: 0.28, w: 0.7, lx: -4, ly: 4 },    // diagonal through the show
    seite: { u: 0.9, v: 0.15, w: 0.3, lx: -7, ly: 3 },    // from the side
    regie: { u: 0.25, v: 0.5, w: 0.85, lx: -1, ly: 2 },   // from the sound desk tower
};

/** The same view from the other side of the stage. */
export const mirrorView = v => ({ ...v, u: -v.u || 0, lx: -v.lx || 0 });

/**
 * Reads a view: a name ("totale", "seite-links") or { u, v, w, lx, ly }.
 * Returns the numbers, or null when it is not a view.
 */
export function parseView(view) {
    if (typeof view === 'string') {
        const m = /^([a-z]+?)(?:-(links|rechts))?$/.exec(view.trim().toLowerCase());
        const base = m && Object.hasOwn(CAMERA_VIEWS, m[1]) ? CAMERA_VIEWS[m[1]] : null;
        if (!base) return null;
        return m[2] === 'links' ? mirrorView(base) : { ...base };
    }
    if (!view || typeof view !== 'object' || ![view.u, view.v, view.w].every(Number.isFinite)) return null;
    const off = n => (Number.isFinite(n) ? clamp(n, -40, 40) : 0);
    return { u: clamp(view.u, -1, 1), v: clamp(view.v, 0, 1), w: clamp(view.w, 0, 1), lx: off(view.lx), ly: off(view.ly) };
}

/** Camera position and look target of a view in a stage's camera zone. */
export function viewPose(view, bounds) {
    const s = bounds.scale ?? 1;
    const f = bounds.focus;
    const y = bounds.minY + view.v * (bounds.maxY - bounds.minY);
    let pos;
    if (bounds.ring) {
        // Arena: place the camera around the ring, same angle spread
        const ang = view.u * Math.PI * 0.6;
        const r = bounds.ring.minR + view.w * (Math.min(bounds.maxZ, bounds.maxX) - bounds.ring.minR) * 0.8;
        pos = { x: bounds.ring.x + Math.sin(ang) * r, y, z: bounds.ring.z + Math.cos(ang) * r };
    } else {
        pos = {
            x: (bounds.minX + bounds.maxX) / 2 + view.u * (bounds.maxX - bounds.minX) / 2,
            y,
            z: bounds.minZ + view.w * (bounds.maxZ - bounds.minZ),
        };
    }
    return {
        pos: clampToBounds(pos, bounds),
        look: { x: f.x + (view.lx || 0) * s, y: Math.max(0, f.y + (view.ly || 0) * s), z: f.z },
    };
}

/** Builds absolute TV shots for a camera zone. */
export function buildTvShots(bounds) {
    return TV_SHOTS.map(sh => ({
        ...viewPose({ u: sh.u, v: sh.v, w: sh.w, lx: sh.look.x, ly: sh.look.y }, bounds),
        drift: 1.5 * (bounds.scale ?? 1) + 0.2,
    }));
}

/**
 * Smooth cinematic sweep target for the Auto-Cam, scaled to the zone.
 * mode 0..3 (wide orbit, low sweep, high overview, side pan).
 * Returns { pos, look } (pos not yet clamped / beam-checked).
 */
export function cinematicTarget(mode, t, { energy = 0, buildUp = 0 } = {}, bounds) {
    const s = bounds.scale ?? 1;
    const f = bounds.focus;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const hw = (bounds.maxX - bounds.minX) / 2;
    const depth = bounds.maxZ - bounds.minZ;
    const yr = bounds.maxY - bounds.minY;
    const front = bounds.ring ? bounds.ring.z + bounds.ring.minR : bounds.minZ;
    let pos, look;
    switch (((mode % 4) + 4) % 4) {
        case 0: { // wide slow orbit in front of the stage
            const a = Math.sin(t * 0.08) * 0.9;
            const r = depth * 0.55;
            pos = bounds.ring
                ? { x: Math.sin(t * 0.06) * (bounds.ring.minR + 12 * s), y: bounds.minY + yr * (0.35 + 0.15 * energy), z: Math.cos(t * 0.06) * (bounds.ring.minR + 12 * s) }
                : { x: cx + Math.sin(a) * Math.min(hw, r), y: bounds.minY + yr * (0.3 + 0.2 * energy), z: front + Math.cos(a) * r * 0.8 + depth * 0.15 };
            look = { x: f.x, y: f.y + buildUp * 2 * s, z: f.z };
            break;
        }
        case 1: // low dolly across the front rows
            pos = { x: cx + Math.sin(t * 0.1) * hw * 0.6, y: bounds.minY + Math.min(1.8, yr * 0.15), z: front + depth * (0.25 + 0.1 * Math.cos(t * 0.07)) };
            look = { x: f.x + Math.sin(t * 0.13) * 2 * s, y: f.y + 1 * s, z: f.z };
            break;
        case 2: // high overview from the back
            pos = { x: cx + Math.sin(t * 0.06) * hw * 0.5, y: bounds.minY + yr * (0.85 + 0.15 * buildUp), z: front + depth * 0.7 };
            look = { x: f.x, y: Math.max(0, f.y - 2 * s), z: f.z };
            break;
        default: { // slow side pan — switches side only with the mode
            const side = Math.sin(t * 0.03) >= 0 ? 1 : -1;
            pos = { x: cx + side * hw * 0.75, y: bounds.minY + yr * (0.2 + 0.1 * energy), z: front + depth * 0.2 };
            look = { x: f.x, y: f.y, z: f.z };
        }
    }
    return { pos, look };
}

/**
 * Crowd POV: indices of crowd members that make good viewpoints (in the zone,
 * facing the stage, not at the far edges).
 */
export function povCandidates(members, bounds, maxAbsX = CAMERA_RULES.povMaxAbsX) {
    const out = [];
    for (let i = 0; i < members.length; i++) {
        const m = members[i];
        if (!m) continue;
        if (Math.abs(m.x - bounds.focus.x) > maxAbsX && !bounds.ring) continue;
        if (!bounds.ring && m.z < bounds.minZ) continue;
        out.push(i);
    }
    return out.length ? out : members.map((_, i) => i);
}

/** Whether the crowd POV may hop to another person now. */
export function canPovHop(beatsSinceHop, secondsSinceHop, isDrop = false, rules = CAMERA_RULES) {
    if (secondsSinceHop < (isDrop ? rules.dropMinShotSec : rules.povMinHopSec)) return false;
    return isDrop || beatsSinceHop >= rules.povHopBeats;
}
