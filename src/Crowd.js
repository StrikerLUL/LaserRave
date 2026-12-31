// ── Crowd: where people stand and how they get on the screen ─────────────────
// The whole crowd is one InstancedMesh (one draw call): a card per person plus
// two arms that bend (src/CrowdFigure.js). How they move: src/CrowdMotion.js,
// arms: src/CrowdGestures.js, moshpit: src/Moshpit.js.
//
// Every person is an entry in crowdObjects with a light `mesh` stand-in
// (position, rotation, visible), a `color` (light of the beams that hit them)
// and `arms` (angles). CrowdInstances.sync() copies them into the instances
// and turns every card to the camera, so nobody is thin from the side.

import * as THREE from 'three';
import { getStagePlan } from './stages/index.js';
import { generateConcentricCrowd, generateCompactDancefloor } from './StagePresets.js';
import { handOffset } from './CrowdGestures.js';
import { drawFigures, makeFigureGeometry, makeFigureMaterial, FIGURES } from './CrowdFigure.js';

export const CROWD_AMBIENT = 0x1a1824;
/** Square metres per person in the thick of it. */
const ROOM = 1.7;
const MAX_PEOPLE = 900;

/**
 * About n people in a rectangle, close together at the front in the middle and
 * looser to the back and the sides, about an arm's length from each other.
 */
function fillArea(out, { x0, x1, z0, z1, n }, rand) {
    const w = x1 - x0, d = z1 - z0;
    const step = Math.sqrt(Math.min(ROOM, (w * d) / n * 0.8)); // more places than people
    const cols = Math.floor(w / step), rows = Math.floor(d / (step * 0.95)) + 1;
    const places = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = x0 + ((c + (r % 2 ? 0.75 : 0.25)) / cols) * w + (rand() - 0.5) * step * 0.7;
        const z = z0 + (rows > 1 ? r / (rows - 1) : 0.5) * d;
        const side = Math.abs((x - (x0 + x1) / 2) / (w / 2)), back = (z - z0) / d;
        places.push({ x: Math.min(x1, Math.max(x0, x)), z: Math.min(z1, Math.max(z0, z + (rand() - 0.5) * step * 0.7)), want: side * side * 0.9 + back * 0.7 + rand() * 0.75 });
    }
    places.sort((a, b) => a.want - b.want);
    for (const p of places.slice(0, n)) out.push({ x: p.x, z: p.z, rotY: (rand() - 0.5) * 0.5, jumpHeight: 0.3 + rand() * 0.4 });
}

/**
 * Places for a stage preset: [{x, z, rotY, jumpHeight}] (pure, testable).
 * rotY: where the back of the person points (0 = away from the stage).
 * @param {number} [amount] 0.2 … 1, the slider „Größe der Menge“
 */
export function createCrowdLayout(presetKey, rand = Math.random, amount = 1) {
    const out = [];
    const plan = getStagePlan(presetKey);
    const many = n => Math.max(4, Math.min(MAX_PEOPLE, Math.round(n * Math.min(1, Math.max(0.2, amount)))));
    if (presetKey === 'arena') { // rings start behind the uplights and flames at the stage edge
        for (const m of generateConcentricCrowd(many(700), 10.6, 29.0, 12)) {
            const a = Math.atan2(m.z, m.x), r = m.distanceToCenter + (rand() - 0.5) * 0.7, b = a + (rand() - 0.5) * 0.03;
            const rr = Math.max(10.6, Math.min(29, r));
            out.push({ x: Math.cos(b) * rr, z: Math.sin(b) * rr, rotY: Math.PI / 2 - b, jumpHeight: 0.35 + rand() * 0.45 });
        }
    } else if (presetKey === 'basement') {
        for (const m of generateCompactDancefloor(many(34), 8.0, 8.0, 0.4)) {
            // the front quarter of the room belongs to the DJ and the flames
            out.push({ x: m.x * 0.8, z: 1.05 + m.z * 0.55, rotY: (rand() - 0.5) * 0.5, jumpHeight: 0.2 + rand() * 0.3 });
        }
    } else if (presetKey === 'berghain') {
        fillArea(out, { x0: -10, x1: 10, z0: -8, z1: 9, n: many(170) }, rand);
    } else if (plan && plan.crowd) {
        fillArea(out, { ...plan.crowd, n: many(plan.crowd.n * 2.8) }, rand);
    } else {
        fillArea(out, { x0: -48, x1: 48, z0: 15.5, z1: 42, n: many(MAX_PEOPLE) }, rand);
    }
    return out;
}

/** One person: stand-in for main.js, own place, looks and arms. */
export function makeCrowdMember(spot, baseColor, rand = Math.random) {
    const mesh = {
        position: new THREE.Vector3(spot.x, 0.95, spot.z),
        rotation: new THREE.Euler(0, spot.rotY, 0),
        visible: true,
        receiveShadow: true,
    };
    return {
        mesh,
        color: new THREE.Color(baseColor),
        home: { x: spot.x, z: spot.z },
        baseY: 0.95,
        phase: rand() * Math.PI * 2,
        jumpHeight: spot.jumpHeight,
        style: rand(),
        speed: 7 + rand() * 9, // how fast the arms follow
        armsUpPossible: rand() > 0.08,
        arms: new Float32Array([0.1, 0.05, 0.1, 0.05]),
        phone: false,          // holds up a phone right now
        pit: 0,                // in the moshpit, 0..1
        front: false,          // the camera sees the face
        hand: new THREE.Vector3(spot.x, 2, spot.z), // right hand, for the phone light
        look: { kind: Math.floor(rand() * FIGURES) % FIGURES, skin: Math.pow(rand(), 1.6), shirt: rand(), size: 0.93 + rand() * 0.12 },
    };
}

export class CrowdInstances {
    constructor(scene, capacity = 256) {
        this.scene = scene;
        this.stageLight = { uStageLight: { value: new THREE.Color(0, 0, 0) }, uStageZ: { value: -20 } };
        this.tex = typeof document !== 'undefined' ? drawFigures() : null;
        this.capacity = 0;
        this.people = null;
        this._ensure(capacity);
    }

    _ensure(n) {
        if (n <= this.capacity) return;
        if (this.people) { this.scene.remove(this.people); this.people.geometry.dispose(); this.people.material.dispose(); this.people.dispose(); }
        this.capacity = Math.max(n, 16);
        const geo = makeFigureGeometry();
        for (const name of ['aArms', 'aLook']) {
            const a = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
            a.setUsage(THREE.DynamicDrawUsage);
            geo.setAttribute(name, a);
        }
        const im = new THREE.InstancedMesh(geo, makeFigureMaterial(this.tex, this.stageLight), this.capacity);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
        im.instanceColor.setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.frustumCulled = false; // instances spread far beyond the card's bounds
        im.castShadow = true;
        im.receiveShadow = true;
        im.name = 'crowd';
        this.people = im;
        this.scene.add(im);
    }

    /** Copies the people into the instances, turned to the camera at `eye`. Returns how many are drawn. */
    sync(members, eye = null) {
        this._ensure(members.length);
        const { people } = this;
        const mat = people.instanceMatrix.array, arms = people.geometry.attributes.aArms.array;
        const look = people.geometry.attributes.aLook.array, col = people.instanceColor.array;
        let n = 0;
        for (const c of members) {
            const p = c.mesh.position;
            if (!c.mesh.visible) continue;
            // unit vector to the camera on the floor, and how much the back points there
            let tx = eye ? eye.x - p.x : 0, tz = eye ? eye.z - p.z : 1;
            const len = Math.hypot(tx, tz) || 1;
            tx /= len; tz /= len;
            const back = tx * Math.sin(c.mesh.rotation.y) + tz * Math.cos(c.mesh.rotation.y);
            c.front = back < 0;
            // from the side a person is less wide; the lean goes the same way in the world from both sides
            const s = c.look.size, w = s * (0.7 + 0.3 * Math.abs(back)), lean = c.front ? -c.mesh.rotation.z : c.mesh.rotation.z;
            const cs = Math.cos(lean), sn = Math.sin(lean);
            const o = n * 16;
            mat[o] = tz * cs * w; mat[o + 1] = sn * w; mat[o + 2] = -tx * cs * w; mat[o + 3] = 0;
            mat[o + 4] = -tz * sn * s; mat[o + 5] = cs * s; mat[o + 6] = tx * sn * s; mat[o + 7] = 0;
            mat[o + 8] = tx; mat[o + 9] = 0; mat[o + 10] = tz; mat[o + 11] = 0;
            // small people stand on the floor too
            mat[o + 12] = p.x; mat[o + 13] = p.y - 0.95 * (1 - s); mat[o + 14] = p.z; mat[o + 15] = 1;
            const a = n * 4, A = c.arms, f = c.front ? 2 : 0; // seen from the front, left and right change places
            arms[a] = A[f]; arms[a + 1] = A[f + 1]; arms[a + 2] = A[2 - f]; arms[a + 3] = A[3 - f];
            look[a] = c.look.kind; look[a + 1] = c.front ? 1 : 0; look[a + 2] = c.look.skin; look[a + 3] = c.look.shirt;
            col[n * 3] = c.color.r; col[n * 3 + 1] = c.color.g; col[n * 3 + 2] = c.color.b;
            if (c.phone || c.phoneLevel > 0.01) {
                const [hx, hy] = handOffset(A), x = c.front ? -hx : hx;
                c.hand.set(p.x + mat[o] * x + mat[o + 4] * hy + tx * 0.05, mat[o + 13] + mat[o + 1] * x + mat[o + 5] * hy, p.z + mat[o + 2] * x + mat[o + 6] * hy + tz * 0.05);
            }
            n++;
        }
        people.count = n;
        for (const at of [people.instanceMatrix, people.instanceColor, people.geometry.attributes.aArms, people.geometry.attributes.aLook]) at.needsUpdate = true;
        return n;
    }

    /** Light from the stage (or from the middle of the arena): colour and where it comes from. */
    setStageLight(color, stageZ = -20) {
        this.stageLight.uStageLight.value.copy(color);
        this.stageLight.uStageZ.value = stageZ;
    }

    setVisible(v) { this.people.visible = v; }
}
