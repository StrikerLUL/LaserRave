// ── Feature: Sonnenuntergang beim Open-Air ───────────────────────────────────
// A sky dome over the open-air stages: the set starts at dusk and gets
// darker song by song until it is night at the end of the playlist, so the
// lasers get stronger the darker it gets. Or a fixed time of day.
// Switch + select in „Bühne & Aufbau“. Logic: src/ShowExtras.js (skyAt)

import * as THREE from 'three';
import { LED_STAGE_PRESETS } from '../StageLayouts.js';
import { skyAt, setProgress, setSky, isOutdoorStage, SKY_MODES } from '../ShowExtras.js';
import { extras, setExtra, switchRow, gridOf } from '../ExtrasUi.js';

export const id = 'sky-cycle';

const MODE_LABELS = {
    set: 'Läuft mit dem Set (Abend → Nacht)',
    sunset: 'Immer Sonnenuntergang',
    dusk: 'Immer Dämmerung',
    night: 'Immer Nacht',
};

export function init(host) {
    const CFG = extras(host.CFG);
    const scene = host.scene;

    const grid = gridOf('param-stage-preset');
    if (grid) {
        const box = document.createElement('div');
        box.className = 'control-group';
        box.title = 'Himmel über den Open-Air-Bühnen. Im Set-Modus beginnt die Playlist in der Dämmerung und endet in der Nacht, damit die Laser von Anfang an kräftig leuchten.';
        box.append(switchRow(CFG, { id: 'param-sky', key: 'sky', label: 'Himmel (Open-Air)' }));
        const sel = document.createElement('select');
        sel.id = 'param-sky-mode';
        sel.innerHTML = SKY_MODES.map(m => `<option value="${m}">${MODE_LABELS[m]}</option>`).join('');
        sel.value = CFG.skyMode;
        sel.addEventListener('change', () => setExtra(CFG, 'skyMode', sel.value));
        box.append(sel);
        const preset = document.getElementById('param-stage-preset').closest('.control-group');
        if (preset) preset.after(box); else grid.append(box);
    }

    const uniforms = {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSun: { value: 0 },
        uAlpha: { value: 1 },
    };
    const dome = new THREE.Mesh(
        new THREE.SphereGeometry(420, 32, 16),
        new THREE.ShaderMaterial({
            uniforms,
            side: THREE.BackSide,
            depthWrite: false,
            depthTest: false,
            fog: false,
            vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
            fragmentShader: `
                uniform vec3 uTop; uniform vec3 uHorizon; uniform float uSun; uniform float uAlpha;
                varying vec3 vDir;
                void main(){
                    float h = clamp(vDir.y, -0.2, 1.0);
                    float k = pow(clamp(h, 0.0, 1.0), 0.55);
                    vec3 c = mix(uHorizon, uTop, k);
                    // glow + sun disc behind the stage (towards -z), just above the horizon
                    vec3 sunDir = normalize(vec3(0.25, uSun, -1.0));
                    float d = max(dot(normalize(vDir), sunDir), 0.0);
                    float vis = smoothstep(-0.12, 0.05, uSun);
                    c += vec3(1.0, 0.5, 0.2) * pow(d, 90.0) * 0.35 * vis;
                    c += vec3(0.9, 0.6, 0.35) * smoothstep(0.99955, 0.99975, d) * vis;
                    if (h < 0.0) c = mix(c, uHorizon * 0.4, clamp(-h * 5.0, 0.0, 1.0));
                    gl_FragColor = vec4(c, 1.0);
                }`,
        }),
    );
    dome.renderOrder = -1000; // opaque, drawn first: everything else covers it
    dome.visible = false;
    scene.add(dome);

    const amb = host.lights && host.lights.ambient, sun = host.lights && host.lights.sun;
    let ambBase = amb ? amb.intensity : 0, sunBase = sun ? sun.intensity : 0;
    let ambSet = null, sunSet = null;

    function restoreLights() {
        if (amb && ambSet !== null && amb.intensity === ambSet) amb.intensity = ambBase;
        if (sun && sunSet !== null && sun.intensity === sunSet) sun.intensity = sunBase;
        if (sun) sun.color.setRGB(1, 1, 1);
        ambSet = sunSet = null;
    }

    return {
        showFrame() {
            const on = CFG.sky && isOutdoorStage(CFG.stagePreset || 'openair', LED_STAGE_PRESETS);
            if (!on) { if (dome.visible) { dome.visible = false; restoreLights(); } return; }
            // the stage code sets the light levels when a stage is built: take those as base
            if (amb && amb.intensity !== ambSet) ambBase = amb.intensity;
            if (sun && sun.intensity !== sunSet) sunBase = sun.intensity;
            const buf = host.song.buffer();
            const list = host.playlist.get();
            const p = setProgress({
                index: Math.max(0, host.playlist.index()), count: Math.max(1, list.length),
                time: host.song.position(), duration: buf ? buf.duration : 0,
            });
            const sky = skyAt(setSky(p), CFG.skyMode);
            uniforms.uTop.value.setRGB(...sky.top);
            uniforms.uHorizon.value.setRGB(...sky.horizon);
            uniforms.uSun.value = sky.sun;
            dome.visible = true;
            if (amb) { amb.intensity = ambBase + sky.light * 0.9; ambSet = amb.intensity; }
            if (sun) {
                sun.intensity = sunBase + sky.light * 1.2; sunSet = sun.intensity;
                sun.color.setRGB(1, 0.7 + sky.light * 0.3, 0.5 + sky.light * 0.4);
            }
        },
    };
}
