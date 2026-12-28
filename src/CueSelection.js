// Which cues are selected, shared by the cue list and the timeline markers
// (src/features/cueBlocks.js, src/features/cueTimeline.js).

const chosen = new Set(), listeners = new Set();
const changed = () => { for (const f of listeners) f(); };

export const selection = {
    has: id => chosen.has(id),
    ids: () => [...chosen],
    get size() { return chosen.size; },
    set(ids) { chosen.clear(); for (const id of ids) chosen.add(id); changed(); },
    add(ids) { for (const id of ids) chosen.add(id); changed(); },
    toggle(id) { if (!chosen.delete(id)) chosen.add(id); changed(); },
    clear() { if (chosen.size) { chosen.clear(); changed(); } },
    /** Forgets cues that are gone. */
    keep(ids) { const live = new Set(ids); let n = 0; for (const id of chosen) if (!live.has(id)) { chosen.delete(id); n++; } if (n) changed(); },
    onChange: f => { listeners.add(f); },
};
