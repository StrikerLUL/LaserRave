// ── Feature: Bühnenbild anstrahlen ───────────────────────────────────────────
// Floodlights at the foot of the scenery (castle, claw, containers, palms …) in
// the colour of the show. Without them the stages were black shapes at night
// and all looked alike. Shader part: setStageWash in src/app/stageMeshes.js

import * as THREE from 'three';
import { extras, switchRow, gridOf } from '../ExtrasUi.js';
import { setStageWash } from '../app/stageMeshes.js';
import { stageWashLevel } from '../ShowExtras.js';

export const id = 'stage-wash';

export function init(host) {
    const CFG = extras(host.CFG);
    const grid = gridOf('param-stage-preset');
    if (grid) {
        grid.append(switchRow(CFG, {
            id: 'param-stage-wash', key: 'stageWash', label: 'Bühnenbild anstrahlen',
            title: 'Scheinwerfer am Boden beleuchten Mauern, Türme und Palmen in der Farbe der Show.',
        }));
    }

    const color = new THREE.Color(), target = new THREE.Color();
    let level = 0;
    return {
        lightFrame(cue, { dt = 1 / 60 } = {}) {
            const want = CFG.stageWash ? stageWashLevel(cue) : 0;
            // glides up, but goes dark at once with a blackout
            level = want < 0.05 ? want : level + (want - level) * Math.min(1, dt * 6);
            color.lerp(host.lightColor(target), Math.min(1, dt * 5));
            setStageWash(color, level);
        },
    };
}
