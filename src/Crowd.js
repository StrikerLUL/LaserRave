// ── Crowd: instanced silhouettes ─────────────────────────────────────────────
// The crowd used to be one Mesh with two cloned materials per person (200 draw
// calls and 400 materials in the arena). Now it is two InstancedMeshes, one for
// "arms down" and one for "arms up", so the whole crowd costs two draw calls.
//
// main.js keeps working with crowdObjects entries as before: every entry has a
// light `mesh` stand-in (position, rotation, visible, material) and `matDown` /
// `matUp` with a `color`. CrowdInstances.sync() copies them into the instances.
//
// The material is lit (Lambert): spotlights and moving-head shadows fall on
// the crowd, while the beam colour from updateCrowdLighting is added on top as
// glow, so the "volumetric crowd lighting" look stays the same.

import * as THREE from 'three';
import { getStagePlan } from './stages/index.js';
import { generateConcentricCrowd, generateCompactDancefloor } from './StagePresets.js';

export const CROWD_AMBIENT = 0x1a1824;

/** n people in a rectangle, at least about an arm's length apart. */
function scatter(out, { x0, x1, z0, z1, n }, rand) {
    for (let i = 0; i < n; i++) {
        let best = null, bestD = -1;
        for (let k = 0; k < 14; k++) { // best of 14 tries: the one farthest from everyone
            const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0);
            let d = Infinity;
            for (const o of out) d = Math.min(d, Math.hypot(o.x - x, (o.z - z) * 1.6));
            if (d > bestD) { bestD = d; best = { x, z }; }
        }
        out.push({ ...best, rotY: (rand() - 0.5) * 0.5, jumpHeight: 0.3 + rand() * 0.4 });
    }
}

/** Positions for a stage preset: [{x, z, rotY, jumpHeight}] (pure, testable). */
export function createCrowdLayout(presetKey, rand = Math.random) {
    const out = [];
    const plan = getStagePlan(presetKey);
    if (presetKey === 'arena') { // rings start behind the uplights and flames at the stage edge
        for (const m of generateConcentricCrowd(200, 10.6, 29.0, 6)) {
            out.push({ x: m.x, z: m.z, rotY: m.lookAtStageAngle, jumpHeight: 0.35 + rand() * 0.45 });
        }
    } else if (presetKey === 'basement') {
        for (const m of generateCompactDancefloor(30, 8.0, 8.0, 0.4)) {
            // the front quarter of the room belongs to the DJ and the flames
            out.push({ x: m.x * 0.8, z: 1.05 + m.z * 0.55, rotY: (rand() - 0.5) * 0.5, jumpHeight: 0.2 + rand() * 0.3 });
        }
    } else if (presetKey === 'berghain') {
        scatter(out, { x0: -10, x1: 10, z0: -8, z1: 9, n: 60 }, rand);
    } else if (plan && plan.crowd) {
        scatter(out, plan.crowd, rand);
    } else {
        for (let i = 0; i < 180; i++) {
            const row = Math.floor(i / 30), col = i % 30;
            out.push({
                x: -48 + (col / 29) * 96 + (rand() - 0.5) * 1.6,
                z: 16 + row * 4.8 + (rand() - 0.5) * 1.6,
                rotY: (rand() - 0.5) * 0.25,
                jumpHeight: 0.35 + rand() * 0.45,
            });
        }
    }
    return out;
}

/** One crowd entry in the shape main.js expects. */
export function makeCrowdMember(spot, baseColor, rand = Math.random) {
    const matDown = { color: new THREE.Color(baseColor) };
    const matUp = { color: new THREE.Color(baseColor) };
    const mesh = {
        position: new THREE.Vector3(spot.x, 0.95, spot.z),
        rotation: new THREE.Euler(0, spot.rotY, 0),
        visible: true,
        material: matDown,
        receiveShadow: true,
    };
    return {
        mesh, matDown, matUp,
        baseY: 0.95,
        phase: rand() * Math.PI * 2,
        jumpHeight: spot.jumpHeight,
        armsUpPossible: rand() > 0.18,
        isUp: false,
    };
}

function drawSilhouette(up) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(64, up ? 52 : 45, 18, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(20, 128); g.quadraticCurveTo(64, up ? 75 : 68, 108, 128); g.fill();
    if (up) {
        g.beginPath(); g.lineWidth = 12; g.strokeStyle = '#ffffff'; g.lineCap = 'round';
        g.moveTo(32, 98); g.lineTo(12, 22); g.moveTo(96, 98); g.lineTo(116, 22); g.stroke();
    } else {
        g.beginPath(); g.arc(28, 92, 8, 0, Math.PI * 2); g.arc(100, 92, 8, 0, Math.PI * 2); g.fill();
    }
    return new THREE.CanvasTexture(c);
}

/**
 * Lambert material whose instance colour is added as glow (emissive) instead
 * of tinting the diffuse colour. Real lights still light the dark base colour
 * and shadows fall on it.
 */
function makeCrowdMaterial(tex) {
    const m = new THREE.MeshLambertMaterial({
        map: tex, color: 0x3a3848, alphaTest: 0.5, side: THREE.DoubleSide,
    });
    m.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <color_fragment>', '')
            .replace('#include <emissivemap_fragment>',
                '#include <emissivemap_fragment>\n#ifdef USE_INSTANCING_COLOR\n totalEmissiveRadiance += vColor * diffuseColor.a;\n#endif');
    };
    m.customProgramCacheKey = () => 'laserrave-crowd';
    return m;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);

export class CrowdInstances {
    constructor(scene, capacity = 256) {
        this.scene = scene;
        this.geo = new THREE.PlaneGeometry(1.9, 1.9);
        this.capacity = 0;
        this.down = null;
        this.up = null;
        this._ensure(capacity);
    }

    _make(tex) {
        const im = new THREE.InstancedMesh(this.geo, makeCrowdMaterial(tex), this.capacity);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
        im.instanceColor.setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.frustumCulled = false; // instances spread far beyond the plane's bounds
        im.castShadow = true;
        im.receiveShadow = true;
        im.name = 'crowd';
        return im;
    }

    _ensure(n) {
        if (n <= this.capacity) return;
        const texDown = this.down ? this.down.material.map : (typeof document !== 'undefined' ? drawSilhouette(false) : null);
        const texUp = this.up ? this.up.material.map : (typeof document !== 'undefined' ? drawSilhouette(true) : null);
        if (this.down) { this.scene.remove(this.down); this.down.dispose(); }
        if (this.up) { this.scene.remove(this.up); this.up.dispose(); }
        this.capacity = Math.max(n, this.capacity * 2, 16);
        this.down = this._make(texDown);
        this.up = this._make(texUp);
        this.scene.add(this.down);
        this.scene.add(this.up);
    }

    /** Copies the stand-ins into the two instanced meshes. Returns {down, up} counts. */
    sync(members) {
        this._ensure(members.length);
        let nd = 0, nu = 0;
        for (let i = 0; i < members.length; i++) {
            const c = members[i];
            const p = c.mesh;
            if (!p || !p.visible) continue;
            const isUp = p.material === c.matUp;
            const target = isUp ? this.up : this.down;
            const k = isUp ? nu++ : nd++;
            _q.setFromEuler(p.rotation);
            _m.compose(p.position, _q, _s);
            target.setMatrixAt(k, _m);
            const col = (isUp ? c.matUp : c.matDown).color;
            target.instanceColor.setXYZ(k, col.r, col.g, col.b);
        }
        this.down.count = nd; this.up.count = nu;
        this.down.instanceMatrix.needsUpdate = true; this.up.instanceMatrix.needsUpdate = true;
        this.down.instanceColor.needsUpdate = true; this.up.instanceColor.needsUpdate = true;
        return { down: nd, up: nu };
    }

    setVisible(v) { this.down.visible = v; this.up.visible = v; }
}
