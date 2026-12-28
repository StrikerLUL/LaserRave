// One line that says what a cue does, for the cue list and the timeline.

import { CUE_COLORS, CUE_LABELS, EFFECT_CUE_VALUES } from './Cues.js';
import { describeLayer } from './LaserLayers.js';
import { patternLabel } from './PatternNames.js';
import { isCustomPattern, findCustomPattern } from './PatternEditor.js';

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** @param {object} c cue  @param {Array} [patterns] own patterns from the pattern editor */
export function cueText(c, patterns = []) {
    const name = CUE_LABELS[c.action] || c.action;
    const beats = c.beats ? ` · ${c.beats} Beats` : '';
    if (c.action === 'blackout' || c.action === 'strobe') return name + beats;
    if (c.action === 'laser') return `${name} · ${describeLayer(c.value)}${beats}`;
    if (c.value == null) return name;
    let v = String(c.value);
    if (v === 'auto') v = 'Auto';
    else if (c.action === 'color') { const hit = Object.entries(CUE_COLORS).find(([, h]) => String(h) === v); v = hit ? cap(hit[0]) : v; }
    else if (c.action === 'pattern') { const own = isCustomPattern(v) && findCustomPattern(patterns, v); v = own ? `★ ${own.name}` : patternLabel(v); }
    else { const hit = (EFFECT_CUE_VALUES[c.action] || []).find(([k]) => k === v); v = hit ? hit[1] : v; }
    return `${name} · ${v}`;
}
