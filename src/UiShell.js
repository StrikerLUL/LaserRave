// Pure helpers for the settings sidebar (search, slider fill, value badges).
// No DOM here, so they can be tested with node --test.

export const COLLAPSED_KEY = 'laserrave.collapsed.v1';
/** Set once the tidy start layout was applied; after that only the user's own folding counts. */
export const FOLD_DEFAULT_KEY = 'laserrave.folddefault.v1';

/** Sections that start open: the ones a show is played and programmed with. */
const START_OPEN = [/^laser$/i, /^cue-liste/i];
export function startsOpen(title) {
    return START_OPEN.some(re => re.test(sectionKey(title)));
}

/** Lower case, umlauts spelled out, emoji and punctuation removed. */
export function normalizeText(s) {
    return String(s == null ? '' : s)
        .toLowerCase()
        .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/** Words people type for the same setting. A typed word also finds the others of its line. */
const SAME = [
    'nebel rauch haze fog dunst',
    'kamera cam ansicht perspektive drohne schnitt regie',
    'export video aufnahme rendern mp4 clip',
    'flammen feuer pyro flamme',
    'publikum crowd leute zuschauer menge moshpit',
    'bpm tempo beat takt raster',
    'helligkeit dimmer intensitaet',
    'farbe farben color farbschema',
    'wetter regen schnee gewitter',
    'himmel tageszeit nacht sonnenuntergang',
    'logo bild led videowand',
    'rueckgaengig undo wiederholen redo',
    'songtext lyrics text karaoke',
    'mikrofon mic eingang',
    'leistung performance qualitaet ruckelt fps',
    'tasten tastatur shortcut hotkey kuerzel',
    'handy fernbedienung remote',
].map(l => l.split(' '));

/** True when every word of the query (or a word for the same thing) appears in the text; an empty query matches everything. */
export function matchesQuery(text, query) {
    const q = normalizeText(query);
    if (!q) return true;
    const t = normalizeText(text);
    return q.split(' ').every(w => t.includes(w) || SAME.some(l => l.includes(w) && l.some(x => t.includes(x))));
}

/** Position of a slider value in percent (0–100), for the filled track. */
export function sliderPercent(min, max, value) {
    const lo = Number(min), hi = Number(max), v = Number(value);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isFinite(v) || hi <= lo) return 0;
    return Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
}

/** Text for a slider's value badge: as many decimals as the step has. */
export function formatSliderValue(value, step) {
    const v = Number(value);
    if (!Number.isFinite(v)) return '';
    const s = String(step == null || step === 'any' ? '' : step);
    const dot = s.indexOf('.');
    const decimals = dot >= 0 ? Math.min(3, s.length - dot - 1) : 0;
    return v.toFixed(decimals);
}

/** Section key as main.js stores it for the folded sections. */
export function sectionKey(labelText) {
    return String(labelText || '').trim().slice(0, 60);
}
