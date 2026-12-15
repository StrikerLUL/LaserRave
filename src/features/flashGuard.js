// ── Feature: Blitz-Schutz ────────────────────────────────────────────────────
// Limits strobe and blinder flashes to at most 3 per second (the limit for
// people with photosensitive epilepsy), for the screen and for recorded
// videos. Switch in „Aufnahme & Export“. Logic: createFlashGuard in src/ShowExtras.js

import { createFlashGuard } from '../ShowExtras.js';
import { extras, switchRow, gridOf, toggleList } from '../ExtrasUi.js';

export const id = 'flash-guard';

export function init(host) {
    const CFG = extras(host.CFG);
    const guard = createFlashGuard(3);
    const grid = gridOf('param-tiktok');
    if (grid) {
        toggleList([switchRow(CFG, {
            id: 'param-flash-guard', key: 'flashGuard', label: 'Blitz-Schutz (max. 3 Blitze pro Sekunde)',
            title: 'Strobo und Blinder blitzen höchstens 3-mal pro Sekunde. Sicherer für Menschen mit Epilepsie, auch in deinen Videos.',
            onChange: () => guard.reset(),
        })], { grid, prepend: true });
    }
    return {
        flashGuard: () => (CFG.flashGuard ? guard : null),
    };
}
