// Persists user settings that should survive a reload (localStorage).
// Pure helpers so they can be unit-tested with a fake storage.

export const SETTINGS_KEY = 'laserrave.settings.v1';
export const PERSISTED_KEYS = ['syncOffsetMs', 'preDropBlackout', 'performanceTier', 'crossfade', 'crossfadeSec', 'dmx'];

export function loadSettings(storage, cfg, keys = PERSISTED_KEYS) {
    if (!storage) return false;
    try {
        const raw = storage.getItem(SETTINGS_KEY);
        if (!raw) return false;
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object') return false;
        for (const k of keys) {
            if (!(k in data)) continue;
            if (typeof cfg[k] !== 'undefined' && typeof data[k] !== typeof cfg[k]) continue; // ignore junk types
            cfg[k] = data[k];
        }
        return true;
    } catch (e) {
        return false;
    }
}

export function saveSettings(storage, cfg, keys = PERSISTED_KEYS) {
    if (!storage) return false;
    try {
        const data = {};
        for (const k of keys) if (typeof cfg[k] !== 'undefined') data[k] = cfg[k];
        storage.setItem(SETTINGS_KEY, JSON.stringify(data));
        return true;
    } catch (e) {
        return false; // quota / private mode
    }
}
