// Size of the timeline at the bottom: small while playing live, bigger in the
// studio, or folded to one line. Pure part of src/features/timelineLayout.js.

export const TIMELINE_KEY = 'laserrave.timeline.v1';
export const DEFAULT_HEIGHTS = { live: 110, studio: 230 };
const MIN = 80;

export function sanitizeTimeline(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const num = (v, def) => (Number.isFinite(v) ? Math.max(MIN, Math.min(900, Math.round(v))) : def);
    return { folded: o.folded === true, live: num(o.live, DEFAULT_HEIGHTS.live), studio: num(o.studio, DEFAULT_HEIGHTS.studio) };
}

/** Height in px for the tab, or null when folded. Never more than 60 % of the window. */
export function timelineHeight(state, mode, windowHeight) {
    if (state.folded) return null;
    const want = mode === 'studio' ? state.studio : state.live;
    return Math.max(MIN, Math.min(want, Math.round((windowHeight || 800) * 0.6)));
}
