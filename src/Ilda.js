// ILDA image files (.ild) for real laser projectors and laser software.
// A beam show maps well onto ILDA: the projector scans between the beam
// directions so fast that every point becomes a beam in the haze. Each
// recorded frame turns the lasers' pan/tilt/colour into points, with blanked
// moves in between. Format 5 (2D, true colour) is written.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/**
 * Turns one frame of fixtures [{pan, tilt, r, g, b, intensity}] (radians,
 * 0..1) into ILDA points. scanDeg = full scan angle the projector covers.
 */
export function beamsToIldaPoints(fixtures, { scanDeg = 60, dwell = 4, blankSteps = 2, minIntensity = 0.03 } = {}) {
    const half = (scanDeg * Math.PI / 180) / 2;
    const pts = [];
    let last = null;
    for (const f of fixtures || []) {
        const lit = (f.intensity || 0) >= minIntensity;
        if (!lit) continue;
        const x = Math.round(clamp((f.pan || 0) / half, -1, 1) * 32767);
        const y = Math.round(clamp(-(f.tilt || 0) / half, -1, 1) * 32767);
        const k = clamp(f.intensity, 0, 1);
        const r = Math.round(clamp(f.r, 0, 1) * k * 255), g = Math.round(clamp(f.g, 0, 1) * k * 255), b = Math.round(clamp(f.b, 0, 1) * k * 255);
        // blanked travel from the previous beam
        const from = last || { x, y };
        for (let s = 1; s <= blankSteps; s++) {
            const t = s / blankSteps;
            pts.push({ x: Math.round(from.x + (x - from.x) * t), y: Math.round(from.y + (y - from.y) * t), r: 0, g: 0, b: 0, blank: true });
        }
        for (let d = 0; d < dwell; d++) pts.push({ x, y, r, g, b, blank: false });
        last = { x, y };
    }
    if (!pts.length) pts.push({ x: 0, y: 0, r: 0, g: 0, b: 0, blank: true }); // dark frame
    return pts;
}

function header(view, off, { format, name, company, records, frame, total, projector }) {
    const put = (s, at, n) => { for (let i = 0; i < n; i++) view.setUint8(at + i, i < s.length ? s.charCodeAt(i) & 0x7f : 0); };
    put('ILDA', off, 4);
    view.setUint8(off + 7, format);
    put(name, off + 8, 8);
    put(company, off + 16, 8);
    view.setUint16(off + 24, records);
    view.setUint16(off + 26, frame);
    view.setUint16(off + 28, total);
    view.setUint8(off + 30, projector);
}

/** frames: [[{x, y, r, g, b, blank}]] → Uint8Array (.ild, format 5) */
export function encodeIlda(frames, { name = 'LaserRv', company = 'LaserRv', projector = 0 } = {}) {
    const list = (frames || []).filter(f => f && f.length).map(f => f.slice(0, 65535));
    let size = 32; // end header
    for (const f of list) size += 32 + f.length * 8;
    const buf = new Uint8Array(size);
    const v = new DataView(buf.buffer);
    let off = 0;
    list.forEach((pts, i) => {
        header(v, off, { format: 5, name, company, records: pts.length, frame: i, total: list.length, projector });
        off += 32;
        pts.forEach((p, k) => {
            v.setInt16(off, clamp(p.x | 0, -32768, 32767));
            v.setInt16(off + 2, clamp(p.y | 0, -32768, 32767));
            v.setUint8(off + 4, (k === pts.length - 1 ? 0x80 : 0) | (p.blank ? 0x40 : 0));
            v.setUint8(off + 5, p.b & 0xff);
            v.setUint8(off + 6, p.g & 0xff);
            v.setUint8(off + 7, p.r & 0xff);
            off += 8;
        });
    });
    header(v, off, { format: 5, name, company, records: 0, frame: list.length, total: list.length, projector });
    return buf;
}

/** Reads format-5 frames back (for tests and a quick check of a file). */
export function decodeIlda(buf) {
    const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const frames = [];
    let off = 0;
    while (off + 32 <= buf.length) {
        if (String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3]) !== 'ILDA') throw new Error('Keine ILDA-Datei');
        const format = buf[off + 7], n = v.getUint16(off + 24);
        off += 32;
        if (n === 0) break;
        if (format !== 5) throw new Error(`ILDA-Format ${format} wird nicht gelesen`);
        const pts = [];
        for (let k = 0; k < n; k++, off += 8) {
            const st = buf[off + 4];
            pts.push({ x: v.getInt16(off), y: v.getInt16(off + 2), blank: !!(st & 0x40), last: !!(st & 0x80), b: buf[off + 5], g: buf[off + 6], r: buf[off + 7] });
        }
        frames.push(pts);
    }
    return frames;
}
