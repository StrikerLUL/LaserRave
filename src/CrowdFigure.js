// ── Crowd: how one person looks ──────────────────────────────────────────────
// One geometry for everybody: a card for head, body and legs plus two arms with
// two parts each. The vertex shader bends the arms (angles from
// src/CrowdGestures.js), the picture on the card is one of four people, seen
// from behind (from the audience) or from the front (cameras on the stage).
//
// Picture: red = shading, green = skin, blue = shirt, rest = hair, trousers.
// So skin and shirt colour are per person without more textures.

import * as THREE from 'three';
import { BODY } from './CrowdGestures.js';

export const FIGURES = 4;          // different people in the picture
export const FIG_W = 1.05, FIG_H = 1.84; // size of the card (m)
const CELL_W = 256, CELL_H = 448, SIZE = 1024;
const ARM_ROW = 1 - (2 * CELL_H) / SIZE; // the strip under the people: solid, for the shadows of the arms

const col = (shade, skin = 0, shirt = 0) => `rgb(${Math.round(shade * 255)},${skin * 255},${shirt * 255})`;

/** Draws one person into a cell; origin = middle of the feet, y up, in metres. */
function drawPerson(g, cx, bottom, kind, front) {
    const k = CELL_H / FIG_H;
    g.save();
    g.translate(cx, bottom);
    g.scale(k, -k);
    g.lineCap = g.lineJoin = 'round';
    const wide = [1, 0.9, 1.08, 0.94][kind];
    const round = (skin, shirt) => { // darker towards the sides, like a cylinder
        const gr = g.createLinearGradient(-0.24, 0, 0.24, 0);
        gr.addColorStop(0, col(0.45, skin, shirt)); gr.addColorStop(0.35, col(1, skin, shirt));
        gr.addColorStop(0.65, col(0.95, skin, shirt)); gr.addColorStop(1, col(0.4, skin, shirt));
        return gr;
    };
    // legs
    g.strokeStyle = round(0, 0); g.lineWidth = 0.145 * wide;
    g.beginPath();
    g.moveTo(-0.085, 0.82); g.lineTo(-0.115, 0.06);
    g.moveTo(0.085, 0.82); g.lineTo(0.115, 0.06);
    g.stroke();
    // neck
    g.fillStyle = col(0.6, 1); g.fillRect(-0.05, 1.4, 0.1, 0.14);
    // body
    g.fillStyle = round(0, 1);
    g.beginPath();
    const s = 0.23 * wide, w = 0.165 * wide;
    g.moveTo(-0.06, 1.47); g.quadraticCurveTo(-s + 0.02, 1.45, -s, 1.33);
    g.quadraticCurveTo(-w - 0.01, 1.1, -w, 0.8); g.lineTo(w, 0.8);
    g.quadraticCurveTo(w + 0.01, 1.1, s, 1.33); g.quadraticCurveTo(s - 0.02, 1.45, 0.06, 1.47);
    g.fill();
    // head
    const hx = 0.085, hy = 0.12, y = 1.62;
    g.fillStyle = front ? col(1, 1) : col(0.8, 0);
    g.beginPath(); g.ellipse(0, y, hx, hy, 0, 0, Math.PI * 2); g.fill();
    if (front) {
        g.fillStyle = col(0.42, 1);
        g.fillRect(-0.052, y + 0.012, 0.036, 0.016); g.fillRect(0.016, y + 0.012, 0.036, 0.016); // eyes
        g.fillStyle = col(0.7, 1); g.fillRect(-0.012, y - 0.03, 0.024, 0.045);
        g.fillStyle = col(0.3, 1);
        g.beginPath(); g.ellipse(0, y - 0.062, 0.028, kind % 2 ? 0.02 : 0.011, 0, 0, Math.PI * 2); g.fill(); // singing or not
        if (kind === 2) { // beard
            g.fillStyle = col(0.55, 0);
            g.beginPath(); g.ellipse(0, y - 0.075, 0.075, 0.055, 0, Math.PI, 0); g.fill();
        }
    }
    // hair
    g.fillStyle = col(0.75, 0);
    if (kind === 1) { // long
        g.beginPath(); g.ellipse(0, y + 0.03, hx + 0.02, hy, 0, 0, Math.PI, false); g.fill();
        if (front) { g.fillRect(-0.108, y - 0.2, 0.04, 0.25); g.fillRect(0.068, y - 0.2, 0.04, 0.25); }
        else { g.beginPath(); g.ellipse(0, y - 0.06, hx + 0.03, 0.2, 0, 0, Math.PI * 2); g.fill(); }
    } else if (kind === 2) { // cap
        g.beginPath(); g.ellipse(0, y + 0.035, hx + 0.012, 0.1, 0, 0, Math.PI, false); g.fill();
        if (front) g.fillRect(-0.095, y + 0.03, 0.19, 0.025);
        else { g.fillStyle = col(0.9, 1); g.fillRect(-0.055, y - 0.08, 0.11, 0.06); }
    } else if (kind === 3) { // bun
        g.beginPath(); g.ellipse(0, y + 0.03, hx + 0.008, hy - 0.02, 0, 0, Math.PI, false); g.fill();
        g.beginPath(); g.arc(0, y + 0.14, 0.042, 0, Math.PI * 2); g.fill();
    } else { // short
        g.beginPath(); g.ellipse(0, y + 0.035, hx + 0.006, hy - 0.025, 0, 0, Math.PI, false); g.fill();
        if (!front) { g.fillStyle = col(0.8, 1); g.fillRect(-0.05, y - 0.115, 0.1, 0.05); }
    }
    g.restore();
}

export function drawFigures() {
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const g = c.getContext('2d');
    for (let row = 0; row < 2; row++) {
        for (let i = 0; i < FIGURES; i++) drawPerson(g, CELL_W * (i + 0.5), CELL_H * (row + 1) - 4, i, row === 1);
    }
    g.fillStyle = col(1, 0, 1);
    g.fillRect(0, CELL_H * 2 + 24, SIZE, SIZE - CELL_H * 2 - 24);
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    return t;
}

/** Card + arms. aLimb: x side (0 body, −1 / 1 arm), y part (0 upper, 1 forearm), z along, w across (m). */
export function makeFigureGeometry() {
    const pos = [], uv = [], limb = [], index = [];
    const quad = (corners) => {
        const n = pos.length / 3;
        for (const [p, t, l] of corners) { pos.push(...p); uv.push(...t); limb.push(...l); }
        index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    };
    const x = FIG_W / 2, y = FIG_H / 2, u = 1 / FIGURES, v0 = 1 - CELL_H / SIZE;
    quad([[[-x, -y, 0], [0, v0], [0, 0, 0, 0]], [[x, -y, 0], [u, v0], [0, 0, 0, 0]], [[x, y, 0], [u, 1], [0, 0, 0, 0]], [[-x, y, 0], [0, 1], [0, 0, 0, 0]]]);
    const HALF = 0.075, CAP = 0.07;
    for (const side of [-1, 1]) for (const part of [0, 1]) {
        const len = part ? BODY.fore : BODY.upper, from = BODY.shoulderY - (part ? BODY.upper : 0);
        const corner = (across, along) => [
            [side * BODY.shoulderX + across, from - along, 0.012 + part * 0.006], // hanging down: what the shadows see
            [0.5, ARM_ROW * 0.4], [side, part, along, across]];
        quad([corner(-HALF, len + CAP), corner(HALF, len + CAP), corner(HALF, -CAP), corner(-HALF, -CAP)]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill([0, 0, 1]).flat(), 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aLimb', new THREE.Float32BufferAttribute(limb, 4));
    geo.setIndex(index);
    return geo;
}

const f = n => n.toFixed(4);

/**
 * Lambert material, so spotlights and shadows of the show fall on the people.
 * Added as glow: the colour of the beams that hit a person (instance colour)
 * and the light of the stage. Seen from the audience that light comes from
 * behind and draws a bright edge on heads, shoulders and arms; seen from the
 * stage it falls on faces and shirts.
 */
export function makeFigureMaterial(tex, uniforms) {
    const m = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
    m.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>
                attribute vec4 aLimb;
                attribute vec4 aArms;
                attribute vec4 aLook;
                uniform float uStageZ;
                varying float vNearStage;
                varying vec4 vLimb;
                varying vec4 vLook;
                varying float vCamDist;
                varying float vHigh;`)
            .replace('#include <uv_vertex>', `#include <uv_vertex>
                vLimb = aLimb; vLook = aLook;
                if (aLimb.x == 0.0) vMapUv += vec2(aLook.x * ${f(1 / FIGURES)}, -aLook.y * ${f(CELL_H / SIZE)});`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>
                if (aLimb.x != 0.0) {
                    vec2 ang = aLimb.x < 0.0 ? aArms.xy : aArms.zw;
                    vec2 up = vec2(aLimb.x * sin(ang.x), -cos(ang.x)), fo = vec2(aLimb.x * sin(ang.y), -cos(ang.y));
                    vec2 at = vec2(aLimb.x * ${f(BODY.shoulderX)}, ${f(BODY.shoulderY)});
                    vec2 dir = up;
                    if (aLimb.y > 0.5) { at += up * ${f(BODY.upper)}; dir = fo; }
                    transformed.xy = at + dir * aLimb.z + vec2(-dir.y, dir.x) * aLimb.w;
                }
                // the ones in front keep the light off legs and hips
                vHigh = smoothstep(-0.7, 0.55, transformed.y);
                vNearStage = 1.0; vCamDist = 10.0;
                #ifdef USE_INSTANCING
                    vNearStage = clamp(1.25 - length(instanceMatrix[3].xz - vec2(0.0, uStageZ)) / 70.0, 0.35, 1.0);
                    vCamDist = length(instanceMatrix[3].xz - cameraPosition.xz);
                #endif`);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
                uniform vec3 uStageLight;
                varying float vNearStage;
                varying vec4 vLimb;
                varying vec4 vLook;
                varying float vCamDist;
                varying float vHigh;
                float figEdge = 0.0;`)
            .replace('#include <map_fragment>', `
                if (vCamDist < 0.9) discard; // nobody stands inside the camera
                vec3 fig; // shading, skin, shirt
                if (vLimb.x == 0.0) {
                    vec4 t = texture2D(map, vMapUv);
                    diffuseColor.a = t.a;
                    fig = t.rgb / max(t.a, 0.01);
                    // blurred look at what is above this point: free air = lit edge, fades softly down the body
                    float above = 0.5 * (texture2D(map, vMapUv + vec2(0.0, 0.014), 1.5).a + texture2D(map, vMapUv + vec2(0.0, 0.036), 3.0).a);
                    figEdge = 0.8 * (1.0 - above) * (1.0 - above);
                } else {
                    // sleeve, arm and hand as round shapes
                    float len = vLimb.y > 0.5 ? ${f(BODY.fore)} : ${f(BODY.upper)};
                    float l = clamp(vLimb.z, 0.0, len), k = l / len;
                    float r = vLimb.y > 0.5 ? mix(0.044, 0.03, k) : mix(0.062, 0.05, k);
                    float d = length(vec2(vLimb.w, vLimb.z - l)) - r;
                    float hand = vLimb.y > 0.5 ? length(vec2(vLimb.w, vLimb.z - len + 0.01)) - 0.046 : 1.0;
                    d = min(d, hand);
                    if (d > 0.0) discard;
                    float c = clamp(-d / r, 0.0, 1.0);
                    bool sleeve = vLimb.y < 0.5 && k < 0.75;
                    fig = vec3(0.45 + 0.55 * c, sleeve ? 0.0 : 1.0, sleeve ? 1.0 : 0.0);
                    figEdge = 0.48 * (1.0 - c) * (1.0 - c) + 0.06;
                }
                float h = vLook.w;
                vec3 shirt = h < 0.55 ? vec3(0.05 + h * 0.12) : h < 0.72 ? vec3(0.5, 0.49, 0.47)
                    : 0.2 * (0.72 + 0.28 * cos(6.2832 * (h * 9.0 + vec3(0.0, 0.33, 0.67))));
                vec3 skin = mix(vec3(0.72, 0.5, 0.38), vec3(0.22, 0.12, 0.08), vLook.z);
                vec3 cloth = mix(vec3(0.07, 0.065, 0.08), shirt, step(0.5, fig.z));
                diffuseColor.rgb = mix(cloth, skin, step(0.5, fig.y)) * (0.3 + 0.7 * fig.x);`)
            .replace('#include <color_fragment>', '')
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                #ifdef USE_INSTANCING_COLOR
                    totalEmissiveRadiance += vColor * (0.15 + 0.9 * diffuseColor.rgb);
                #endif
                float back = (figEdge * 0.8 + 0.02) * vHigh * vHigh;                 // light from behind
                vec3 face = (diffuseColor.rgb * 2.1 + 0.02) * (0.15 + 0.85 * vHigh);  // light from the front
                totalEmissiveRadiance += uStageLight * vNearStage * mix(vec3(back), face, vLook.y);
                totalEmissiveRadiance = min(totalEmissiveRadiance, vec3(0.75)); // small rooms: no white ghosts`);
    };
    m.customProgramCacheKey = () => 'laserrave-crowd-3';
    return m;
}
