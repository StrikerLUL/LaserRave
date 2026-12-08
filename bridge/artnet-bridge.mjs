#!/usr/bin/env node
// LaserRave → Art-Net bridge.
//
// Browsers cannot send UDP, so LaserRave sends its DMX universes over a WebSocket
// to this small server, which forwards them as Art-Net (ArtDmx) to your DMX
// interface, laser or lighting desk. No dependencies: plain Node 18+.
//
//   npm run bridge                         # broadcast to 2.255.255.255
//   npm run bridge -- --host 192.168.1.50  # send to one Art-Net node
//   npm run bridge -- --ws 7475 --port 6454 --bind 127.0.0.1
//   npm run bridge -- --link               # also relay Ableton Link tempo/beat
//   npm run bridge -- --sacn               # send sACN (E1.31) multicast instead of Art-Net
//   npm run bridge -- --sacn --host 192.168.1.50   # sACN unicast to one node
//
// Ableton Link needs a native module that is not installed by default:
//   npm install abletonlink     (needs a C++ build toolchain)
// With --link the bridge joins the Link session on your network and sends
// {type:'link', bpm, beat, phase, peers} to LaserRave about 30 times a second.
//
// Then in LaserRave: Live tab → "DMX / Art-Net" → enable, address ws://localhost:7475

import http from 'node:http';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildArtDmx, decodeUniverseMessage, ARTNET_PORT } from '../src/ArtNet.js';
import { buildSacnPacket, sacnMulticastAddress, toSacnUniverse, makeCid, SACN_PORT } from '../src/Sacn.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function parseArgs(argv) {
    const opts = { host: '2.255.255.255', port: ARTNET_PORT, ws: 7475, bind: '127.0.0.1', quiet: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i], v = argv[i + 1];
        if (a === '--host' && v) { opts.host = v; opts.hostGiven = true; i++; }
        else if (a === '--port' && v) { opts.port = +v; opts.portGiven = true; i++; }
        else if (a === '--sacn') opts.sacn = true;
        else if (a === '--ws' && v) { opts.ws = +v; i++; }
        else if (a === '--bind' && v) { opts.bind = v; i++; }
        else if (a === '--quiet') opts.quiet = true;
        else if (a === '--link') opts.link = true;
        else if (a === '--help' || a === '-h') opts.help = true;
    }
    return opts;
}

// Minimal WebSocket framing (RFC 6455), enough for one browser tab sending
// small binary messages. Fragmented messages are reassembled.
function makeFrameReader(onMessage, onClose, onPing) {
    let buf = Buffer.alloc(0);
    let fragments = [];
    return chunk => {
        buf = Buffer.concat([buf, chunk]);
        for (;;) {
            if (buf.length < 2) return;
            const fin = (buf[0] & 0x80) !== 0;
            const op = buf[0] & 0x0f;
            const masked = (buf[1] & 0x80) !== 0;
            let len = buf[1] & 0x7f, off = 2;
            if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
            else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
            if (len > 1 << 20) { onClose(); return; } // refuse absurd frames
            const maskOff = off;
            if (masked) off += 4;
            if (buf.length < off + len) return;
            const payload = Buffer.from(buf.subarray(off, off + len));
            if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[maskOff + (i & 3)];
            buf = buf.subarray(off + len);
            if (op === 0x8) { onClose(); return; }
            if (op === 0x9) { onPing(payload); continue; }
            if (op === 0xA) continue;
            if (op === 0x0 || op === 0x1 || op === 0x2) {
                fragments.push({ op, payload });
                if (fin) {
                    const first = fragments[0];
                    const data = Buffer.concat(fragments.map(f => f.payload));
                    fragments = [];
                    onMessage(first.op === 0x1 ? 'text' : 'binary', data);
                }
            }
        }
    };
}

function frame(op, payload) {
    const len = payload.length;
    const head = len < 126 ? Buffer.from([0x80 | op, len])
        : len < 65536 ? Buffer.from([0x80 | op, 126, len >> 8, len & 0xff])
        : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeBigUInt64BE(BigInt(len), 2); return b; })();
    return Buffer.concat([head, payload]);
}

export function startBridge(opts = {}) {
    const o = { ...parseArgs([]), ...opts };
    if (!o.hostGiven) o.hostGiven = !!opts.host && opts.host !== '2.255.255.255';
    if (o.sacn && !o.portGiven && (opts.port == null || opts.port === ARTNET_PORT)) o.port = SACN_PORT;
    const cid = makeCid('LaserRave-' + Math.random().toString(36).slice(2));
    const proto = o.sacn ? 'sACN' : 'Art-Net';
    const targetLabel = o.sacn ? (o.hostGiven ? `sACN ${o.host}:${o.port}` : `sACN Multicast :${o.port}`) : `${o.host}:${o.port}`;
    const log = o.quiet ? () => {} : (...a) => console.log('[artnet-bridge]', ...a);
    const udp = dgram.createSocket('udp4');
    udp.on('error', e => log('UDP error:', e.message));
    udp.bind(() => { try { udp.setBroadcast(true); } catch (e) { /* not supported */ } });
    const seq = new Map(); // universe → sequence 1..255
    let packets = 0;
    const clients = new Set();
    const broadcast = obj => { const buf = Buffer.from(JSON.stringify(obj)); clients.forEach(c => c(0x1, buf)); };
    const link = o.link ? startLinkRelay(o.linkModule, broadcast, log) : null;

    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' });
        res.end(`LaserRave ${proto} bridge → ${targetLabel} (${packets} packets sent)\n`);
    });

    server.on('upgrade', (req, socket) => {
        const key = req.headers['sec-websocket-key'];
        if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
        const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
        socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
            `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
        socket.setNoDelay(true);
        log('LaserRave connected from', req.socket.remoteAddress);
        const send = (op, data) => { if (!socket.destroyed) socket.write(frame(op, data)); };
        send(0x1, Buffer.from(JSON.stringify({ type: 'hello', target: targetLabel, protocol: proto, link: !!link })));
        clients.add(send);
        if (o.link) link.then(l => { if (!l) send(0x1, Buffer.from(JSON.stringify({ type: 'link-unavailable' }))); });
        const close = () => { if (!socket.destroyed) { socket.end(frame(0x8, Buffer.alloc(0))); } };
        socket.on('data', makeFrameReader((kind, data) => {
            if (kind === 'text') {
                let msg; try { msg = JSON.parse(data.toString('utf8')); } catch (_) { return; }
                if (msg && msg.type === 'link-tempo' && link) link.then(l => l && l.setTempo(+msg.bpm));
                return;
            }
            if (kind !== 'binary') return;
            const msg = decodeUniverseMessage(new Uint8Array(data.buffer, data.byteOffset, data.length));
            if (!msg) return;
            const s = (seq.get(msg.universe) || 0) % 255 + 1;
            seq.set(msg.universe, s);
            if (o.sacn) {
                const u = toSacnUniverse(msg.universe);
                udp.send(buildSacnPacket(u, s, msg.data, { cid }), o.port, o.hostGiven ? o.host : sacnMulticastAddress(u));
            } else {
                udp.send(buildArtDmx(msg.universe, s, msg.data), o.port, o.host);
            }
            packets++;
        }, close, p => send(0xA, p)));
        socket.on('error', () => {});
        socket.on('close', () => { clients.delete(send); log('LaserRave disconnected'); });
    });

    return new Promise(resolve => {
        server.listen(o.ws, o.bind, () => {
            const port = server.address().port;
            log(`listening on ws://${o.bind}:${port} → ${proto} ${targetLabel}`);
            resolve({
                port,
                get packets() { return packets; },
                close: () => new Promise(r => { udp.close(); if (link) link.then(l => l && l.stop()); server.closeAllConnections?.(); server.close(() => r()); }),
            });
        });
    });
}

/**
 * Joins the Ableton Link session through the optional `abletonlink` module and
 * calls `broadcast` with the tempo and beat ~30 times a second. Resolves to
 * null (with a hint in the log) when the module is not installed.
 * `mod` lets tests pass a fake module.
 */
export async function startLinkRelay(mod, broadcast, log = () => {}) {
    let AbletonLink = mod;
    if (!AbletonLink) {
        try { AbletonLink = (await import('abletonlink')).default; } catch (_) {
            log('Ableton Link: module "abletonlink" not installed. Run: npm install abletonlink');
            return null;
        }
    }
    let link;
    try { link = new AbletonLink(); } catch (e) { log('Ableton Link failed to start:', e.message); return null; }
    try { link.enable?.(); } catch (_) { /* older versions enable themselves */ }
    log('Ableton Link enabled');
    link.startUpdate(33, (beat, phase, bpm) => {
        broadcast({ type: 'link', bpm, beat, phase, quantum: link.quantum || 4, peers: link.numPeers ?? link.peers ?? 0 });
    });
    return {
        setTempo: bpm => { if (bpm >= 20 && bpm <= 999) link.bpm = bpm; },
        stop: () => { try { link.stopUpdate(); } catch (_) {} try { link.disable?.(); } catch (_) {} },
    };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
        console.log('Usage: node bridge/artnet-bridge.mjs [--host 2.255.255.255] [--port 6454] [--ws 7475] [--bind 127.0.0.1] [--link] [--sacn]');
        process.exit(0);
    }
    startBridge(opts);
}
