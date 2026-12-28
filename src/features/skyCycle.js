// ── Feature: Sonnenuntergang beim Open-Air ───────────────────────────────────
// A sky dome over the open-air stages: the set starts at dusk and gets
// darker song by song until it is night at the end of the playlist, so the
// lasers get stronger the darker it gets. Or a fixed time of day.
// Clouds, moon and lightning belong to the sky too: the weather itself (rain,
// snow, ground fog, select „Wetter“) is src/features/weather.js.
// Switch + select in „Bühne & Aufbau“. Logic: src/ShowExtras.js (skyAt), src/WeatherMood.js

import * as THREE from 'three';
import { STAGE_PRESETS } from '../StagePresets.js';
import { skyAt, setProgress, skyProgress, isOutdoorStage, SKY_MODES } from '../ShowExtras.js';
import { boltPath, lightningAt, weatherOf, weatherSky } from '../WeatherMood.js';
import { extras, setExtra, switchRow, gridOf } from '../ExtrasUi.js';

export const id = 'sky-cycle';

const MODE_LABELS = {
    set: 'Läuft mit dem Set (Abend → Nacht)',
    evening: 'Ganzer Abend (Sonnenuntergang → Nacht)',
    sunset: 'Immer Sonnenuntergang',
    dusk: 'Immer Dämmerung',
    night: 'Immer Nacht',
    dawn: 'Bis zum Sonnenaufgang (Nacht → Morgen)',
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
        uClouds: { value: 0 },
        uTime: { value: 0 },
        uFlash: { value: 0 },
        uFlashSide: { value: 0 },
        uShow: { value: new THREE.Color(0, 0, 0) },
        uMoon: { value: 0 },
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
                uniform vec3 uTop; uniform vec3 uHorizon; uniform float uSun;
                uniform float uClouds; uniform float uTime; uniform float uFlash; uniform float uFlashSide;
                uniform vec3 uShow; uniform float uMoon;
                varying vec3 vDir;
                float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
                float noise(vec2 p){
                    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
                }
                float fbm(vec2 p){
                    float v = 0.0, a = 0.5;
                    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
                    return v;
                }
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
                    // moon: up on the left, only when it is dark and the clouds let it through
                    float m = max(dot(normalize(vDir), normalize(vec3(-0.78, 0.52, -1.0))), 0.0);
                    float spots = 0.75 + 0.25 * noise(vDir.xy * 60.0);
                    c += vec3(0.75, 0.78, 0.85) * (smoothstep(0.99985, 0.9999, m) * spots + pow(m, 900.0) * 0.08) * uMoon;
                    if (uClouds > 0.01 && h > -0.02) {
                        // a flat layer of clouds that drifts over the stage
                        vec2 p = vDir.xz / (max(h, 0.0) + 0.16) * 1.1 + vec2(uTime * 0.012, uTime * 0.004);
                        float n = fbm(p);
                        float cover = smoothstep(0.72 - uClouds * 0.5, 0.95 - uClouds * 0.35, n);
                        vec3 cloud = mix(uHorizon, uTop, 0.55) * (0.45 + 0.75 * n) + vec3(0.012, 0.013, 0.018);
                        // the show lights the clouds over the stage from below
                        float over = smoothstep(0.55, 1.0, dot(normalize(vDir), normalize(vec3(0.0, 0.45, -1.0))));
                        cloud += uShow * over * (0.3 + n) * 0.09;
                        // lightning inside the clouds
                        float side = smoothstep(0.5, 1.0, dot(normalize(vDir), normalize(vec3(uFlashSide * 0.9, 0.35, -1.0))));
                        cloud += vec3(0.55, 0.6, 0.85) * uFlash * (0.12 + side) * n;
                        c = mix(c, cloud, cover * smoothstep(-0.02, 0.1, h));
                    }
                    if (h < 0.0) c = mix(c, uHorizon * 0.4, clamp(-h * 5.0, 0.0, 1.0));
                    gl_FragColor = vec4(c, 1.0);
                }`,
        }),
    );
    dome.renderOrder = -1000; // opaque, drawn first: everything else covers it
    dome.visible = false;
    scene.add(dome);

    // the bolt itself: one ribbon behind the stage, redrawn for every strike
    const BOLT = 14;
    const boltPos = new THREE.BufferAttribute(new Float32Array((BOLT + 1) * 2 * 3), 3);
    const boltGeo = new THREE.BufferGeometry();
    boltGeo.setAttribute('position', boltPos);
    boltGeo.setIndex(Array.from({ length: BOLT }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2]).flat());
    const bolt = new THREE.Mesh(boltGeo, new THREE.MeshBasicMaterial({
        color: 0xcfd8ff, transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    }));
    bolt.visible = false;
    bolt.frustumCulled = false;
    scene.add(bolt);
    let boltSeed = null;
    function drawBolt(strike) {
        bolt.visible = strike.level > 0.12 && !CFG.flashGuard;
        if (!bolt.visible) return;
        bolt.material.opacity = Math.min(1, strike.level * 1.4);
        if (boltSeed === strike.seed) return;
        boltSeed = strike.seed;
        boltPath(strike.seed, BOLT).forEach(([x, y], i) => {
            const w = 0.9 * (0.35 + y * 0.65), cx = strike.side * 190 + x * 130;
            boltPos.setXYZ(i * 2, cx - w, y * 150 - 2, -260);
            boltPos.setXYZ(i * 2 + 1, cx + w, y * 150 - 2, -260);
        });
        boltPos.needsUpdate = true;
    }

    // stars of the current stage (rebuilt with it)
    let stars = null, starsBase = 0;
    function dimStars(level) {
        if (!stars || !stars.parent) {
            stars = scene.getObjectByName('stars') || null;
            if (stars) starsBase = stars.material.opacity;
        }
        if (stars) stars.material.opacity = starsBase * level;
    }
    const showCol = new THREE.Color();
    let clock = 0;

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
        showFrame({ dt }) {
            const on = CFG.sky && isOutdoorStage(CFG.stagePreset || 'openair', STAGE_PRESETS);
            if (!on) { if (dome.visible) { dome.visible = bolt.visible = false; dimStars(1); restoreLights(); } return; }
            // the stage code sets the light levels when a stage is built: take those as base
            if (amb && amb.intensity !== ambSet) ambBase = amb.intensity;
            if (sun && sun.intensity !== sunSet) sunBase = sun.intensity;
            const buf = host.song.buffer();
            const list = host.playlist.get();
            const p = setProgress({
                index: Math.max(0, host.playlist.index()), count: Math.max(1, list.length),
                time: host.song.position(), duration: buf ? buf.duration : 0,
            });
            const w = weatherOf(CFG.weather);
            const sky = weatherSky(skyAt(skyProgress(CFG.skyMode, p), CFG.skyMode), w);
            clock += dt;
            // with a song the strikes stand still on its clock (same in the video export)
            const strike = w.lightning
                ? lightningAt(host.song.playing() ? host.song.position() : clock, host.song.playing() ? host.song.dropTimes() : [], { gentle: CFG.flashGuard })
                : { level: 0, side: 0, seed: 0 };
            drawBolt(strike);
            uniforms.uClouds.value += (w.clouds - uniforms.uClouds.value) * Math.min(1, dt * 1.5);
            uniforms.uTime.value = clock;
            uniforms.uFlash.value = strike.level;
            uniforms.uFlashSide.value = strike.side;
            uniforms.uMoon.value = Math.max(0, 1 - sky.light * 6) * (1 - w.clouds * 0.9);
            host.lightColor(showCol);
            uniforms.uShow.value.copy(showCol);
            dimStars(1 - uniforms.uClouds.value * 0.95);
            uniforms.uTop.value.setRGB(...sky.top);
            uniforms.uHorizon.value.setRGB(...sky.horizon);
            uniforms.uSun.value = sky.sun;
            dome.visible = true;
            if (amb) { amb.intensity = ambBase + sky.light * 0.9 + strike.level * 0.25; ambSet = amb.intensity; }
            if (sun) {
                sun.intensity = sunBase + sky.light * 1.2 + strike.level * 1.2; sunSet = sun.intensity;
                if (strike.level > 0.05) sun.color.setRGB(0.8, 0.87, 1);
                else sun.color.setRGB(1, 0.7 + sky.light * 0.3, 0.5 + sky.light * 0.4);
            }
        },
    };
}
