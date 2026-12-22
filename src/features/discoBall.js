// ── Feature: Discokugel ──────────────────────────────────────────────────────
// A mirror ball above the front of the crowd. It turns slowly and throws light
// spots over the floor and the people, bright in calm parts, almost gone in a
// drop. Switch + strength slider in „Bühnenlicht“. Logic: src/ShowExtras.js

import * as THREE from 'three';
import { discoDirections, discoSpot, discoLevel, discoBallPosition } from '../ShowExtras.js';
import { extras, switchRow, sliderRow, gridOf, toggleList } from '../ExtrasUi.js';

export const id = 'disco-ball';

const N_DIRS = 110;

export function init(host) {
    const CFG = extras(host.CFG);
    const scene = host.scene;

    const grid = gridOf('param-ledbars');
    if (grid) {
        const list = toggleList([switchRow(CFG, {
            id: 'param-discoball', key: 'discoBall', label: 'Discokugel',
            title: 'Spiegelkugel über dem Publikum. Wirft Lichtpunkte auf Boden und Leute, vor allem in ruhigen Teilen.',
        })], { grid });
        list.after(sliderRow(CFG, {
            id: 'param-disco-level', key: 'discoLevel', label: 'Discokugel-Helligkeit',
            min: 0.2, max: 2, step: 0.1, format: v => Math.round(v * 100) + '%',
        }));
    }

    const group = new THREE.Group();
    group.name = 'discoBall';
    group.visible = false;
    scene.add(group);

    const ball = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.55, 3),
        new THREE.MeshStandardMaterial({ color: 0xd8d8e0, metalness: 0.85, roughness: 0.18, emissive: 0x303038, flatShading: true }),
    );
    group.add(ball);
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1, 4).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0x222222 }));
    group.add(wire);

    const dirs = discoDirections(N_DIRS);
    const spotMat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const spotGeo = new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2);
    const spots = new THREE.InstancedMesh(spotGeo, spotMat, N_DIRS);
    spots.frustumCulled = false;
    scene.add(spots);

    const beamPos = new Float32Array(N_DIRS * 6);
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute('position', new THREE.BufferAttribute(beamPos, 3));
    const beamMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false });
    const beams = new THREE.LineSegments(beamGeo, beamMat);
    beams.frustumCulled = false;
    scene.add(beams);

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const col = new THREE.Color();
    let angle = 0, level = 0, preset = null, pos = [0, 13, 12];

    function hideAll() { group.visible = false; spots.visible = false; beams.visible = false; }
    hideAll();

    return {
        lightFrame(cue, { dt }) {
            if (!CFG.discoBall) { level = 0; hideAll(); return; }
            if (CFG.stagePreset !== preset) {
                preset = CFG.stagePreset;
                pos = discoBallPosition(preset);
                group.position.set(pos[0], pos[1], pos[2]);
                ball.scale.setScalar(pos[3]);
                wire.position.y = 0.55 * pos[3];
                wire.scale.y = pos[4];
            }
            const target = discoLevel(cue.part) * cue.master * (CFG.discoLevel ?? 1);
            level += (target - level) * (1 - Math.exp(-dt * 3));
            angle += dt * 0.35;
            group.visible = true;
            ball.rotation.y = angle;
            spots.visible = beams.visible = level > 0.01;
            if (!spots.visible) return;

            if (cue.hue === null) col.setRGB(1, 0.95, 0.88); else col.setHSL(cue.hue / 360, 0.6, 0.75);
            spotMat.color.copy(col).multiplyScalar(Math.min(1.5, level));
            beamMat.color.copy(col);
            beamMat.opacity = 0.03 * Math.min(1.5, level);

            let k = 0;
            for (let i = 0; i < N_DIRS; i++) {
                const hit = discoSpot(pos, dirs[i], angle, 45);
                if (!hit) { s.set(0, 0, 0); p.set(0, -50, 0); }
                else {
                    const dist = Math.hypot(hit[0] - pos[0], pos[1], hit[2] - pos[2]);
                    const r = 0.1 + dist * 0.012;
                    s.set(r, 1, r);
                    p.set(hit[0], 0.03, hit[2]);
                    if (i % 3 === 0) { beamPos.set([pos[0], pos[1], pos[2], hit[0], 0.03, hit[2]], k * 6); k++; }
                }
                m.compose(p, q, s);
                spots.setMatrixAt(i, m);
            }
            spots.instanceMatrix.needsUpdate = true;
            beamGeo.setDrawRange(0, k * 2);
            beamGeo.attributes.position.needsUpdate = true;
        },
    };
}
