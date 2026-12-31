// ── Feature: Publikum – Handylichter, Jubel, Moshpit und Menge ───────────────
// • Handylichter: in ruhigen Teilen halten Leute Handys (weiß) oder Feuerzeuge
//   (warm, flackernd) hoch, im Drop sind sie weg.
// • Jubel: beim Drop jubelt die Menge hörbar (Web Audio, kein Sample), leise
//   unter der Musik. Lautstärke einstellbar, Knopf zum Ausprobieren.
// • Moshpit: bei Rock und Metal (oder bei jedem Drop) öffnet sich vor dem Drop
//   ein Kreis, im Drop rennen alle hinein (src/Moshpit.js, src/app/liveCrowd.js).
// Logic: src/ShowExtras.js (phoneShare, personRank, cheerOnPartChange)

import * as THREE from 'three';
import { phoneShare, personRank, cheerOnPartChange } from '../ShowExtras.js';
import { PIT_MODES } from '../Moshpit.js';
import { extras, switchRow, selectRow, sliderRow, button, toggleList } from '../ExtrasUi.js';

export const id = 'crowd-extras';

function glowTexture() {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.18, 'rgba(255,255,255,0.85)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.18)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
}

/** A short synthesised crowd cheer (noise bands + rising "wooo" voices). */
export function playCheer(ctx, volume = 0.5, seconds = 3.2) {
    if (!ctx || volume <= 0) return;
    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, now);
    out.gain.linearRampToValueAtTime(0.32 * volume, now + 0.35);
    out.gain.setTargetAtTime(0, now + seconds * 0.45, seconds * 0.25);
    out.connect(ctx.destination);

    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    for (const [f, q, g] of [[550, 0.8, 0.7], [1200, 1.2, 0.5], [2600, 1.5, 0.25]]) {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
        const gn = ctx.createGain(); gn.gain.value = g;
        src.connect(bp).connect(gn).connect(out);
        src.start(now); src.stop(now + seconds);
    }
    // single voices: vowel-like formant on a rising saw
    for (let v = 0; v < 14; v++) {
        const t0 = now + Math.random() * 0.6;
        const dur = 0.8 + Math.random() * 1.4;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        const f0 = 180 + Math.random() * 260;
        osc.frequency.setValueAtTime(f0, t0);
        osc.frequency.linearRampToValueAtTime(f0 * (1.25 + Math.random() * 0.3), t0 + dur * 0.6);
        osc.frequency.linearRampToValueAtTime(f0 * 1.05, t0 + dur);
        const form = ctx.createBiquadFilter();
        form.type = 'bandpass'; form.frequency.value = 700 + Math.random() * 500; form.Q.value = 4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.05, t0 + 0.12);
        g.gain.linearRampToValueAtTime(0, t0 + dur);
        osc.connect(form).connect(g).connect(out);
        osc.start(t0); osc.stop(t0 + dur + 0.05);
    }
}

export function init(host) {
    const CFG = extras(host.CFG);
    const scene = host.scene;

    // UI: next to the "Publikum" switch
    const anchor = document.getElementById('param-livecrowd');
    const grid = anchor && anchor.closest('.controls-grid');
    if (grid) {
        const list = toggleList([
            switchRow(CFG, { id: 'param-phonelights', key: 'phoneLights', label: 'Handylichter im Publikum', title: 'In ruhigen Teilen halten Leute Handys und Feuerzeuge hoch.' }),
            switchRow(CFG, { id: 'param-cheer', key: 'cheer', label: 'Jubel beim Drop (Ton)', title: 'Die Menge jubelt hörbar, wenn der Drop kommt. Leise unter der Musik.' }),
        ], { grid });
        list.classList.add('span-all');
        const vol = sliderRow(CFG, { id: 'param-cheer-volume', key: 'cheerVolume', label: 'Jubel-Lautstärke', min: 0.1, max: 1, step: 0.05, format: v => Math.round(v * 100) + '%' });
        vol.classList.add('span-all');
        list.after(vol);
        const row = document.createElement('div');
        row.className = 'btn-row span-all';
        row.append(button('Jubel testen', { id: 'btn-cheer-test', onClick: () => playCheer(host.audio.ctx() || newCtx(), CFG.cheerVolume) }));
        vol.after(row);
        const pit = selectRow(CFG, { id: 'param-crowd-pit', key: 'crowdPit', label: 'Moshpit', options: PIT_MODES, title: 'Vor dem Drop öffnet sich ein Kreis, im Drop rennen alle hinein. „Automatisch“ erkennt Rock- und Metal-Bands am Namen der Datei.' });
        pit.classList.add('span-all');
        const amount = sliderRow(CFG, { id: 'param-crowd-amount', key: 'crowdAmount', label: 'Größe der Menge', min: 0.2, max: 1, step: 0.1, format: v => Math.round(v * 100) + '%', title: 'Wie viele Leute da sind. Weniger hilft langsamen Rechnern.' });
        amount.classList.add('span-all');
        amount.querySelector('input').addEventListener('change', () => host.rebuildCrowd());
        row.after(pit, amount);
    }
    let ownCtx = null;
    const newCtx = () => (ownCtx = ownCtx || (typeof AudioContext !== 'undefined' ? new AudioContext() : null));

    // Phone lights: one point per crowd member
    const tex = glowTexture();
    const mat = new THREE.PointsMaterial({
        size: 0.7, map: tex, vertexColors: true, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    let points = null, posArr = null, colArr = null, levels = null, count = -1;
    function rebuild(n) {
        if (points) { scene.remove(points); points.geometry.dispose(); }
        count = n;
        posArr = new Float32Array(n * 3);
        colArr = new Float32Array(n * 3);
        levels = new Float32Array(n);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
        points = new THREE.Points(geo, mat);
        points.frustumCulled = false;
        scene.add(points);
    }

    let prevPart, lastCheer = -1e9, time = 0;
    return {
        lightFrame(cue, { dt, offline }) {
            time += dt;
            // cheering
            if (CFG.cheer && cheerOnPartChange(prevPart, cue.part) && time - lastCheer > 8) {
                lastCheer = time;
                if (!offline) playCheer(host.audio.ctx(), CFG.cheerVolume);
            }
            prevPart = cue.part;

            const crowd = host.crowd ? host.crowd() : [];
            if (!CFG.phoneLights || !crowd.length) { if (points) points.visible = false; return; }
            if (crowd.length !== count) rebuild(crowd.length);
            points.visible = true;
            const share = phoneShare(cue.part);
            const k = 1 - Math.exp(-dt * 1.5);
            for (let i = 0; i < count; i++) {
                const c = crowd[i];
                const rank = personRank(i);
                levels[i] += ((c.mesh.visible && c.phone ? 1 : 0) - levels[i]) * k;
                c.phoneLevel = levels[i];
                const lighter = rank < share * 0.25;
                // the light sits in the raised hand (Crowd.js); from behind you mostly see the screen
                posArr[i * 3] = c.hand.x;
                posArr[i * 3 + 1] = c.hand.y + 0.07;
                posArr[i * 3 + 2] = c.hand.z;
                let l = levels[i] * (c.front ? 1.3 : 0.75);
                if (lighter) l *= 0.8 + Math.sin(time * 23 + i * 7) * 0.1 + Math.sin(time * 37 + i) * 0.08;
                colArr[i * 3] = l * (lighter ? 1.0 : 0.85);
                colArr[i * 3 + 1] = l * (lighter ? 0.62 : 0.9);
                colArr[i * 3 + 2] = l * (lighter ? 0.25 : 1.0);
            }
            points.geometry.attributes.position.needsUpdate = true;
            points.geometry.attributes.color.needsUpdate = true;
        },
    };
}
