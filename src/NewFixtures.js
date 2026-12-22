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
        this.layout = { bars: layout.bars || this.layout.bars, ceiling: layout.ceiling ?? null };
        this.initAll();
    }

    initLedBars() {
        this.ledBarObjects.forEach(lb => { this.scene.remove(lb.group); lb.beamMat.dispose(); lb.mat.dispose(); });
        this.ledBarObjects.length = 0;

        const { y, z, halfW, count } = this.layout.bars;
        const barW = Math.min(4, (halfW * 2) / Math.max(1, count) * 0.6);
        const geo = new THREE.BoxGeometry(barW, 0.3, 0.3);
        // the light sheet ends at the floor instead of 20 m below it
        const len = y * 1.05;
        const beamGeo = new THREE.PlaneGeometry(barW * 1.2, len);
        beamGeo.translate(0, -len / 2, 0);
        for (let i = 0; i < count; i++) {
            const x = count > 1 ? -halfW + (i / (count - 1)) * halfW * 2 : 0;
            const group = new THREE.Group();
            group.position.set(x, y, z);

            const mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x000000, roughness: 0.2 });
            group.add(new THREE.Mesh(geo, mat));

            const beamMat = createSheetBeamMaterial(0.32);
            const beam = new THREE.Mesh(beamGeo, beamMat);
            group.add(beam);

            this.scene.add(group);
            this.ledBarObjects.push({ group, mat, beamMat, startX: x, level: 0 });
        }
    }

    initStrobeBlinders() {
        this.strobeBlinderObjects.forEach(sb => this.scene.remove(sb.mesh));
        this.strobeBlinderObjects.length = 0;

        const ceil = this.layout.ceiling;
        const low = ceil !== null && ceil < 8;
        const count = 4;
        const geo = new THREE.BoxGeometry(low ? 2.0 : 4.0, low ? 1.0 : 2.0, 0.5);
        const y = low ? ceil - 0.8 : 7;
        const half = Math.min(18, this.layout.bars.halfW * 0.7);
        for (let i = 0; i < count; i++) {
            const x = -half + (i / (count - 1)) * half * 2;
            const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.1 });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(x, y, low ? this.layout.bars.z - 2 : -6);

            // Real light source to illuminate stage
            const light = new THREE.PointLight(0xffffff, 0, 150, 1.5);
            mesh.add(light);

            // Fake glare/flare plane
            const glareGeo = new THREE.PlaneGeometry(low ? 12 : 35, low ? 12 : 35);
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
        this.kineticLightObjects.forEach(kl => this.scene.remove(kl.mesh));
        this.kineticLightObjects.length = 0;

        const ceil = this.layout.ceiling;
        // kinetic balls hang 12 m high; in low rooms right under the ceiling, with less travel
        const baseY = ceil !== null ? Math.min(12, ceil - 1.0) : 12;
        const travel = ceil !== null ? Math.min(4, Math.max(0.3, (ceil - 1.5) / 3)) : 4;
        const half = Math.min(25, this.layout.bars.halfW);
        const count = ceil !== null && ceil < 4 ? 8 : 20;
        const r = ceil !== null && ceil < 4 ? 0.25 : 0.8;
        const geo = new THREE.SphereGeometry(r, 16, 16);
        for (let i = 0; i < count; i++) {
            const x = -half + (i / (count - 1)) * half * 2;
            // deterministic spread in z (was random: every reload looked different)
            const z = this.layout.bars.z - 5 + ((i * 7) % 11) / 10 * 10 * Math.min(1, half / 20);
            const mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x000000 });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(x, baseY, z);
            this.scene.add(mesh);
            this.kineticLightObjects.push({ mesh, mat, baseX: x, baseZ: z, baseY, travel, startOffset: i * 0.4 });
        }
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
                lb.group.rotation.z += (f.pan * 0.8 - lb.group.rotation.z) * kMove;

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
                sb.mat.emissiveIntensity = intensity;
                sb.light.intensity = intensity * 8.0;  // lights up the stage on the hit
                sb.glareMat.opacity = amount * 0.45;   // flare on camera, short and not blinding
            });
        }

        if (this.kineticLightObjects.length > 0) {
            const elToggle = document.getElementById('param-kinetics');
            const isEnabled = elToggle ? elToggle.checked : true;
            const n = this.kineticLightObjects.length;

            this.kineticLightObjects.forEach((kl, i) => {
                kl.mesh.visible = isEnabled;
                if (!isEnabled) return;

                // a wave that runs through the row once every two bars, dips on the kick
                const wave = Math.sin(TAU * cue.bar * 0.5 + kl.startOffset);
                kl.mesh.position.y = kl.baseY + wave * kl.travel - cue.kick * kl.travel * 0.4;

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
