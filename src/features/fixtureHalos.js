// ── Feature: Lichthöfe an den Lampen ─────────────────────────────────────────
// Every lamp that shines gets a soft halo. A moving head or laser that looks
// straight into the camera flares up with a wide streak, as on a real camera.
// One instanced sprite layer for all lamps (one draw call).
// Switch + slider next to the moving heads. Logic: src/FixtureHalos.js

import * as THREE from 'three';
import { collectHalos } from '../FixtureHalos.js';
import { extras, sliderRow, switchRow, toggleList } from '../ExtrasUi.js';

export const id = 'fixture-halos';

const MAX = 320;

export function init(host) {
    const CFG = extras(host.CFG);

    const anchor = document.getElementById('param-movingheads');
    const grid = anchor && anchor.closest('.controls-grid');
    if (grid) {
        const list = toggleList([
            switchRow(CFG, { id: 'param-halos', key: 'halos', label: 'Lichthöfe an den Lampen', title: 'Weicher Schein um jede Lampe. Leuchtet eine Lampe direkt in die Kamera, blendet sie auf.' }),
        ], { grid });
        list.classList.add('span-all');
        const size = sliderRow(CFG, { id: 'param-halo-level', key: 'haloLevel', label: 'Stärke der Lichthöfe', min: 0.2, max: 2, step: 0.05, format: v => Math.round(v * 100) + '%' });
        size.classList.add('span-all');
        list.after(size);
    }

    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    geo.index = quad.index;
    geo.setAttribute('position', quad.attributes.position);
    const aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);   // xyz + size (m)
    const aCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);   // rgb + flare 0..1
    aPos.setUsage(THREE.DynamicDrawUsage); aCol.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', aPos);
    geo.setAttribute('aCol', aCol);
    geo.instanceCount = 0;

    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
        vertexShader: `
            attribute vec4 aPos; attribute vec4 aCol;
            varying vec2 vUv2; varying vec4 vCol;
            void main(){
                vCol = aCol;
                // the streak of a flare is wider than the halo itself
                vec2 stretch = vec2(1.0 + aCol.a * 2.5, 1.0);
                vUv2 = position.xy * stretch;
                vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
                // in front of the lamp housing, otherwise half of the halo is hidden in it
                mv.xyz += normalize(-mv.xyz) * 0.8;
                mv.xy += position.xy * stretch * aPos.w;
                gl_Position = projectionMatrix * mv;
            }`,
        fragmentShader: `
            varying vec2 vUv2; varying vec4 vCol;
            void main(){
                float r = length(vUv2);
                float edge = 1.0 - smoothstep(0.7, 1.0, r);
                float halo = 0.55 * exp(-r * r * 26.0) + 0.13 * exp(-r * 5.0) * edge;
                float w = 1.0 + vCol.a * 2.5;
                float streak = vCol.a * exp(-abs(vUv2.y) * 42.0) * pow(max(0.0, 1.0 - abs(vUv2.x) / w), 2.2) * 0.4;
                vec3 c = vCol.rgb * (halo + streak) + vec3(vCol.a) * exp(-r * r * 90.0) * 0.6;
                gl_FragColor = vec4(c, 1.0);
            }`,
    }));
    mesh.name = 'fixture-halos';
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    mesh.visible = false;
    host.scene.add(mesh);

    const list = [];
    return {
        lampsReady() {
            if (!CFG.halos) { mesh.visible = false; return; }
            const n = collectHalos(host.lamps(), host.camera.position(), { level: CFG.haloLevel, max: MAX }, list);
            for (let i = 0; i < n; i++) {
                const h = list[i];
                aPos.setXYZW(i, h.x, h.y, h.z, h.size);
                aCol.setXYZW(i, h.r, h.g, h.b, h.flare);
            }
            geo.instanceCount = n;
            aPos.needsUpdate = aCol.needsUpdate = true;
            mesh.visible = n > 0;
        },
    };
}
