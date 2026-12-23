// ── Feature: Licht auf dem Publikum ──────────────────────────────────────────
// The light of the stage draws a bright edge on the heads, shoulders and arms
// of the crowd, in the colour of the show and in time with the kick. Before,
// the crowd was nearly black even in the drop. Shader: src/Crowd.js

import * as THREE from 'three';
import { crowdLightLevel } from '../ShowExtras.js';

export const id = 'crowd-light';

export function init(host) {
    const color = new THREE.Color(), target = new THREE.Color(), out = new THREE.Color();
    let level = 0;
    return {
        lightFrame(cue, { dt = 1 / 60 } = {}) {
            const want = crowdLightLevel(cue);
            // hits come at once and fade; a blackout is dark right away
            level = cue.master < 0.1 || want > level ? want : level + (want - level) * Math.min(1, dt * 7);
            color.lerp(host.lightColor(target), Math.min(1, dt * 6));
            host.crowdLight(out.copy(color).multiplyScalar(level));
        },
    };
}
