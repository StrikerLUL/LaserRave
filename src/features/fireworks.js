// ── Feature: Feuerwerk beim Open-Air ─────────────────────────────────────────
// Rockets rise behind the stage and burst exactly on the drop and on the beats
// after it: at the strongest drop of a song (or every drop), at the end of the
// last song of the playlist, or by hand with the „Feuerwerk!“ button. When each
// rocket starts is planned ahead in src/EffectTimeline.js. Only on stages under
// the open sky and on own stages.
// Eight shell types, colour sets, size/amount/height and a synthesised sound
// (whoosh, boom with echo, crackle). Settings: „Feuerwerk einstellen“ in the
// Pyrotechnik section. Logic: src/Fireworks.js, sound: src/FireworksSound.js.

import * as THREE from 'three';
import { STAGE_PRESETS } from '../StagePresets.js';
import { isOutdoorStage } from '../ShowExtras.js';
import { extras, switchRow, sliderRow, selectRow, button, gridOf, toggleList } from '../ExtrasUi.js';
import {
    SHELL_TYPES, PALETTES, GOLD, pickColors, burstStars, planShow, rocketCount, starCount, soundDelay,
} from '../Fireworks.js';
import { ROCKET_RISE as RISE, fireworksTimeline, passed, rocketPlan, seededRandom, timelineKey } from '../EffectTimeline.js';
import { songLyricEvents } from '../LyricTriggers.js';
import { createFireworksSound } from '../FireworksSound.js';

export const id = 'fireworks';

const MAX = 16000;
const GRAVITY = 6.5;
const SMOKES = 140;
const START_Y = 2;
const LISTENER = [0, 8, 50];   // roughly where the crowd hears it (for echo delay and stereo)
const LIGHTS = 2; // always in the scene (switching lights on/off recompiles every shader)

const VS = `
attribute float aSize;
attribute vec3 aColor;
uniform float uScale;
uniform float uMax;
varying vec3 vColor;
void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 0.0, uMax);
    gl_Position = projectionMatrix * mv;
}`;
const FS = `
varying vec3 vColor;
void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = dot(p, p) * 4.0;
    float glow = exp(-d * 5.0) * 0.7, core = exp(-d * 26.0);
    // the middle of a burning star is almost white, its glow keeps the colour
    vec3 hot = mix(vColor, vec3(max(vColor.r, max(vColor.g, vColor.b))), 0.25);
    gl_FragColor = vec4(vColor * glow + hot * core * 0.9, 1.0);
}`;
const SMOKE_VS = `
attribute float aSize;
attribute vec4 aColor;
uniform float uScale;
varying vec4 vColor;
void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(1.0, -mv.z);
    gl_Position = projectionMatrix * mv;
}`;
const SMOKE_FS = `
varying vec4 vColor;
void main() {
    vec2 p = gl_PointCoord - 0.5;
    float a = max(0.0, 1.0 - dot(p, p) * 4.0);
    gl_FragColor = vec4(vColor.rgb, vColor.a * a * a);
}`;

export function init(host) {
    const CFG = extras(host.CFG);
    const scene = host.scene;
    const outdoor = () => CFG.stagePreset === 'custom' || isOutdoorStage(CFG.stagePreset || 'openair', STAGE_PRESETS);

    // ── Sound ────────────────────────────────────────────────────────────────
    // no live sound while a video is exported (it is mixed into the file, see exportSound)
    const quiet = () => !!(host.offline && host.offline());
    const sound = createFireworksSound(host.audio.effectCtx);
    sound.setVolume(CFG.fwVolume);

    // ── UI ───────────────────────────────────────────────────────────────────
    let fireBtn = null;
    const grid = gridOf('param-pyro');
    if (grid) {
        toggleList([switchRow(CFG, {
            id: 'param-fireworks', key: 'fireworks', label: 'Feuerwerk beim größten Drop (Open-Air)',
            title: 'Über der Bühne geht ein Feuerwerk hoch: beim stärksten Drop jedes Songs und am Ende der Playlist. Nur auf Bühnen unter freiem Himmel und auf der eigenen Bühne.',
        })], { grid });
        const row = grid.querySelector('#btn-fire-confetti')?.parentElement;
        fireBtn = button('Feuerwerk!', { id: 'btn-fire-fireworks', cls: 'btn btn-glow', title: 'Feuerwerk jetzt zünden (nur unter freiem Himmel)', onClick: () => show() });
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
    const crackle = new Uint8Array(MAX), kind = new Uint8Array(MAX); // kind: 0 star, 1 spark, 2 flash
    const buffer = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    const uniforms = { uScale: { value: 500 }, uMax: { value: 96 } };
    const addPoints = (geo, vertexShader, fragmentShader, blending, order) => {
        const p = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, blending }));
        p.frustumCulled = false;
        p.visible = false;
        p.renderOrder = order;
        scene.add(p);
        return p;
    };
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', buffer(pos, 3));
    geo.setAttribute('aColor', buffer(col, 3));
    geo.setAttribute('aSize', buffer(sizeA, 1));
    const points = addPoints(geo, VS, FS, THREE.AdditiveBlending, 2);

    // smoke: a few big soft puffs per burst, drift away with the wind
    const smokes = [];
    const sPos = new Float32Array(SMOKES * 3), sCol = new Float32Array(SMOKES * 4), sSize = new Float32Array(SMOKES);
    const smokeGeo = new THREE.BufferGeometry();
    smokeGeo.setAttribute('position', buffer(sPos, 3));
    smokeGeo.setAttribute('aColor', buffer(sCol, 4));
    smokeGeo.setAttribute('aSize', buffer(sSize, 1));
    const smokePoints = addPoints(smokeGeo, SMOKE_VS, SMOKE_FS, THREE.NormalBlending, 1);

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

    // ── Rockets ──────────────────────────────────────────────────────────────
    // { x, z, top, type, seed, colors } + either `launch` / `burst` in song time
    // (song: true) or `wait`: seconds until a rocket fired by hand starts
    const rockets = [];
    let lastHue = null;

    const pan = x => Math.max(-1, Math.min(1, x / 45));
    const dist = (x, y, z) => Math.hypot(x - LISTENER[0], y - LISTENER[1], z - LISTENER[2]);
    // Real bursts are heard later than seen. Here they belong to the music, so only a hint of it is left.
    const heard = (x, y, z) => Math.min(0.06, soundDelay(dist(x, y, z)));
    const whistles = r => r.seed % 10 < 3;

    function burstSound(snd, r, delay) {
        snd.boom(pan(r.x), CFG.fwSize, delay);
        if (r.type === 'knister') snd.crackle(pan(r.x), delay + 0.75, 1.1, 60);
        if (r.type === 'weide') snd.crackle(pan(r.x), delay + 1.2, 2.2, 25);
    }

    /** t0: how long the rocket has been flying already (jump into the middle of a show). */
    function launch(p, { wait = 0, song = false, t0 = 0 } = {}) {
        rockets.push({ ...p, wait, song, t: t0, colors: pickColors(CFG.fwColors, seededRandom(p.seed), lastHue) });
        if (!quiet() && t0 < 0.3) sound.launch(pan(p.x), RISE, heard(p.x, 0, p.z) + wait, whistles(p));
    }

    function burst(r, x, y) {
        const s = CFG.fwSize, rnd = seededRandom(r.seed + 1);
        const speed = 30 * s * (0.85 + rnd() * 0.3);
        for (const st of burstStars(r.type, starCount(r.type, s), speed, rnd)) {
            const c = st.gold ? GOLD : r.colors[st.c];
            spawn(x, y, r.z, st.v[0], st.v[1], st.v[2], st.life * (0.9 + rnd() * 0.2), c[0], c[1], c[2],
                { drag: st.drag * 1.15, size: 1.45 * st.size * Math.sqrt(s), trail: st.trail, crackle: st.crackle });
        }
        // a short flash in the colour of the shell
        const [cr, cg, cb] = r.colors[0].map(v => 0.15 + v * 0.45);
        spawn(x, y, r.z, 0, 0, 0, 0.12, cr, cg, cb, { kind: 2, size: 3.5 * s, drag: 0 });
        for (let k = 0; k < 5; k++) {
            if (smokes.length >= SMOKES) smokes.shift();
            const a = rnd() * Math.PI * 2, d = (2 + rnd() * 7) * s;
            smokes.push({ x: x + Math.cos(a) * d, y: y + Math.sin(a) * d * 0.8, z: r.z - 2 - rnd() * 4, age: 0, life: 5.5 + rnd() * 3, from: 7 * s, to: (15 + rnd() * 8) * s, glow: r.colors[0], vx: Math.cos(a) * 1.2, vy: 0.3 + rnd() * 0.5 });
        }
        const L = lights[nextLight]; nextLight = (nextLight + 1) % LIGHTS;
        L.l.position.set(x, y, r.z);
        L.l.color.setRGB(...r.colors[0]);
        L.level = 1.6 * s;
        if (!quiet()) burstSound(sound, r, heard(x, y, r.z));
    }

    /** Fireworks right now (button): bursts on the next beats that can still be reached. */
    function show() {
        if (!outdoor()) {
            if (fireBtn) {
                const old = fireBtn.textContent;
                fireBtn.textContent = 'Nur Open-Air';
                setTimeout(() => { fireBtn.textContent = old; }, 1600);
            }
            return false;
        }
        if (host.effects.blocked()) return false;
        const bpm = host.song.playing() ? host.song.bpm() : 0;
        const beatSec = bpm > 40 ? 60 / bpm : 0;
        const phase = beatSec ? host.song.beatPhase() : 0;
        const toBeat = beatSec ? (1 - (phase - Math.floor(phase))) * beatSec : 0;
        const plan = planShow({ count: rocketCount(CFG.fwAmount), rise: RISE, beatSec, toBeat, onBeat: CFG.fwOnBeat });
        for (const p of rocketPlan(plan.map(b => b.burst), { style: CFG.fwStyle, height: CFG.fwHeight })) launch(p, { wait: Math.max(0, p.launch) });
        return true;
    }

    // ── The rockets of the song ──────────────────────────────────────────────
    let planKey = '', words = null, plan = [];
    function songRockets() {
        const map = host.song.map(), buf = host.song.buffer();
        if (!CFG.fireworks || !map || !outdoor() || host.song.live()) return [];
        const list = host.playlist.get();
        const finale = !!buf && (list.length <= 1 || host.playlist.index() === list.length - 1);
        const o = { amount: CFG.fwAmount, onBeat: CFG.fwOnBeat, allDrops: CFG.fwAllDrops, finale, duration: buf ? buf.duration : 0, style: CFG.fwStyle, height: CFG.fwHeight };
        const k = timelineKey(map) + JSON.stringify(o), sung = songLyricEvents(map, CFG);
        if (k !== planKey || sung !== words) { planKey = k; words = sung; plan = fireworksTimeline(map, { ...o, lyrics: sung }); }
        return plan;
    }
    function dropSongRockets() {
        for (let k = rockets.length - 1; k >= 0; k--) if (rockets[k].song) rockets.splice(k, 1);
    }

    let wasPlaying = false, prevT = 0, songT = 0;
    return {
        showFrame() {
            const playing = host.song.playing();
            if (!playing || host.effects.blocked()) {
                if (wasPlaying) { dropSongRockets(); sound.silence(); }
                wasPlaying = false;
                return;
            }
            const t = songT = host.song.syncTime();
            const list = songRockets();
            if (!wasPlaying || t < prevT || t - prevT > 1) {
                // start or jump: rockets that are in the air at this moment go on from there
                if (wasPlaying) sound.silence();
                dropSongRockets();
                for (const r of list) if (r.launch <= t && r.burst > t) launch(r, { song: true, t0: t - r.launch });
            } else for (const r of passed(list, prevT, t, 'launch')) launch(r, { song: true });
            wasPlaying = true;
            prevT = t;
        },
        effectsStop() {
            rockets.length = 0; smokes.length = 0;
            life.fill(0); sizeA.fill(0);
            alive = 0;
            for (const L of lights) { L.level = 0; L.l.intensity = 0; }
            points.visible = smokePoints.visible = false;
            sound.silence();
        },
        exportSound(ctx, { start, end }) {
            const snd = createFireworksSound(() => ctx);
            snd.setVolume(CFG.fwVolume);
            for (const r of songRockets()) {
                if (r.launch >= start && r.launch < end) snd.launch(pan(r.x), RISE, r.launch - start + heard(r.x, 0, r.z), whistles(r));
                if (r.burst >= start && r.burst < end) burstSound(snd, r, r.burst - start + heard(r.x, r.top, r.z));
            }
        },
        crowdGlow(color) {
            for (const L of lights) { const g = Math.min(1.2, L.level) * 0.7; color.r += L.l.color.r * g; color.g += L.l.color.g * g; color.b += L.l.color.b * g; }
        },
        lightFrame(cue, { dt }) {
            if (cue && cue.hue !== null && cue.hue !== undefined) lastHue = cue.hue;
            for (const L of lights) {
                L.level *= Math.exp(-dt * 7);
                L.l.intensity = L.level > 0.02 ? L.level * 220 : 0;
            }
            if (!rockets.length && !alive && !smokes.length) { points.visible = smokePoints.visible = false; return; }
            points.visible = true;
            const fov = host.camera && host.camera.get ? host.camera.get().fov : 50;
            const hpx = host.canvas ? host.canvas().height : 800;
            uniforms.uScale.value = hpx / (2 * Math.tan(fov * Math.PI / 360));
            uniforms.uMax.value = hpx * 0.12;
            const windX = CFG.windX || 0, wind = 0.5 + windX * 0.5; // m/s

            for (let k = rockets.length - 1; k >= 0; k--) {
                const r = rockets[k];
                if (r.wait > 0) { r.wait -= dt; continue; }
                r.t = r.song ? songT - r.launch : r.t + dt;
                const f = Math.max(0, Math.min(1, r.t / RISE));
                const y = START_Y + (r.top - START_Y) * (1 - (1 - f) * (1 - f)); // slows down near the top
                const x = r.x + Math.sin(r.t * 7 + r.z) * 0.15 + windX * 0.15 * f * f;
                if (r.t >= RISE - 0.004) { burst(r, x, y); rockets.splice(k, 1); continue; }
                // rocket head + falling gold sparks
                spawn(x, y, r.z, 0, 0, 0, 0.06, 1.4, 1.1, 0.7, { kind: 2, size: 1.6, drag: 0 });
                for (let s = 0; s < 3; s++) {
                    spawn(x + (Math.random() - 0.5) * 0.3, y - Math.random() * 0.6, r.z, (Math.random() - 0.5) * 1.5, -2 - Math.random() * 3,
                        (Math.random() - 0.5) * 1.5, 0.35 + Math.random() * 0.4, 1, 0.65, 0.3, { kind: 1, size: 0.6 });
                }
            }

            alive = 0;
            for (let i = 0; i < MAX; i++) {
                const i3 = i * 3;
                if (life[i] <= 0) { col[i3] = col[i3 + 1] = col[i3 + 2] = 0; sizeA[i] = 0; continue; }
                alive++;
                life[i] -= dt;
                const f = Math.max(0, life[i] / maxLife[i]);
                if (kind[i] !== 2) {
                    const dr = Math.exp(-dt * drag[i]);
                    vel[i3] = wind + (vel[i3] - wind) * dr; vel[i3 + 1] = vel[i3 + 1] * dr - GRAVITY * dt; vel[i3 + 2] *= dr;
                    pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
                }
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
                            0.12 + Math.random() * 0.15, 1.6, 1.6, 1.5, { kind: 1, size: 0.9, drag: 4 });
                    }
                    life[i] = 0;
                    continue;
                }
                let l;
                if (kind[i] === 2) l = f;                                   // flash
                else if (kind[i] === 1) l = f * (Math.random() < 0.3 ? 0.4 : 1); // flickering spark
                // in the first moment all stars are in one spot: dim there, or the burst is one white blob
                else l = 1.15 * Math.min(1, 0.04 + (maxLife[i] - life[i]) * 1.8) * Math.pow(f, 1.1) * (f < 0.3 && Math.random() < 0.35 ? 0.25 : 1);
                col[i3] = base[i3] * l; col[i3 + 1] = base[i3 + 1] * l; col[i3 + 2] = base[i3 + 2] * l;
                sizeA[i] = size[i] * (kind[i] === 2 ? 0.6 + f * 0.4 : 0.6 + f * 0.6);
            }
            geo.attributes.position.needsUpdate = true;
            geo.attributes.aColor.needsUpdate = true;
            geo.attributes.aSize.needsUpdate = true;

            for (let i = smokes.length - 1; i >= 0; i--) if (smokes[i].age >= smokes[i].life) smokes.splice(i, 1);
            smokes.forEach((m, i) => {
                m.age += dt;
                const a = Math.min(1, m.age / m.life), slow = Math.exp(-m.age * 0.6);
                m.x += (wind * (1 - slow) + m.vx * slow) * dt; m.y += (m.vy + (CFG.windY || 0) * 0.1) * dt;
                sPos[i * 3] = m.x; sPos[i * 3 + 1] = m.y; sPos[i * 3 + 2] = m.z;
                sSize[i] = m.from + (m.to - m.from) * Math.sqrt(a);
                // lit by its own burst for a moment, then grey
                const lit = Math.exp(-m.age * 2.2) * 0.5;
                for (let c = 0; c < 3; c++) sCol[i * 4 + c] = 0.1 + m.glow[c] * lit;
                sCol[i * 4 + 3] = 0.2 * Math.min(1, m.age * 3) * (1 - a);
            });
            smokeGeo.setDrawRange(0, smokes.length);
            smokePoints.visible = smokes.length > 0;
            smokeGeo.attributes.position.needsUpdate = true;
            smokeGeo.attributes.aColor.needsUpdate = true;
            smokeGeo.attributes.aSize.needsUpdate = true;
        },
        fire: show,
        /** what is in the air right now (tests, debugging) */
        counts: () => ({ rockets: rockets.length, stars: alive, smoke: smokes.length }),
    };
}
