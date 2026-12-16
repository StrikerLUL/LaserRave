// ── Feature: Feuerwerk beim Open-Air ─────────────────────────────────────────
// Rockets rise behind the stage and burst on the beat: at the strongest drop of
// a song (or every drop), at the end of the last song of the playlist, or by
// hand with the „Feuerwerk!“ button. Only on stages under the open sky.
// Eight shell types, colour sets, size/amount/height and a synthesised sound
// (whoosh, boom with echo, crackle). Settings: „Feuerwerk einstellen“ in the
// Pyrotechnik section. Logic: src/Fireworks.js, sound: src/FireworksSound.js.

import * as THREE from 'three';
import { LED_STAGE_PRESETS } from '../StageLayouts.js';
import { strongestDropTime, crossed, isOutdoorStage } from '../ShowExtras.js';
import { extras, setExtra, switchRow, sliderRow, button, gridOf, toggleList } from '../ExtrasUi.js';
import {
    SHELL_TYPES, PALETTES, GOLD, pickColors, pickType, burstStars, planShow, rocketCount, starCount, soundDelay,
} from '../Fireworks.js';
import { createFireworksSound } from '../FireworksSound.js';

export const id = 'fireworks';

const MAX = 16000;
const GRAVITY = 6.5;
const RISE = 1.7;              // seconds from launch to burst
const LISTENER = [0, 8, 50];   // roughly where the crowd hears it (for echo delay and stereo)
const LIGHTS = 2; // always in the scene (switching lights on/off recompiles every shader)

const VS = `
attribute float aSize;
attribute vec3 aColor;
uniform float uScale;
varying vec3 vColor;
void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 0.0, 96.0);
    gl_Position = projectionMatrix * mv;
}`;
const FS = `
varying vec3 vColor;
void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = dot(p, p) * 4.0;
    float a = exp(-d * 4.0) * 0.75 + exp(-d * 28.0) * 0.55;
    gl_FragColor = vec4(vColor * a, 1.0);
}`;

function selectRow(CFG, { id: elId, key, label, options, title = '' }) {
    const group = document.createElement('div');
    group.className = 'control-group';
    if (title) group.title = title;
    const lab = document.createElement('label');
    lab.htmlFor = elId;
    lab.textContent = label;
    const sel = document.createElement('select');
    sel.id = elId;
    for (const [v, text] of Object.entries(options)) sel.append(new Option(text, v));
    sel.value = String(extras(CFG)[key]);
    sel.addEventListener('change', () => setExtra(CFG, key, sel.value));
    group.append(lab, sel);
    return group;
}

export function init(host) {
    const CFG = extras(host.CFG);
    const scene = host.scene;
    const outdoor = () => isOutdoorStage(CFG.stagePreset || 'openair', LED_STAGE_PRESETS);

    // ── Sound ────────────────────────────────────────────────────────────────
    let ownCtx = null;
    const getCtx = () => {
        const c = host.audio && host.audio.ctx ? host.audio.ctx() : null;
        if (c) return c;
        if (!ownCtx && typeof AudioContext !== 'undefined') ownCtx = new AudioContext();
        return ownCtx;
    };
    const sound = createFireworksSound(getCtx);
    sound.setVolume(CFG.fwVolume);

    // ── UI ───────────────────────────────────────────────────────────────────
    let fireBtn = null;
    const grid = gridOf('param-pyro');
    if (grid) {
        toggleList([switchRow(CFG, {
            id: 'param-fireworks', key: 'fireworks', label: 'Feuerwerk beim größten Drop (Open-Air)',
            title: 'Über der Bühne geht ein Feuerwerk hoch: beim stärksten Drop jedes Songs und am Ende der Playlist. Nur auf Bühnen unter freiem Himmel.',
        })], { grid });
        const row = grid.querySelector('#btn-fire-confetti')?.parentElement;
        fireBtn = button('Feuerwerk!', { id: 'btn-fire-fireworks', cls: 'btn btn-glow', title: 'Feuerwerk jetzt zünden (nur Open-Air-Bühnen)', onClick: () => show(true) });
        if (row) row.append(fireBtn); else grid.append(fireBtn);

        const more = document.createElement('details');
        more.className = 'more';
        more.id = 'fireworks-settings';
        const sum = document.createElement('summary');
        sum.textContent = 'Feuerwerk einstellen';
        more.append(sum);
        const pct = v => Math.round(v * 100) + '%';
        const pair = (...els) => { const d = document.createElement('div'); d.className = 'field-row'; d.append(...els); return d; };
        more.append(
            pair(
                selectRow(CFG, { id: 'param-fw-style', key: 'fwStyle', label: 'Raketen', options: { mix: 'Gemischt', ...SHELL_TYPES } }),
                selectRow(CFG, { id: 'param-fw-colors', key: 'fwColors', label: 'Farben', options: Object.fromEntries(Object.entries(PALETTES).map(([k, p]) => [k, p.label])) }),
            ),
            pair(
                sliderRow(CFG, { id: 'param-fw-size', key: 'fwSize', label: 'Größe', min: 0.5, max: 2, step: 0.1, format: pct }),
                sliderRow(CFG, { id: 'param-fw-amount', key: 'fwAmount', label: 'Menge', min: 0.3, max: 3, step: 0.1, format: pct }),
            ),
            pair(
                sliderRow(CFG, { id: 'param-fw-height', key: 'fwHeight', label: 'Höhe', min: 0.6, max: 1.6, step: 0.1, format: pct }),
                sliderRow(CFG, { id: 'param-fw-volume', key: 'fwVolume', label: 'Lautstärke', min: 0, max: 1.5, step: 0.05, format: v => (v > 0 ? pct(v) : 'stumm') }),
            ),
            toggleList([
                switchRow(CFG, { id: 'param-fw-onbeat', key: 'fwOnBeat', label: 'Im Takt platzen', title: 'Die Raketen platzen genau auf den Beats des Songs' }),
                switchRow(CFG, { id: 'param-fw-alldrops', key: 'fwAllDrops', label: 'Bei jedem Drop', title: 'Nicht nur beim größten Drop, sondern bei jedem Drop ein kleines Feuerwerk' }),
            ]),
        );
        more.querySelector('#param-fw-volume')?.addEventListener('input', () => sound.setVolume(CFG.fwVolume));
        grid.append(more);
    }

    // ── Particles ────────────────────────────────────────────────────────────
    const pos = new Float32Array(MAX * 3), col = new Float32Array(MAX * 3), sizeA = new Float32Array(MAX);
    const vel = new Float32Array(MAX * 3), base = new Float32Array(MAX * 3);
    const life = new Float32Array(MAX), maxLife = new Float32Array(MAX), drag = new Float32Array(MAX);
    const size = new Float32Array(MAX), trail = new Float32Array(MAX), trailAcc = new Float32Array(MAX);
    const crackle = new Uint8Array(MAX), kind = new Uint8Array(MAX); // kind: 0 star, 1 spark, 2 flash, 3 smoke
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizeA, 1));
    const mat = new THREE.ShaderMaterial({
        vertexShader: VS, fragmentShader: FS, uniforms: { uScale: { value: 500 } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.visible = false;
    scene.add(points);

    // a few lights so bursts light up the stage and the crowd
    const lights = [];
    for (let i = 0; i < LIGHTS; i++) {
        const l = new THREE.PointLight(0xffffff, 0, 260, 1.2);
        scene.add(l);
        lights.push({ l, level: 0 });
    }
    let nextLight = 0;

    let next = 0, alive = 0;
    function spawn(x, y, z, vx, vy, vz, l, r, g, b, o = {}) {
        const i = next; next = (next + 1) % MAX;
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
        base[i * 3] = r; base[i * 3 + 1] = g; base[i * 3 + 2] = b;
        life[i] = maxLife[i] = l;
        drag[i] = o.drag ?? 1.3;
        size[i] = o.size ?? 1;
        trail[i] = o.trail ?? 0;
        trailAcc[i] = 0;
        crackle[i] = o.crackle ?? 0;
        kind[i] = o.kind ?? 0;
        return i;
    }

    const pan = x => Math.max(-1, Math.min(1, x / 45));
    const dist = (x, y, z) => Math.hypot(x - LISTENER[0], y - LISTENER[1], z - LISTENER[2]);

    const rockets = [];
    function launch(r) {
        rockets.push(r);
        sound.launch(pan(r.x), RISE, soundDelay(dist(r.x, 0, r.z)) + Math.max(0, r.wait), Math.random() < 0.3);
    }

    function burst(r) {
        const s = CFG.fwSize;
        const speed = 15 * s * (0.85 + Math.random() * 0.3);
        const stars = burstStars(r.type, starCount(r.type, s), speed);
        for (const st of stars) {
            const c = st.gold ? GOLD : r.colors[st.c];
            spawn(r.x, r.y, r.z, st.v[0], st.v[1], st.v[2], st.life * (0.9 + Math.random() * 0.2), c[0], c[1], c[2],
                { drag: st.drag, size: 0.9 * st.size * Math.sqrt(s), trail: st.trail, crackle: st.crackle });
        }
        // flash at the centre + a little smoke
        spawn(r.x, r.y, r.z, 0, 0, 0, 0.18, 1.2, 1.1, 1, { kind: 2, size: 8 * s, drag: 0 });
        const L = lights[nextLight]; nextLight = (nextLight + 1) % LIGHTS;
        L.l.position.set(r.x, r.y, r.z);
        L.l.color.setRGB(...r.colors[0]);
        L.level = 1.6 * s;
        const d = soundDelay(dist(r.x, r.y, r.z));
        sound.boom(pan(r.x), s, d);
        if (r.type === 'knister') sound.crackle(pan(r.x), d + 0.75, 1.1, 60);
        if (r.type === 'weide') sound.crackle(pan(r.x), d + 1.2, 2.2, 25);
    }

    function show(byHand = false, { finale = false, small = false } = {}) {
        if (!byHand && !CFG.fireworks) return false;
        if (!outdoor()) {
            if (byHand && fireBtn) {
                const old = fireBtn.textContent;
                fireBtn.textContent = 'Nur Open-Air';
                setTimeout(() => { fireBtn.textContent = old; }, 1600);
            }
            return false;
        }
        const ctx = getCtx();
        if (ctx && ctx.state === 'suspended' && byHand) ctx.resume().catch(() => {});
        const playing = host.song.playing();
        const bpm = playing && host.song.bpm ? host.song.bpm() : 0;
        const beatSec = bpm > 40 ? 60 / bpm : 0;
        const phase = beatSec && host.song.beatPhase ? host.song.beatPhase() : 0;
        const toBeat = beatSec ? (1 - (phase - Math.floor(phase))) * beatSec : 0;
        let count = rocketCount(CFG.fwAmount, finale);
        if (small) count = Math.max(2, Math.round(count / 3));
        const plan = planShow({ count, rise: RISE, beatSec, toBeat, onBeat: CFG.fwOnBeat });
        const h = CFG.fwHeight;
        const hue = lastHue;
        plan.forEach((p, i) => {
            // pairs left/right every fourth rocket, otherwise spread over the sky
            const mirror = i % 4 === 3 && i > 0;
            const prevX = rockets.length ? rockets[rockets.length - 1].x : 0;
            const x = mirror ? -prevX : (Math.random() - 0.5) * 70;
            const type = pickType(CFG.fwStyle);
            launch({
                wait: p.launch, x, y: 2, z: -42 - Math.random() * 18,
                top: (36 + Math.random() * 16) * h, t: 0,
                type, colors: pickColors(CFG.fwColors, Math.random, hue),
            });
        });
        return true;
    }

    let prevT = 0, dropAt = null, mapRef = null, firedEnd = false, lastSong = '', lastHue = null;
    return {
        frame() {
            const map = host.song.map();
            if (map !== mapRef) { mapRef = map; dropAt = map ? strongestDropTime(map.sections) : null; }
            const t = host.song.syncTime ? host.song.syncTime() : 0;
            const name = host.song.name();
            if (name !== lastSong) { lastSong = name; firedEnd = false; }
            if (host.song.playing()) {
                if (crossed(prevT, t, dropAt)) show(false);
                else if (CFG.fwAllDrops && host.song.dropTimes) {
                    for (const d of host.song.dropTimes() || []) if (crossed(prevT, t, d)) { show(false, { small: true }); break; }
                }
                const buf = host.song.buffer();
                const list = host.playlist.get();
                const isLast = list.length <= 1 || host.playlist.index() === list.length - 1;
                if (buf && isLast && !firedEnd && crossed(prevT, t, buf.duration - 8)) { firedEnd = true; show(false, { finale: true }); }
            }
            prevT = t;
        },
        lightFrame(cue, { dt }) {
            if (cue && cue.hue !== null && cue.hue !== undefined) lastHue = cue.hue;
            for (const L of lights) {
                L.level *= Math.exp(-dt * 7);
                L.l.intensity = L.level > 0.02 ? L.level * 900 : 0;
            }
            if (!rockets.length && !alive) { points.visible = false; return; }
            points.visible = true;
            const fov = host.camera && host.camera.get ? host.camera.get().fov : 50;
            const hpx = host.canvas ? host.canvas().height : 800;
            mat.uniforms.uScale.value = hpx / (2 * Math.tan(fov * Math.PI / 360));

            for (let k = rockets.length - 1; k >= 0; k--) {
                const r = rockets[k];
                if (r.wait > 0) { r.wait -= dt; continue; }
                r.t += dt;
                const f = Math.min(1, r.t / RISE);
                const y = r.y + (r.top - r.y) * (1 - (1 - f) * (1 - f)); // slows down near the top
                const x = r.x + Math.sin(r.t * 7 + r.z) * 0.15;
                // rocket head + falling gold sparks
                spawn(x, y, r.z, 0, 0, 0, 0.06, 1.4, 1.1, 0.7, { kind: 2, size: 1.6, drag: 0 });
                for (let s = 0; s < 3; s++) {
                    spawn(x + (Math.random() - 0.5) * 0.3, y - Math.random() * 0.6, r.z, (Math.random() - 0.5) * 1.5, -2 - Math.random() * 3,
                        (Math.random() - 0.5) * 1.5, 0.35 + Math.random() * 0.4, 1, 0.65, 0.3, { kind: 1, size: 0.45 });
                }
                if (f >= 1) { burst({ ...r, x, y }); rockets.splice(k, 1); }
            }

            alive = 0;
            const wind = 0.6;
            for (let i = 0; i < MAX; i++) {
                const i3 = i * 3;
                if (life[i] <= 0) { col[i3] = col[i3 + 1] = col[i3 + 2] = 0; sizeA[i] = 0; continue; }
                alive++;
                life[i] -= dt;
                const dr = Math.exp(-dt * drag[i]);
                vel[i3] = vel[i3] * dr + wind * dt; vel[i3 + 1] = vel[i3 + 1] * dr - GRAVITY * dt * (kind[i] === 2 ? 0 : 1); vel[i3 + 2] *= dr;
                pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
                const f = Math.max(0, life[i] / maxLife[i]);
                // trailing sparks (chrysanthemum, willow, palm)
                if (trail[i] > 0 && f > 0.15) {
                    trailAcc[i] += trail[i] * dt;
                    while (trailAcc[i] >= 1) {
                        trailAcc[i] -= 1;
                        spawn(pos[i3], pos[i3 + 1], pos[i3 + 2], vel[i3] * 0.1, vel[i3 + 1] * 0.1 - 0.5, vel[i3 + 2] * 0.1,
                            0.5 + Math.random() * 0.5, 1, 0.62, 0.25, { kind: 1, size: 0.4 * size[i], drag: 2 });
                    }
                }
                // glitter pops near the end
                if (crackle[i] && f < 0.4) {
                    crackle[i] = 0;
                    for (let s = 0; s < 3; s++) {
                        spawn(pos[i3], pos[i3 + 1], pos[i3 + 2], (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6,
                            0.12 + Math.random() * 0.15, 1.6, 1.6, 1.5, { kind: 1, size: 0.7, drag: 4 });
                    }
                    life[i] = 0;
                    continue;
                }
                let l;
                if (kind[i] === 2) l = f;                                   // flash
                else if (kind[i] === 1) l = f * (Math.random() < 0.3 ? 0.4 : 1); // flickering spark
                else l = (f > 0.85 ? 1.6 : 1) * Math.pow(f, 1.3) * (f < 0.3 && Math.random() < 0.35 ? 0.25 : 1);
                col[i3] = base[i3] * l; col[i3 + 1] = base[i3 + 1] * l; col[i3 + 2] = base[i3 + 2] * l;
                sizeA[i] = size[i] * (kind[i] === 2 ? 0.6 + f * 0.4 : 0.6 + f * 0.6);
            }
            geo.attributes.position.needsUpdate = true;
            geo.attributes.aColor.needsUpdate = true;
            geo.attributes.aSize.needsUpdate = true;
        },
        fire: () => show(true),
    };
}
