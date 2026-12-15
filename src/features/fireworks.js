// ── Feature: Feuerwerk beim Open-Air ─────────────────────────────────────────
// Rockets rise behind the stage and burst into coloured stars: once at the
// strongest drop of a song and at the end of the last song of the playlist,
// or by hand with the „Feuerwerk!“ button. Only on stages under the open sky.
// Switch + button in „Pyrotechnik“. Logic: src/ShowExtras.js

import * as THREE from 'three';
import { LED_STAGE_PRESETS } from '../StageLayouts.js';
import { strongestDropTime, crossed, isOutdoorStage } from '../ShowExtras.js';
import { extras, switchRow, button, gridOf, toggleList } from '../ExtrasUi.js';

export const id = 'fireworks';

const MAX = 6000;
const GRAVITY = 7;

export function init(host) {
    const CFG = extras(host.CFG);
    const scene = host.scene;
    const outdoor = () => isOutdoorStage(CFG.stagePreset || 'openair', LED_STAGE_PRESETS);

    const grid = gridOf('param-pyro');
    if (grid) {
        toggleList([switchRow(CFG, {
            id: 'param-fireworks', key: 'fireworks', label: 'Feuerwerk beim größten Drop (Open-Air)',
            title: 'Über der Bühne geht ein Feuerwerk hoch: beim stärksten Drop jedes Songs und am Ende der Playlist. Nur auf Bühnen unter freiem Himmel.',
        })], { grid });
        const row = grid.querySelector('#btn-fire-confetti')?.parentElement;
        const b = button('Feuerwerk!', { id: 'btn-fire-fireworks', cls: 'btn btn-glow', title: 'Feuerwerk jetzt zünden (nur Open-Air-Bühnen)', onClick: () => show(true) });
        if (row) row.append(b); else grid.append(b);
    }

    // particle pool
    const pos = new Float32Array(MAX * 3), col = new Float32Array(MAX * 3);
    const vel = new Float32Array(MAX * 3), life = new Float32Array(MAX), maxLife = new Float32Array(MAX), base = new Float32Array(MAX * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.3, 'rgba(255,255,255,0.6)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 32, 32);
    const mat = new THREE.PointsMaterial({ size: 0.9, map: new THREE.CanvasTexture(c), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.visible = false;
    scene.add(points);
    let next = 0, alive = 0;

    function spawn(x, y, z, vx, vy, vz, l, r, gg, b) {
        const i = next; next = (next + 1) % MAX;
        pos.set([x, y, z], i * 3); vel.set([vx, vy, vz], i * 3); base.set([r, gg, b], i * 3);
        life[i] = maxLife[i] = l;
    }

    const rockets = [];
    const PALETTE = [[1, 0.3, 0.3], [1, 0.8, 0.3], [0.4, 0.8, 1], [0.6, 1, 0.4], [1, 0.4, 0.9], [1, 1, 1]];
    function launch(delay, hue) {
        rockets.push({
            wait: delay, x: (Math.random() - 0.5) * 60, y: 2, z: -38 - Math.random() * 15,
            vy: 32 + Math.random() * 8, top: 32 + Math.random() * 18,
            color: hue === null ? PALETTE[Math.floor(Math.random() * PALETTE.length)] : new THREE.Color().setHSL(hue / 360, 0.9, 0.6).toArray(),
        });
    }
    function burst(r) {
        const n = 220;
        for (let k = 0; k < n; k++) {
            const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, s = 11 + Math.random() * 3;
            const rr = Math.sqrt(1 - u * u);
            spawn(r.x, r.y, r.z, Math.cos(a) * rr * s, u * s, Math.sin(a) * rr * s, 1.6 + Math.random() * 0.8, ...r.color);
        }
    }
    function show(byHand = false, hue = null) {
        if (!byHand && !CFG.fireworks) return;
        if (!outdoor()) return;
        for (let k = 0; k < 9; k++) launch(k * 0.28 + Math.random() * 0.15, k % 3 === 0 ? hue : null);
    }

    let prevT = 0, dropAt = null, mapRef = null, firedEnd = false, lastSong = '';
    return {
        frame() {
            // triggers
            const map = host.song.map();
            if (map !== mapRef) { mapRef = map; dropAt = map ? strongestDropTime(map.sections) : null; }
            const t = host.song.syncTime ? host.song.syncTime() : 0;
            const name = host.song.name();
            if (name !== lastSong) { lastSong = name; firedEnd = false; }
            if (host.song.playing()) {
                if (crossed(prevT, t, dropAt)) show();
                const buf = host.song.buffer();
                const list = host.playlist.get();
                const isLast = list.length <= 1 || host.playlist.index() === list.length - 1;
                if (buf && isLast && !firedEnd && crossed(prevT, t, buf.duration - 6)) { firedEnd = true; show(); }
            }
            prevT = t;
        },
        lightFrame(cue, { dt }) {
            if (!rockets.length && !alive) { points.visible = false; return; }
            points.visible = true;
            for (let k = rockets.length - 1; k >= 0; k--) {
                const r = rockets[k];
                if (r.wait > 0) { r.wait -= dt; continue; }
                r.y += r.vy * dt;
                r.vy -= GRAVITY * 0.5 * dt;
                spawn(r.x + (Math.random() - 0.5) * 0.2, r.y, r.z, 0, -1, 0, 0.5, 1, 0.75, 0.45); // trail
                if (r.y >= r.top) { burst(r); rockets.splice(k, 1); }
            }
            alive = 0;
            const drag = Math.exp(-dt * 1.2);
            for (let i = 0; i < MAX; i++) {
                if (life[i] <= 0) { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0; continue; }
                alive++;
                life[i] -= dt;
                vel[i * 3] *= drag; vel[i * 3 + 1] = vel[i * 3 + 1] * drag - GRAVITY * dt; vel[i * 3 + 2] *= drag;
                pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
                const f = Math.max(0, life[i] / maxLife[i]);
                const sparkle = f < 0.35 ? (Math.random() < 0.5 ? 1.4 : 0.2) : 1;
                const l = f * f * sparkle;
                col[i * 3] = base[i * 3] * l; col[i * 3 + 1] = base[i * 3 + 1] * l; col[i * 3 + 2] = base[i * 3 + 2] * l;
            }
            geo.attributes.position.needsUpdate = true;
            geo.attributes.color.needsUpdate = true;
        },
        fire: () => show(true),
    };
}
