// Keyboard shortcuts: a fixed list of actions with user-assignable keys.
// Pure helpers (no DOM) so the key matching and storage can be tested.

export const SHORTCUTS_KEY = 'laserrave.shortcuts.v1';

/** action → { label, key (KeyboardEvent.key, lower case), hold } */
export const SHORTCUT_ACTIONS = {
    playpause: { label: 'Abspielen / Pause', key: ' ' },
    fullscreen: { label: 'Vollbild', key: 'f' },
    autocam: { label: 'Auto-Kamera an/aus', key: 'c' },
    tvmode: { label: 'TV-Modus an/aus', key: 't' },
    cam1: { label: 'Kamera: Totale', key: '1' },
    cam2: { label: 'Kamera: Publikum', key: '2' },
    cam3: { label: 'Kamera: Bühnenrand', key: '3' },
    cam4: { label: 'Kamera: Drohne (fliegt von selbst)', key: '4' },
    cam5: { label: 'Kamera: Graben', key: '5' },
    cam6: { label: 'Kamera: Kran', key: '6' },
    cam7: { label: 'Kamera: DJ-Sicht', key: '7' },
    cam0: { label: 'Kamera: wieder frei', key: '0' },
    hideui: { label: 'Oberfläche ein/aus', key: 'h' },
    drop: { label: 'Drop auslösen', key: 'd' },
    blackout: { label: 'Blackout (halten)', key: 'b', hold: true },
    strobe: { label: 'Strobo (halten)', key: 's', hold: true },
    pyro: { label: 'Pyro / CO₂', key: 'p' },
    nextpattern: { label: 'Nächstes Muster', key: 'n' },
    autopattern: { label: 'Muster wieder automatisch', key: 'm' },
    nextcue: { label: 'Zum nächsten Cue springen', key: ']' },
    prevcue: { label: 'Zum vorherigen Cue springen', key: '[' },
    panic: { label: 'NOT-AUS: alles sofort dunkel (nochmal = wieder frei)', key: 'x' },
    help: { label: 'Diese Übersicht', key: '?' },
};

export function defaultBindings() {
    const out = {};
    for (const [a, d] of Object.entries(SHORTCUT_ACTIONS)) out[a] = d.key;
    return out;
}

export function normalizeKey(key) {
    if (typeof key !== 'string' || !key) return '';
    return key.length === 1 ? key.toLowerCase() : key.toLowerCase();
}

/** Readable name for a key, for the overview. */
export function keyLabel(key) {
    const names = { ' ': 'Leertaste', arrowright: '→', arrowleft: '←', arrowup: '↑', arrowdown: '↓', escape: 'Esc', enter: 'Enter', tab: 'Tab' };
    if (key in names) return names[key];
    return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
}

export function loadBindings(storage) {
    const b = defaultBindings();
    if (!storage) return b;
    try {
        const data = JSON.parse(storage.getItem(SHORTCUTS_KEY) || '{}');
        for (const a of Object.keys(b)) if (typeof data[a] === 'string') b[a] = normalizeKey(data[a]);
    } catch (e) { /* keep defaults */ }
    return b;
}

export function saveBindings(storage, bindings) {
    if (!storage) return false;
    try { storage.setItem(SHORTCUTS_KEY, JSON.stringify(bindings)); return true; } catch (e) { return false; }
}

/**
 * Assigns key to action. A key can only do one thing: whatever action had it
 * before loses it (gets '' = unassigned). Returns the new bindings.
 */
export function assignKey(bindings, action, key) {
    const k = normalizeKey(key);
    const next = { ...bindings };
    for (const a of Object.keys(next)) if (next[a] === k) next[a] = '';
    next[action] = k;
    return next;
}

/** Which action a key event triggers, or null. */
export function actionForKey(bindings, key) {
    const k = normalizeKey(key);
    if (!k) return null;
    for (const [a, v] of Object.entries(bindings)) if (v === k) return a;
    return null;
}

/**
 * Does the focused element need this key itself? Text fields and menus take
 * every key; a switch or slider that was just clicked only the space bar and
 * the arrows, otherwise no shortcut worked until you clicked somewhere else.
 */
export function typingIn(el, key) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
    if (el.tagName !== 'INPUT') return false;
    if (!['checkbox', 'radio', 'range', 'button', 'color', 'file'].includes(el.type)) return true;
    return key === ' ' || /^(Arrow|Page|Home|End|Enter|Tab)/.test(key);
}
