// DMX / Art-Net helpers shared by the browser (src/DMXOutput.js) and the local
// bridge (bridge/artnet-bridge.mjs). Pure functions, no DOM and no Node APIs.
//
// Browsers cannot send UDP, so the app sends DMX universes over a WebSocket to a
// small Node bridge on the same network, which turns them into Art-Net packets.

export const ARTNET_PORT = 6454;
export const DMX_CHANNELS = 512;

/**
 * Fixture profiles: the channel layout of one fixture, in order.
 * Most cheap DMX lasers and LED moving heads follow one of these; the start
 * address and channel count are what has to match the fixture's DMX mode.
 */
export const FIXTURE_PROFILES = {
    laser7: { kind: 'laser', label: 'Laser 7 Kanäle (Dimmer, R, G, B, Pan, Tilt, Strobo)', channels: ['dimmer', 'red', 'green', 'blue', 'pan', 'tilt', 'strobe'] },
    rgb3: { kind: 'any', label: 'RGB 3 Kanäle', channels: ['red', 'green', 'blue'] },
    drgb4: { kind: 'any', label: 'Dimmer + RGB 4 Kanäle', channels: ['dimmer', 'red', 'green', 'blue'] },
    mh9: { kind: 'head', label: 'Moving Head 9 Kanäle (Pan, Pan fein, Tilt, Tilt fein, Dimmer, R, G, B, Strobo)', channels: ['pan', 'panFine', 'tilt', 'tiltFine', 'dimmer', 'red', 'green', 'blue', 'strobe'] },
    dimmer1: { kind: 'any', label: 'Nur Dimmer (1 Kanal)', channels: ['dimmer'] },
    // ── Geräte-Bibliothek: typische DMX-Modi gängiger Gerätearten ──
    laser8m: { kind: 'laser', label: 'Laser 8 Kanäle mit Modus-Kanal (Modus=DMX, Dimmer, R, G, B, Pan, Tilt, Strobo)', channels: ['const:255', 'dimmer', 'red', 'green', 'blue', 'pan', 'tilt', 'strobe'] },
    laser11: { kind: 'laser', label: 'Laser 11 Kanäle (Modus, Muster, Zoom, Pan, Tilt, Drehen, R, G, B, Dimmer, Strobo)', channels: ['const:255', 'zero', 'const:128', 'pan', 'tilt', 'zero', 'red', 'green', 'blue', 'dimmer', 'strobe'] },
    mh11spot: { kind: 'head', label: 'Moving Head Spot 11 Kanäle (Pan, fein, Tilt, fein, Tempo, Dimmer, Shutter, R, G, B, W)', channels: ['pan', 'panFine', 'tilt', 'tiltFine', 'zero', 'dimmer', 'shutter', 'red', 'green', 'blue', 'white'] },
    mh14wash: { kind: 'head', label: 'Moving Head Wash 14 Kanäle (Pan, fein, Tilt, fein, Tempo, Dimmer, Shutter, R, G, B, W, Amber, UV, Zoom)', channels: ['pan', 'panFine', 'tilt', 'tiltFine', 'zero', 'dimmer', 'shutter', 'red', 'green', 'blue', 'white', 'amber', 'uv', 'const:128'] },
    mh6: { kind: 'head', label: 'Mini Moving Head 6 Kanäle (Pan, Tilt, Dimmer, R, G, B)', channels: ['pan', 'tilt', 'dimmer', 'red', 'green', 'blue'] },
    par7: { kind: 'any', label: 'LED-Par 7 Kanäle (Dimmer, R, G, B, W, Strobo, Modus)', channels: ['dimmer', 'red', 'green', 'blue', 'white', 'strobe', 'zero'] },
    par6: { kind: 'any', label: 'LED-Par 6 Kanäle (R, G, B, W, Amber, UV)', channels: ['red', 'green', 'blue', 'white', 'amber', 'uv'] },
    rgbw4: { kind: 'any', label: 'RGBW 4 Kanäle', channels: ['red', 'green', 'blue', 'white'] },
    strobe2: { kind: 'any', label: 'Stroboskop 2 Kanäle (Dimmer, Tempo)', channels: ['dimmer', 'strobe'] },
};

/** Channel names a profile may use (const:N = fixed value 0..255). */
export const CHANNEL_TYPES = ['dimmer', 'red', 'green', 'blue', 'white', 'amber', 'uv', 'pan', 'panFine', 'tilt', 'tiltFine', 'strobe', 'shutter', 'zero', 'full'];
const BUILTIN_PROFILE_IDS = new Set(Object.keys(FIXTURE_PROFILES));

export function isValidChannel(ch) {
    if (CHANNEL_TYPES.includes(ch)) return true;
    const m = /^const:(\d{1,3})$/.exec(ch);
    return !!m && +m[1] <= 255;
}

/**
 * Checks a user profile {id, label, kind, channels}. Returns a clean copy or
 * throws an Error with a German message.
 */
export function validateProfile(p) {
    if (!p || typeof p !== 'object') throw new Error('Kein Geräteprofil');
    const id = String(p.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!id) throw new Error('Profil braucht eine Kennung (Buchstaben/Zahlen)');
    if (BUILTIN_PROFILE_IDS.has(id)) throw new Error(`"${id}" ist schon ein eingebautes Profil`);
    const channels = Array.isArray(p.channels) ? p.channels.map(c => String(c).trim()).filter(Boolean)
        : String(p.channels || '').split(/[,\s]+/).map(c => c.trim()).filter(Boolean);
    if (!channels.length) throw new Error('Profil braucht mindestens einen Kanal');
    if (channels.length > 64) throw new Error('Höchstens 64 Kanäle pro Gerät');
    const bad = channels.find(c => !isValidChannel(c));
    if (bad) throw new Error(`Unbekannter Kanal "${bad}"`);
    const kind = ['laser', 'head', 'any'].includes(p.kind) ? p.kind : 'any';
    const label = String(p.label || id).slice(0, 120);
    return { id, label, kind, channels, custom: true };
}

/** Adds user profiles to FIXTURE_PROFILES (replacing earlier user profiles). */
export function registerCustomProfiles(list) {
    for (const k of Object.keys(FIXTURE_PROFILES)) if (FIXTURE_PROFILES[k].custom) delete FIXTURE_PROFILES[k];
    const ok = [];
    for (const p of list || []) {
        try { const v = validateProfile(p); FIXTURE_PROFILES[v.id] = v; ok.push(v); } catch (_) { /* skip broken entries */ }
    }
    return ok;
}

const clamp01 = v => (v > 1 ? 1 : v < 0 ? 0 : (v || 0));

/** Maps an angle (radians) over a fixture range (degrees) to 0..1, 0.5 = centre. */
export function angleToUnit(rad, rangeDeg) {
    const range = (rangeDeg || 1) * Math.PI / 180;
    return clamp01(rad / range + 0.5);
}

/**
 * Writes fixtures into a 512-byte DMX universe.
 * @param {Uint8Array} universe   target (512 bytes)
 * @param {Array} fixtures        [{intensity, r, g, b, pan, tilt, strobe}] (0..1, radians)
 * @param {object} cfg            {startAddress (1-based), profile, panRange, tiltRange, gap}
 * @returns {number} the next free 1-based address
 */
export function writeFixtures(universe, fixtures, cfg) {
    const prof = FIXTURE_PROFILES[cfg.profile] || FIXTURE_PROFILES.laser7;
    const step = prof.channels.length + Math.max(0, cfg.gap | 0);
    let addr = Math.max(1, cfg.startAddress | 0);
    for (const f of fixtures) {
        if (addr + prof.channels.length - 1 > DMX_CHANNELS) break; // does not fit any more
        const pan = angleToUnit(f.pan || 0, cfg.panRange || 540);
        const tilt = angleToUnit(f.tilt || 0, cfg.tiltRange || 270);
        prof.channels.forEach((ch, k) => {
            let v = 0;
            switch (ch) {
                case 'dimmer': v = clamp01(f.intensity); break;
                case 'red': v = clamp01(f.r); break;
                case 'green': v = clamp01(f.g); break;
                case 'blue': v = clamp01(f.b); break;
                case 'pan': v = pan; break;
                case 'tilt': v = tilt; break;
                // 16-bit fine channel: the low byte of the same value
                case 'panFine': universe[addr - 1 + k] = Math.round(pan * 65535) & 0xff; return;
                case 'tiltFine': universe[addr - 1 + k] = Math.round(tilt * 65535) & 0xff; return;
                case 'strobe': v = f.strobe ? 0.9 : 0; break;
                case 'shutter': v = f.strobe ? 0.5 : (clamp01(f.intensity) > 0 ? 1 : 0); break;
                case 'white': v = Math.min(clamp01(f.r), clamp01(f.g), clamp01(f.b)); break;
                case 'full': v = 1; break;
                case 'amber': case 'uv': case 'zero': v = 0; break;
                default:
                    if (ch.startsWith('const:')) { universe[addr - 1 + k] = Math.max(0, Math.min(255, +ch.slice(6) | 0)); return; }
            }
            universe[addr - 1 + k] = (ch === 'pan' || ch === 'tilt')
                ? (Math.round(v * 65535) >> 8) & 0xff
                : Math.round(v * 255);
        });
        addr += step;
    }
    return addr;
}

/**
 * Lays fixtures out over as many universes as needed. A fixture never
 * straddles two universes; when one does not fit, it moves to address 1 of
 * the next universe (that is how lighting desks patch, too).
 * @returns {Array<{universe:number, address:number}>} one entry per fixture (1-based address)
 */
export function patchFixtures(count, cfg) {
    const prof = FIXTURE_PROFILES[cfg.profile] || FIXTURE_PROFILES.laser7;
    const width = prof.channels.length;
    const step = width + Math.max(0, cfg.gap | 0);
    let universe = Math.max(0, cfg.universe | 0);
    let addr = Math.max(1, cfg.startAddress | 0);
    const out = [];
    for (let k = 0; k < count; k++) {
        if (addr + width - 1 > DMX_CHANNELS) { universe++; addr = 1; }
        out.push({ universe, address: addr });
        addr += step;
    }
    return out;
}

/** Picks n evenly spaced items (all when n is 0 or larger than the list). */
export function pickEvenly(list, n) {
    if (!n || n >= list.length) return list.slice();
    const out = [];
    for (let k = 0; k < n; k++) out.push(list[Math.round(k * (list.length - 1) / Math.max(1, n - 1))]);
    return n === 1 ? [list[Math.floor(list.length / 2)]] : out;
}

/**
 * Builds an ArtDmx packet (Art-Net 4, OpCode 0x5000).
 * @param {number} universe  15-bit port address (Net:SubNet:Universe)
 * @param {number} sequence  1..255 (0 disables sequencing on the receiver)
 * @param {Uint8Array} data  DMX values, up to 512
 */
export function buildArtDmx(universe, sequence, data) {
    let len = Math.min(DMX_CHANNELS, Math.max(2, data.length));
    if (len % 2) len++;                        // length must be even
    const pkt = new Uint8Array(18 + len);
    const id = 'Art-Net';
    for (let i = 0; i < id.length; i++) pkt[i] = id.charCodeAt(i);
    pkt[7] = 0;
    pkt[8] = 0x00; pkt[9] = 0x50;              // OpCode 0x5000, little endian
    pkt[10] = 0; pkt[11] = 14;                 // protocol version 14, big endian
    pkt[12] = sequence & 0xff;
    pkt[13] = 0;                               // physical port
    pkt[14] = universe & 0xff;                 // SubUni
    pkt[15] = (universe >> 8) & 0x7f;          // Net
    pkt[16] = (len >> 8) & 0xff;               // length, big endian
    pkt[17] = len & 0xff;
    pkt.set(data.subarray(0, Math.min(len, data.length)), 18);
    return pkt;
}

/** Parses an ArtDmx packet; returns null for anything else. */
export function parseArtDmx(buf) {
    if (!buf || buf.length < 18) return null;
    const id = String.fromCharCode(...buf.subarray(0, 7));
    if (id !== 'Art-Net' || buf[7] !== 0) return null;
    if (buf[8] !== 0x00 || buf[9] !== 0x50) return null;
    const len = (buf[16] << 8) | buf[17];
    return {
        sequence: buf[12],
        universe: buf[14] | (buf[15] << 8),
        data: buf.subarray(18, 18 + len),
    };
}

/** Message the browser sends over the WebSocket: 2 bytes universe (LE) + DMX data. */
export function encodeUniverseMessage(universe, data) {
    const msg = new Uint8Array(2 + data.length);
    msg[0] = universe & 0xff;
    msg[1] = (universe >> 8) & 0x7f;
    msg.set(data, 2);
    return msg;
}

export function decodeUniverseMessage(buf) {
    if (!buf || buf.length < 3) return null;
    return { universe: buf[0] | (buf[1] << 8), data: buf.subarray(2, 2 + DMX_CHANNELS) };
}
