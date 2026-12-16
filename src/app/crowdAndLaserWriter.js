// Crowd, crowd lighting and uplights. (The laser writer lives in ./laserWriter.js.)
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { FloorLightRig } from '../FloorLightRig.js';
import { CrowdInstances, createCrowdLayout, makeCrowdMember, CROWD_AMBIENT } from '../Crowd.js';
import { STAGE_PRESETS } from '../StagePresets.js';
import { getFloorRigLayout } from '../StageLayouts.js';
import { appState } from './state.js';
import { scene } from './scene.js';
import { activeBeams, crowdObjects } from './lasers.js';

export let crowdInstances = null; // two InstancedMeshes for the whole crowd, see src/Crowd.js

export function initCrowd() {
    appState.shadowFlagsDirty = true; appState.occludersDirty = true;
    crowdObjects.length = 0;
    if (!crowdInstances) crowdInstances = new CrowdInstances(scene);
    if (!appState.liveCrowdEnabled) { crowdInstances.sync(crowdObjects); return; }
    const baseColor = appState.dynamicCrowdEnabled ? CROWD_AMBIENT : 0xffffff;
    for (const spot of createCrowdLayout(CFG.stagePreset || 'openair')) {
        crowdObjects.push(makeCrowdMember(spot, baseColor));
    }
    crowdInstances.sync(crowdObjects);
}
let _crowdAmbient; // set in setupCrowdAndLaserWriter()
export function updateCrowdLighting(dt) {
    if (!appState.liveCrowdEnabled || crowdObjects.length === 0 || !appState.dynamicCrowdEnabled) return;

    // Fast time-decay to fade out illuminated crowd members back to ambient near-black
    const decay = Math.exp(-6.0 * dt);
    const ambientColor = _crowdAmbient;

    for (let i = 0; i < crowdObjects.length; i++) {
        const c = crowdObjects[i];
        if (!c.matDown || !c.matUp || !c.mesh) continue;

        // LOD 2 check: if completely hidden/inactive, skip heavy math!
        if (c.lod === 2) continue;

        // 1. Decay the current color toward ambient near-black
        c.matDown.color.lerp(ambientColor, 1 - decay);
        c.matUp.color.lerp(ambientColor, 1 - decay);

        const cPos = c.mesh.position;

        // Sum up light contributions from intersecting beams
        let totalR = 0;
        let totalG = 0;
        let totalB = 0;

        for (let j = 0; j < activeBeams.length; j++) {
            const beam = activeBeams[j];
            if (!beam || !beam.pos || !beam.dir || !beam.color) continue;

            // Vector from beam source to crowd member
            const toCrowdX = cPos.x - beam.pos.x;
            const toCrowdY = cPos.y - beam.pos.y;
            const toCrowdZ = cPos.z - beam.pos.z;

            // Project onto beam direction
            const t = toCrowdX * beam.dir.x + toCrowdY * beam.dir.y + toCrowdZ * beam.dir.z;

            // If crowd member is behind beam source, skip
            if (t <= 0) continue;

            // Closest point on the ray
            const projX = beam.pos.x + beam.dir.x * t;
            const projY = beam.pos.y + beam.dir.y * t;
            const projZ = beam.pos.z + beam.dir.z * t;

            // Distance squared from crowd member to closest point on ray
            const dx = cPos.x - projX;
            const dy = cPos.y - projY;
            const dz = cPos.z - projZ;
            const distSq = dx * dx + dy * dy + dz * dz;

            // Ray spread radius at distance t
            let spreadRadius = 0.8;
            let falloffWidth = 1.0;

            if (beam.isLaser) {
                // Lasers: thin parallel beams, but they open slightly or have constant narrow radius
                spreadRadius = 0.55;
                falloffWidth = 0.45;
            } else {
                // Moving heads: wide cones. Spread increases with distance.
                // Cone starts at 0.08 at tip, opens to 16.0 at 45 units distance.
                const ratio = Math.min(1.0, t / 45.0);
                spreadRadius = 0.4 + ratio * 4.8;
                falloffWidth = 2.0;
            }

            const totalRadius = spreadRadius + falloffWidth;
            if (distSq < totalRadius * totalRadius) {
                const dist = Math.sqrt(distSq);
                let factor = 0;
                if (dist <= spreadRadius) {
                    factor = 1.0;
                } else {
                    factor = 1.0 - (dist - spreadRadius) / falloffWidth;
                }

                // Fade out at extreme distances along the ray
                const distFalloff = Math.max(0, 1.0 - t / 50.0);
                factor *= distFalloff;

                if (factor > 0) {
                    // Accumulate light color. Lasers shine extremely bright.
                    const intensityBoost = beam.isLaser ? 3.0 : 1.8;
                    totalR += beam.color.r * factor * intensityBoost;
                    totalG += beam.color.g * factor * intensityBoost;
                    totalB += beam.color.b * factor * intensityBoost;
                }
            }
        }

        // 2. Add accumulated color to current material color
        if (totalR > 0 || totalG > 0 || totalB > 0) {
            c.matDown.color.r = Math.min(1.0, c.matDown.color.r + totalR);
            c.matDown.color.g = Math.min(1.0, c.matDown.color.g + totalG);
            c.matDown.color.b = Math.min(1.0, c.matDown.color.b + totalB);

            c.matUp.color.r = Math.min(1.0, c.matUp.color.r + totalR);
            c.matUp.color.g = Math.min(1.0, c.matUp.color.g + totalG);
            c.matUp.color.b = Math.min(1.0, c.matUp.color.b + totalB);
        }
    }
}

// Floor lights (uplights + pixel tubes): meshes in src/FloorLightRig.js,
// behaviour in src/FloorLightShow.js, positions per stage in src/StageLayouts.js.
export let floorRig = null;
export function initUpLights() {
    if (!floorRig) floorRig = new FloorLightRig(scene);
    const presetKey = CFG.stagePreset || 'openair';
    const layout = getFloorRigLayout(presetKey, CFG.stageSize, STAGE_PRESETS[presetKey] || null,
        presetKey === 'custom' ? appState.compiledCustomLayout : null);
    const tubesEl = document.getElementById('param-pixeltubes');
    floorRig.build(layout, { uplights: appState.upLightsEnabled, tubes: tubesEl ? tubesEl.checked : true });
    if (appState.newFixtures) appState.newFixtures.applyLayout(layout);
}

export function setupCrowdAndLaserWriter() {
    _crowdAmbient = new THREE.Color(CROWD_AMBIENT);
}
