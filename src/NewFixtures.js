import * as THREE from 'three';
import { makeLightCue, floorLightFrame } from './FloorLightShow.js';
import { createSheetBeamMaterial } from './BeamMaterials.js';

const TAU = Math.PI * 2;

let _glareTex = null;
/** Soft round glow: without a picture the glare plane showed as a hard white square. */
function glareTexture() {
    if (_glareTex || typeof document === 'undefined') return _glareTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.12, 'rgba(255,255,255,0.62)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.2)');
    r.addColorStop(0.7, 'rgba(255,255,255,0.04)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    _glareTex = new THREE.CanvasTexture(c);
    return _glareTex;
}

/**
 * LED bars, strobe blinders and kinetic lights.
 * (The pixel tubes moved to src/FloorLightRig.js together with the uplights.)
 *
 * All of them read the shared light cue (src/FloorLightShow.js): same song
 * part, same beat grid, same blackout and same colours as lasers and floor
 * lights. Before, the LED bars switched looks every 5 seconds, chased at a
 * fixed speed, jumped to random colours on kicks and kept shining during a
 * blackout; their 30 m beam planes went straight through the floor.
 */
export class FixtureManager {
    constructor(scene, CFG) {
        this.scene = scene;
        this.CFG = CFG;

        this.ledBarObjects = [];
        this.strobeBlinderObjects = [];
        this.kineticLightObjects = [];

        this.ledBarsEnabled = true;
        this.strobeBlindersEnabled = true;
        this.kineticLightsEnabled = true;

        // stage dependent (applyLayout): bar row, ceiling of indoor stages
        this.layout = { bars: { y: 10, z: -5, halfW: 28, count: 8 }, ceiling: null };
        this._col = new THREE.Color();
    }

    initAll() {
        this.initLedBars();
        this.initStrobeBlinders();
        this.initKineticLights();
    }

    /** Re-places everything for a stage (getFloorRigLayout from src/StageLayouts.js). */
    applyLayout(layout) {
        if (!layout) return;
        // bars / blinders / kinetic balls bring exact positions: each one hangs below a truss
        this.layout = {
            bars: layout.bars || this.layout.bars, blinders: layout.blinders || null,
            kinetic: layout.kinetic || null, ceiling: layout.ceiling ?? null,
        };
        this.initAll();
    }

    initLedBars() {
        this.ledBarObjects.forEach(lb => { this.scene.remove(lb.group); lb.beamMat.dispose(); lb.mat.dispose(); });
        this.ledBarObjects.length = 0;

        const { y: rowY, z: rowZ, halfW, count: n, points, width } = this.layout.bars;
        const barW = width || Math.min(4, (halfW * 2) / Math.max(1, n) * 0.6);
        const spots = points || Array.from({ length: n }, (_, i) => ({ x: n > 1 ? -halfW + (i / (n - 1)) * halfW * 2 : 0, y: rowY, z: rowZ, ry: 0 }));
        const geo = new THREE.BoxGeometry(barW, 0.3, 0.3);
        // the light sheet ends at the floor instead of 20 m below it
        const len = Math.max(1.2, rowY * 1.05);
        const beamGeo = new THREE.PlaneGeometry(barW * 1.2, len);
        beamGeo.translate(0, -len / 2, 0);
        for (const { x, y, z, ry = 0 } of spots) {
            const group = new THREE.Group();
            group.position.set(x, y, z);
            group.rotation.set(0, ry, 0, 'YXZ');

            const mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x000000, roughness: 0.2 });
            group.add(new THREE.Mesh(geo, mat));

            const beamMat = createSheetBeamMaterial(0.32);
            const beam = new THREE.Mesh(beamGeo, beamMat);
            group.add(beam);

            this.scene.add(group);
            this.ledBarObjects.push({ group, beam, mat, beamMat, startX: x, level: 0 });
        }
    }

    initStrobeBlinders() {
        this.strobeBlinderObjects.forEach(sb => this.scene.remove(sb.mesh));
        this.strobeBlinderObjects.length = 0;

        const ceil = this.layout.ceiling;
        const low = ceil !== null && ceil < 8;
        const set = this.layout.blinders || { w: 2.4, h: 1.2, points: [-12, -4, 4, 12].map(x => ({ x, y: 7, z: -6, ry: 0 })) };
        const geo = new THREE.BoxGeometry(set.w, set.h, 0.5);
        for (const { x, y, z, ry = 0 } of set.points) {
            const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.1 });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(x, y, z);
            mesh.rotation.y = ry;

            // Real light source to illuminate stage
            const light = new THREE.PointLight(0xffffff, 0, 150, 1.5);
            mesh.add(light);

            // Fake glare/flare plane
            const glareGeo = new THREE.PlaneGeometry(low ? 9 : 20, low ? 9 : 20);
            const glareMat = new THREE.MeshBasicMaterial({
                color: 0xffffff, transparent: true, opacity: 0.0, map: glareTexture(),
                blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
            });
            const glareMesh = new THREE.Mesh(glareGeo, glareMat);
            glareMesh.position.z = 1;
            mesh.add(glareMesh);

            this.scene.add(mesh);
            this.strobeBlinderObjects.push({ mesh, mat, light, glareMat });
        }
    }

    initKineticLights() {
        this.kineticLightObjects.forEach(kl => { this.scene.remove(kl.mesh); this.scene.remove(kl.cable); });
        this.kineticLightObjects.length = 0;

        const k = this.layout.kinetic || {
            points: Array.from({ length: 16 }, (_, i) => ({ x: -22.5 + i * 3, z: -9 })), topY: 16, baseY: 12.6, travel: 2.5, r: 0.6,
        };
        const geo = new THREE.SphereGeometry(k.r, 16, 16);
        // unit cable hanging down from its top end, stretched to the ball every frame
        const cableGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 4).translate(0, -0.5, 0);
        const cableMat = this._cableMat || (this._cableMat = new THREE.MeshBasicMaterial({ color: 0x1c1c22 }));
        k.points.forEach(({ x, z }, i) => {
            const mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x000000 });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(x, k.baseY, z);
            this.scene.add(mesh);
            const cable = new THREE.Mesh(cableGeo, cableMat);
            cable.position.set(x, k.topY, z);
            cable.scale.y = k.topY - k.baseY;
            this.scene.add(cable);
            this.kineticLightObjects.push({ mesh, cable, mat, baseX: x, baseZ: z, baseY: k.baseY, topY: k.topY, travel: k.travel, startOffset: i * 0.4 });
        });
    }

    update(state) {
        const { energy, isSilent, isPeakDrop, buildUp, secPat, beatState, playing } = state;
        const cue = state.cue || makeLightCue({ playing, isSilent, energy, buildUp, isPeakDrop, beat: (state.t || 0) * 2, time: state.t || 0 });
        const dt = state.dt || 1 / 60;
        const col = this._col;
        const colorAt = state.colorAt || ((i, n, s, target) => target.set((this.CFG.themes[this.CFG.theme] || [0xffffff])[i % (this.CFG.themes[this.CFG.theme] || [1]).length]));
        const kFall = 1 - Math.exp(-dt * 10);
        const kMove = 1 - Math.exp(-dt * 6);

        if (this.ledBarObjects.length > 0) {
            const elToggle = document.getElementById('param-ledbars');
            const isEnabled = elToggle ? elToggle.checked : true;
            const n = this.ledBarObjects.length;

            this.ledBarObjects.forEach((lb, i) => {
                lb.group.visible = isEnabled;
                if (!isEnabled) return;

                // Same look as the floor lights (chase in verses, fan in drops …),
                // mirrored: the bars hang from above and swing over the crowd.
                const f = floorLightFrame(i, n, cue, { mode: this.CFG.floorMode || 'auto', intensity: 1 });
                lb.level = f.level > lb.level ? f.level : lb.level + (f.level - lb.level) * kFall;
                const swing = cue.part === 'drop' ? Math.sin(TAU * cue.bar * 0.5 + i * 0.6) * 0.35
                    : cue.part === 'idle' ? 0.15 : Math.sin(TAU * cue.bar * 0.25 + i * 0.4) * 0.2;
                lb.group.rotation.x += (swing - lb.group.rotation.x) * kMove;
                // only the light fans out sideways: the bar itself is clamped to its truss
                lb.beam.rotation.z += (f.pan * 0.8 - lb.beam.rotation.z) * kMove;

                colorAt(i + 1, n, f.hueShift, col);
                lb.mat.color.copy(col);
                lb.mat.emissive.copy(col);
                lb.mat.emissiveIntensity = 0.2 + lb.level * 4.0;
                lb.beamMat.uniforms.uColor.value.copy(col);
                lb.beamMat.uniforms.uLevel.value = lb.level;
            });
        }

        if (this.strobeBlinderObjects.length > 0) {
            const elToggle = document.getElementById('param-strobes');
            const isEnabled = elToggle ? elToggle.checked : true;
            const elSlider = document.getElementById('param-strobe-intensity');
            const strobeMax = elSlider ? parseInt(elSlider.value) : 50;

            // Blitz-Schutz: a new blinder hit only when the guard allows a flash
            let blinderGate = 1;
            if (state.flashGuard && playing) {
                const wants = (isPeakDrop && (state.kickHit || 0) > 0.35) || (buildUp > 0.7 && (state.snareHit || 0) > 0.35);
                if (wants && !this._blinderHeld) this._blinderHeld = state.flashGuard.allow(state.nowSec ?? performance.now() / 1000) ? 'on' : 'off';
                else if (!wants) this._blinderHeld = null;
                if (this._blinderHeld === 'off') blinderGate = 0;
            }
            this.strobeBlinderObjects.forEach((sb) => {
                sb.mesh.visible = isEnabled;
                if (!isEnabled) return;

                // Blinders hit on the drums: on every kick in the drop, on
                // the snares in a build-up, never during a blackout.
                const kh = state.kickHit || 0, sh = state.snareHit || 0;
                let amount = 0;
                if (playing && isPeakDrop) {
                    amount = kh > 0.35 ? kh : 0;
                } else if (playing && buildUp > 0.7) {
                    amount = sh > 0.35 ? sh * 0.6 : 0;
                } else if (playing && secPat === 'strobe' && beatState && beatState.strobeOn) {
                    amount = 0.6;
                }
                amount *= cue.master * blinderGate;
                const intensity = strobeMax * amount;
                // bright enough to bloom, but the stage behind stays visible
                sb.mat.emissiveIntensity = intensity * 0.16;
                sb.light.intensity = intensity * 3.0;  // lights up the stage on the hit
                sb.glareMat.opacity = Math.min(1, amount) * 0.42;   // soft round flare on camera
            });
        }

        if (this.kineticLightObjects.length > 0) {
            const elToggle = document.getElementById('param-kinetics');
            const isEnabled = elToggle ? elToggle.checked : true;
            const n = this.kineticLightObjects.length;

            this.kineticLightObjects.forEach((kl, i) => {
                kl.mesh.visible = kl.cable.visible = isEnabled;
                if (!isEnabled) return;

                // a wave that runs through the row once every two bars, dips on the kick
                const wave = Math.sin(TAU * cue.bar * 0.5 + kl.startOffset);
                kl.mesh.position.y = kl.baseY + wave * kl.travel - cue.kick * kl.travel * 0.4;
                kl.cable.scale.y = Math.max(0.05, kl.topY - kl.mesh.position.y);

                let intensity = cue.part === 'idle' ? 0.5
                    : cue.part === 'silent' ? 0
                    : 0.4 + cue.energy * 1.1 + cue.kick * 0.5;
                intensity *= cue.master;

                colorAt(i + 2, n, 0, col);
                kl.mat.color.copy(col);
                kl.mat.emissive.copy(col);
                kl.mat.emissiveIntensity = intensity * 3.0;
            });
        }
    }
}
