// ── Feature: Wetter über den Open-Air-Bühnen ─────────────────────────────────
// Select „Wetter“ under the sky switch: clouds, ground fog, rain, thunderstorm,
// snow. Clouds and lightning are drawn by the sky (skyCycle.js); here are rain
// (the switch „Regen“), snow and the fog over the ground.
// Logic: src/WeatherMood.js

import * as THREE from 'three';
import { STAGE_PRESETS } from '../StagePresets.js';
import { isOutdoorStage } from '../ShowExtras.js';
import { WEATHER, weatherOf } from '../WeatherMood.js';
import { extras, selectRow } from '../ExtrasUi.js';

export const id = 'weather';

const FLAKES = 3500, FOG_BANKS = 70;

function makeSnow() {
    const pos = new Float32Array(FLAKES * 3);
    for (let i = 0; i < FLAKES; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 100;
        pos[i * 3 + 1] = Math.random() * 36;
        pos[i * 3 + 2] = -45 + Math.random() * 100;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const uniforms = { uTime: { value: 0 }, uLevel: { value: 0 }, uCol: { value: new THREE.Color() } };
    const pts = new THREE.Points(geo, new THREE.ShaderMaterial({
        uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        vertexShader: `
            uniform float uTime; varying float vA;
            void main(){
                vec3 p = position;
                float k = fract(p.x * 7.13 + p.z * 3.7);          // every flake falls and swings its own way
                p.y = mod(p.y - uTime * (1.1 + k * 1.1), 36.0);
                p.x += sin(uTime * (0.4 + k * 0.5) + k * 40.0) * 0.9;
                p.z += cos(uTime * (0.3 + k * 0.4) + k * 25.0) * 0.7;
                vec4 mv = modelViewMatrix * vec4(p, 1.0);
                vA = (0.45 + 0.55 * k) * smoothstep(0.5, 3.0, -mv.z);
                gl_PointSize = clamp((0.09 + k * 0.08) * 620.0 / max(0.5, -mv.z), 1.5, 14.0);
                gl_Position = projectionMatrix * mv;
            }`,
        fragmentShader: `
            uniform float uLevel; uniform vec3 uCol; varying float vA;
            void main(){
                float r = length(gl_PointCoord - 0.5) * 2.0;
                gl_FragColor = vec4((vec3(0.42, 0.46, 0.55) + uCol * 0.35) * (1.0 - smoothstep(0.2, 1.0, r)) * vA * uLevel, 1.0);
            }`,
    }));
    pts.frustumCulled = false;
    pts.name = 'snow';
    return { obj: pts, uniforms };
}

/** Banks of fog that crawl over the ground: soft sprites, fading out at the floor. */
function makeFog() {
    const uniforms = { uTime: { value: 0 }, uLevel: { value: 0 }, uCol: { value: new THREE.Color() } };
    const quad = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.attributes.position);
    geo.setAttribute('uv', quad.attributes.uv);
    const bank = new Float32Array(FOG_BANKS * 4); // x, z, width, own number 0..1
    for (let i = 0; i < FOG_BANKS; i++) {
        bank.set([(Math.random() - 0.5) * 130, -24 + (i / FOG_BANKS) * 74, 14 + Math.random() * 16, Math.random()], i * 4);
    }
    geo.setAttribute('aBank', new THREE.InstancedBufferAttribute(bank, 4));
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
        vertexShader: `
            attribute vec4 aBank; uniform float uTime;
            varying vec2 vP; varying float vSeed; varying float vNear;
            void main(){
                float x = mod(aBank.x + 65.0 + uTime * (0.5 + aBank.w * 0.7), 130.0) - 65.0;
                float h = 2.6 + aBank.w * 1.8;
                vec3 c = vec3(x, 0.0, aBank.y);
                vec3 side = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
                vec3 w = c + side * position.x * aBank.z + vec3(0.0, uv.y * h, 0.0);
                vP = uv; vSeed = aBank.w * 40.0;
                vec4 mv = viewMatrix * vec4(w, 1.0);
                // soft at the ends of the way and right in front of the camera
                vNear = smoothstep(3.0, 12.0, -mv.z) * smoothstep(65.0, 48.0, abs(x));
                gl_Position = projectionMatrix * mv;
            }`,
        fragmentShader: `
            uniform float uTime; uniform float uLevel; uniform vec3 uCol;
            varying vec2 vP; varying float vSeed; varying float vNear;
            float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float noise(vec2 p){
                vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
                return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
            }
            void main(){
                vec2 p = vec2(vP.x * 5.0 + vSeed, vP.y * 1.6 - uTime * 0.05 + vSeed);
                float n = noise(p) * 0.6 + noise(p * 2.3 + uTime * 0.06) * 0.4;
                float side = smoothstep(0.0, 0.35, vP.x) * smoothstep(1.0, 0.65, vP.x);
                float up = smoothstep(0.0, 0.12, vP.y) * (1.0 - smoothstep(0.15 + n * 0.35, 0.55 + n * 0.45, vP.y));
                float a = side * up * (0.35 + 0.65 * n) * 0.2 * uLevel * vNear;
                gl_FragColor = vec4(vec3(0.13, 0.14, 0.18) + uCol * 0.2, a);
            }`,
    }));
    mesh.frustumCulled = false;
    mesh.name = 'ground-fog';
    mesh.renderOrder = 1;
    return { obj: mesh, uniforms };
}

export function init(host) {
    const CFG = extras(host.CFG);
    const labels = Object.fromEntries(Object.entries(WEATHER).map(([k, w]) => [k, w.label]));
    let applied = '';       // weather + stage the rain switch was last set for
    const row = selectRow(CFG, {
        id: 'param-weather', key: 'weather', label: 'Wetter (Open-Air)', options: labels,
        title: 'Wolken, Bodennebel, Regen, Gewitter oder Schnee. Beim Gewitter schlägt auf jedem Drop ein Blitz ein. In Hallen bleibt es trocken.',
    });
    const mode = document.getElementById('param-sky-mode');
    if (mode) mode.closest('.control-group').after(row);

    let snow = null, fog = null, snowLevel = 0, fogLevel = 0, clock = 0;
    const col = new THREE.Color();

    return {
        showFrame({ dt }) {
            const stage = CFG.stagePreset || 'openair';
            const outdoor = isOutdoorStage(stage, STAGE_PRESETS);
            const w = weatherOf(outdoor ? CFG.weather : 'klar');
            clock += dt;

            // the switch „Regen“ stays free: it is only set when weather or stage change
            const key = `${CFG.weather}|${stage}`;
            if (key !== applied) {
                const before = weatherOf(applied.split('|')[0]);
                applied = key;
                if (w.rain) host.weather.rain(true);
                else if (before.rain) host.weather.rain(false);
            }
            host.weather.haze(w.haze);

            const k = Math.min(1, dt * 0.8);
            snowLevel += ((w.snow ? 1 : 0) - snowLevel) * k;
            fogLevel += (w.fog - fogLevel) * k;
            host.lightColor(col);
            if (snowLevel > 0.01 && !snow) { snow = makeSnow(); host.scene.add(snow.obj); }
            if (fogLevel > 0.01 && !fog) { fog = makeFog(); host.scene.add(fog.obj); }
            for (const [layer, level] of [[snow, snowLevel], [fog, fogLevel]]) {
                if (!layer) continue;
                layer.obj.visible = outdoor && level > 0.01;
                layer.uniforms.uLevel.value = level;
                layer.uniforms.uTime.value = clock;
                layer.uniforms.uCol.value.copy(col);
            }
        },
    };
}
