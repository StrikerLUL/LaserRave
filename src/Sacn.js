// sACN (ANSI E1.31) packets, the second common way to send DMX over a network
// next to Art-Net. Pure functions, used by bridge/artnet-bridge.mjs (--sacn).

export const SACN_PORT = 5568;

/** Multicast address for a sACN universe (1..63999): 239.255.hi.lo */
export function sacnMulticastAddress(universe) {
    const u = Math.max(1, Math.min(63999, universe | 0));
    return `239.255.${(u >> 8) & 0xff}.${u & 0xff}`;
}

/** LaserRave counts universes from 0 like Art-Net; sACN starts at 1. */
export function toSacnUniverse(artnetUniverse) {
    return Math.max(1, Math.min(63999, (artnetUniverse | 0) + 1));
}

/** 16-byte component id from a string (stable per bridge). */
export function makeCid(seed = 'LaserRave') {
    const cid = new Uint8Array(16);
    let h = 2166136261;
    for (let i = 0; i < 16; i++) {
        for (let k = 0; k < seed.length; k++) h = Math.imul(h ^ seed.charCodeAt(k) ^ i, 16777619);
        cid[i] = (h >>> 24) & 0xff;
    }
    return cid;
}

/**
 * Builds an E1.31 data packet (root + framing + DMP layer, start code 0).
 * @param {number} universe  sACN universe 1..63999
 * @param {number} sequence  0..255
 * @param {Uint8Array} data  up to 512 DMX values
 */
export function buildSacnPacket(universe, sequence, data, { cid = makeCid(), sourceName = 'LaserRave', priority = 100 } = {}) {
    const n = Math.min(512, data.length);
    const len = 126 + n;
    const p = new Uint8Array(len);
    const dv = new DataView(p.buffer);
    // Root layer
    dv.setUint16(0, 0x0010);                         // preamble size
    dv.setUint16(2, 0x0000);                         // postamble size
    const acn = [0x41, 0x53, 0x43, 0x2d, 0x45, 0x31, 0x2e, 0x31, 0x37, 0x00, 0x00, 0x00]; // "ASC-E1.17\0\0\0"
    p.set(acn, 4);
    dv.setUint16(16, 0x7000 | (len - 16));          // flags + length
    dv.setUint32(18, 0x00000004);                    // VECTOR_ROOT_E131_DATA
    p.set(cid.subarray(0, 16), 22);
    // Framing layer
    dv.setUint16(38, 0x7000 | (len - 38));
    dv.setUint32(40, 0x00000002);                    // VECTOR_E131_DATA_PACKET
    const name = String(sourceName).slice(0, 63);
    for (let i = 0; i < name.length; i++) p[44 + i] = name.charCodeAt(i) & 0x7f;
    p[108] = Math.max(0, Math.min(200, priority | 0));
    dv.setUint16(109, 0);                            // sync address
    p[111] = sequence & 0xff;
    p[112] = 0;                                      // options
    dv.setUint16(113, universe & 0xffff);
    // DMP layer
    dv.setUint16(115, 0x7000 | (len - 115));
    p[117] = 0x02;                                   // VECTOR_DMP_SET_PROPERTY
    p[118] = 0xa1;                                   // address & data type
    dv.setUint16(119, 0x0000);                       // first property address
    dv.setUint16(121, 0x0001);                       // address increment
    dv.setUint16(123, n + 1);                        // property value count (start code + data)
    p[125] = 0;                                      // DMX start code
    p.set(data.subarray(0, n), 126);
    return p;
}

/** Parses an E1.31 data packet; null for anything else. */
export function parseSacnPacket(buf) {
    if (!buf || buf.length < 126) return null;
    const id = String.fromCharCode(...buf.subarray(4, 13));
    if (id !== 'ASC-E1.17') return null;
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (dv.getUint32(18) !== 4 || dv.getUint32(40) !== 2 || buf[117] !== 2) return null;
    const count = dv.getUint16(123) - 1;
    let name = '';
    for (let i = 44; i < 108 && buf[i]; i++) name += String.fromCharCode(buf[i]);
    return { universe: dv.getUint16(113), sequence: buf[111], priority: buf[108], sourceName: name, data: buf.subarray(126, 126 + count) };
}
