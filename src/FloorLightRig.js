/**
 * src/FloorLightRig.js
 *
 * The lights on the floor as 3D objects: uplights (a can on the floor with a
 * soft beam up through the haze and a light pool around it) and pixel tubes
 * (standing LED tubes that fill up on the drums). Positions come from
 * getFloorRigLayout (src/StageLayouts.js), the behaviour from
 * src/FloorLightShow.js, so this file only builds meshes and applies values.
 */
import * as THREE from 'three';
import { floorLightFrame, tubeFrame } from './FloorLightShow.js';
import { createConeBeamMaterial, createFloorPoolMaterial, createPixelTubeMaterial } from './BeamMaterials.js';

const BEAM_ANGLE = 0.11;   // half opening angle (rad), ~12.5° beam
const BASE_TILT = 0.12;    // lean towards the crowd, so the beams are seen from the front

export class FloorLightRig {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.group.name = 'floor-lights';
        scene.add(this.group);
        this.uplights = [];
        this.tubes = [];
        this._geos = [];
        this._color = new THREE.Color();
        this._bodyMat = new THREE.MeshStandardMaterial({ color: 0x15151a, roughness: 0.55, metalness: 0.5 });
    }

    get count() { return this.uplights.length; }

    clear() {
        for (const u of this.uplights) { u.beamMat.dispose(); u.poolMat.dispose(); u.lensMat.dispose(); }
        for (const t of this.tubes) t.mat.dispose();
        for (const g of this._geos) g.dispose();
        this._geos = [];
        this.group.clear();
        this.uplights = [];
        this.tubes = [];
    }

    /**
     * @param layout from getFloorRigLayout()
     * @param {{uplights?: boolean, tubes?: boolean}} show which parts are switched on
     */
    build(layout, { uplights = true, tubes = true } = {}) {
        this.clear();
        if (!layout) return;
        const bodyGeo = this._keep(new THREE.CylinderGeometry(0.32, 0.38, 0.34, 14));
        const lensGeo = this._keep(new THREE.CircleGeometry(0.24, 18));
        const poolGeo = this._keep(new THREE.CircleGeometry(1, 28));
        const beamGeos = new Map();
        const beamGeo = len => {
            const key = Math.round(len * 10);
            if (!beamGeos.has(key)) {
                const g = new THREE.CylinderGeometry(Math.tan(BEAM_ANGLE) * len + 0.18, 0.18, len, 22, 1, true);
                g.translate(0, len / 2, 0); // origin at the lens
                beamGeos.set(key, this._keep(g));
            }
            return beamGeos.get(key);
        };

        if (uplights) {
            for (const s of layout.uplights || []) {
                const g = new THREE.Group();
                g.position.set(s.x, s.y || 0, s.z);
                if (Number.isFinite(s.aimOut)) g.rotation.y = Math.PI / 2 - s.aimOut;

                const body = new THREE.Mesh(bodyGeo, this._bodyMat);
                body.position.y = 0.17;
                g.add(body);

                const head = new THREE.Group();   // pan/tilt pivot at the lens
                head.position.y = 0.35;
                g.add(head);

                const lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
                const lens = new THREE.Mesh(lensGeo, lensMat);
                lens.rotation.x = -Math.PI / 2;
                lens.position.y = 0.005;
                head.add(lens);

                const beamMat = createConeBeamMaterial();
                const beam = new THREE.Mesh(beamGeo(s.beamLen || 24), beamMat);
                beam.renderOrder = 2;
                head.add(beam);

                // light pool on the floor around the fixture (wider in small rooms)
                const poolMat = createFloorPoolMaterial(0.55);
                const pool = new THREE.Mesh(poolGeo, poolMat);
                pool.rotation.x = -Math.PI / 2;
                pool.position.y = 0.03;
                const r = (s.beamLen || 24) < 6 ? 1.4 : 2.6;
                pool.scale.set(r, r, 1);
                g.add(pool);

                this.group.add(g);
                this.uplights.push({ group: g, head, beamMat, poolMat, lensMat, level: 0, pan: 0, tilt: 0 });
            }
        }

        if (tubes) {
            for (const s of layout.tubes || []) {
                const h = s.h || 3.5;
                const geo = this._keep(new THREE.CylinderGeometry(0.075, 0.075, h, 10, 1));
                geo.translate(0, h / 2, 0);
                const mat = createPixelTubeMaterial(Math.max(6, Math.round(h * 4)));
                const mesh = new THREE.Mesh(geo, mat);
                mesh.position.set(s.x, s.y || 0, s.z);
                this.group.add(mesh);
                this.tubes.push({ mesh, mat, level: 0, fill: 1 });
            }
        }
    }

    /**
     * @param cue light cue (makeLightCue)
     * @param {{mode, intensity, tubeIntensity, colorAt:(i, n, hueShift, target:THREE.Color)=>THREE.Color, dt}} o
     */
    update(cue, { mode = 'auto', intensity = 1, tubeIntensity = 1, colorAt, dt = 1 / 60 } = {}) {
        const n = this.uplights.length;
        const kMove = 1 - Math.exp(-dt * 9);      // smooth pan/tilt
        const kFall = 1 - Math.exp(-dt * 9);      // flashes fall off, rise instantly
        const col = this._color;
        for (let i = 0; i < n; i++) {
            const u = this.uplights[i];
            const f = floorLightFrame(i, n, cue, { mode, intensity });
            u.level = f.level > u.level ? f.level : u.level + (f.level - u.level) * kFall;
            u.pan += (f.pan - u.pan) * kMove;
            u.tilt += (f.tilt - u.tilt) * kMove;
            u.head.rotation.set(BASE_TILT + u.tilt, 0, -u.pan, 'ZXY');

            if (colorAt) colorAt(i, n, f.hueShift, col); else col.setRGB(1, 1, 1);
            u.beamMat.uniforms.uColor.value.copy(col);
            u.beamMat.uniforms.uLevel.value = u.level;
            u.poolMat.uniforms.uColor.value.copy(col);
            u.poolMat.uniforms.uLevel.value = u.level;
            u.lensMat.color.copy(col).multiplyScalar(0.15 + u.level * 2.2);
        }
        const m = this.tubes.length;
        for (let i = 0; i < m; i++) {
            const tb = this.tubes[i];
            const f = tubeFrame(i, m, cue, { intensity: tubeIntensity });
            tb.level = f.level > tb.level ? f.level : tb.level + (f.level - tb.level) * kFall;
            tb.fill = f.fill > tb.fill ? f.fill : tb.fill + (f.fill - tb.fill) * kFall;
            if (colorAt) colorAt(i + 3, m, 0, col); else col.setRGB(1, 1, 1);
            tb.mat.uniforms.uColor.value.copy(col);
            tb.mat.uniforms.uLevel.value = tb.level;
            tb.mat.uniforms.uFill.value = tb.fill;
        }
    }

    /** Current values per uplight, for DMX / debugging: [{level, pan, tilt, r, g, b}]. */
    snapshot() {
        return this.uplights.map(u => {
            const c = u.beamMat.uniforms.uColor.value;
            return { level: u.level, pan: u.pan, tilt: u.tilt, r: c.r, g: c.g, b: c.b };
        });
    }

    /** Uplights as lamps for the halos: [{pos, dir, color, isLaser, level}] (records are reused). */
    lamps() {
        if (!this.group.visible) return [];
        return this.uplights.map(u => {
            const l = u.lamp || (u.lamp = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), color: u.beamMat.uniforms.uColor.value, isLaser: false, level: 0 });
            u.head.getWorldPosition(l.pos);
            l.dir.set(0, 1, 0).transformDirection(u.head.matrixWorld);
            l.level = Math.min(1, u.level) * 0.6;
            return l;
        });
    }

    _keep(g) { this._geos.push(g); return g; }
}
