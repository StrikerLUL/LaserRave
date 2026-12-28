/**
 * src/stages/index.js – builds the plan of a stage (parts, lights, pyro).
 * A new stage = a builder function in one of the files here plus its preset
 * (name, light levels, camera …) in src/StageLayouts.js.
 */
import { StageKit } from './StageKit.js';
import { CLASSIC_BUILDERS } from './classicStages.js';
import { LED_BUILDERS } from './ledStages.js';
import { THEME_BUILDERS } from './themeStages.js';
import { FESTIVAL_BUILDERS } from './festivalStages.js';
import { VENUE_BUILDERS } from './venueStages.js';

export const STAGE_BUILDERS = { ...CLASSIC_BUILDERS, ...LED_BUILDERS, ...THEME_BUILDERS, ...VENUE_BUILDERS, ...FESTIVAL_BUILDERS };

const cache = new Map();

/** Plan of a stage, or null for unknown stages (custom layouts). Do not change the result. */
export function getStagePlan(id) {
    if (!Object.prototype.hasOwnProperty.call(STAGE_BUILDERS, id)) return null;
    if (!cache.has(id)) {
        const kit = new StageKit();
        STAGE_BUILDERS[id](kit);
        cache.set(id, kit);
    }
    return cache.get(id);
}
