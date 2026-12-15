// ── Colours, icons and groups for the sidebar sections ──────────────────────
// Every section of the settings sidebar gets its own colour and icon, and
// belongs to a group of the quick-jump bar at the top, so the areas do not
// all look the same. Pure (no DOM): tests/uiSections.test.js. Used by
// src/features/uiShell.js, styles in src/ui.css.

export const GROUPS = {
    laser:   { label: 'Laser',     icon: '⚡', color: '#ff4f7b' },
    light:   { label: 'Licht',     icon: '💡', color: '#ffb224' },
    stage:   { label: 'Bühne',     icon: '🏟️', color: '#4d8dff' },
    crowd:   { label: 'Publikum',  icon: '🙌', color: '#35d07f' },
    camera:  { label: 'Kamera',    icon: '🎥', color: '#2fc6e6' },
    fx:      { label: 'Effekte',   icon: '✨', color: '#a98bff' },
    pyro:    { label: 'Pyro',      icon: '🔥', color: '#ff6a2c' },
    record:  { label: 'Aufnahme',  icon: '🎬', color: '#e45bd8' },
    show:    { label: 'Show',      icon: '📋', color: '#ffd23f' },
    pattern: { label: 'Muster',    icon: '🎨', color: '#ff7ac6' },
    tech:    { label: 'Technik',   icon: '⚙️', color: '#9aa4b2' },
};

// first match wins, so the longer names come first
const SECTIONS = [
    [/^laser\s*&\s*musik/i, 'laser', '🎵'],
    [/^laser-schreiben/i, 'laser', '✍️'],
    [/^laser/i, 'laser', '⚡'],
    [/^kamerafahrt/i, 'show', '🎞️'],
    [/^kamera/i, 'camera', '🎥'],
    [/^publikum/i, 'crowd', '🙌'],
    [/^bild-effekte|^effekte/i, 'fx', '✨'],
    [/^bühne\s*&|^bühne\b|^bühnen-?aufbau/i, 'stage', '🏟️'],
    [/^bühnenlicht|^licht/i, 'light', '💡'],
    [/^nebel/i, 'stage', '☁️'],
    [/^pyro/i, 'pyro', '🔥'],
    [/^aufnahme/i, 'record', '🎬'],
    [/^leistung/i, 'tech', '🖥️'],
    [/^dmx/i, 'tech', '🔌'],
    [/^timecode/i, 'tech', '⏱️'],
    [/^gemeinsam/i, 'tech', '📱'],
    [/^cue/i, 'show', '📋'],
    [/^szene/i, 'show', '🔗'],
    [/^pattern|^muster/i, 'pattern', '🎨'],
    [/^auswahl/i, 'pattern', '🎯'],
];

/** {group, color, icon} for a section title (falls back to the "tech" grey). */
export function sectionStyle(title) {
    const t = String(title || '').trim();
    for (const [re, group, icon] of SECTIONS) {
        if (re.test(t)) return { group, color: GROUPS[group].color, icon };
    }
    return { group: 'tech', color: GROUPS.tech.color, icon: '•' };
}

/** Groups (in GROUPS order) that occur in a list of section titles. */
export function groupsFor(titles) {
    const used = new Set(titles.map(t => sectionStyle(t).group));
    return Object.keys(GROUPS).filter(g => used.has(g));
}
