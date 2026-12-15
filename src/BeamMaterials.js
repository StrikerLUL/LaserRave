/**
 * src/BeamMaterials.js
 *
 * Soft light-beam materials for the non-laser fixtures (uplights, LED bars,
 * pixel tubes). The old beams were flat cylinders / planes with one opacity,
 * so they looked like solid coloured slabs and the LED bar planes went 20 m
 * through the floor. These fade out along the beam and towards the edges, like
 * light in haze, and are additive so overlapping beams add up.
 */
import * as THREE from 'three';

const common = {
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
};

/**
 * Cone beam. Use with a CylinderGeometry whose narrow end is at the bottom
 * (uv.y = 0) and the wide end at the top (uv.y = 1).
 * uniforms: uColor (THREE.Color), uLevel 0..1, uGain overall brightness.
 */
export function createConeBeamMaterial(gain = 0.9) {
    return new THREE.ShaderMaterial({
        ...common,
        uniforms: {
            uColor: { value: new THREE.Color(1, 1, 1) },
            uLevel: { value: 0 },
            uGain: { value: gain },
        },
        vertexShader: /* glsl */`
            varying float vAlong;
            varying float vEdge;
            void main() {
                vAlong = uv.y;
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                vec3 n = normalize(normalMatrix * normal);
                vEdge = abs(dot(n, normalize(-mv.xyz)));
                gl_Position = projectionMatrix * mv;
            }`,
        fragmentShader: /* glsl */`
            uniform vec3 uColor;
            uniform float uLevel;
            uniform float uGain;
            varying float vAlong;
            varying float vEdge;
            void main() {
                float fade = pow(1.0 - vAlong, 1.6);           // strong at the lens, gone at the end
                float edge = pow(vEdge, 1.4);                  // soft sides instead of a hard tube
                float a = uLevel * uGain * fade * edge;
                if (a < 0.002) discard;
                gl_FragColor = vec4(uColor * a, 1.0);
            }`,
    });
}

/**
 * Flat light sheet for LED bars: a plane that hangs down from the bar.
 * uv.y = 1 at the bar, 0 at the far end; uv.x across the bar.
 */
export function createSheetBeamMaterial(gain = 0.35) {
    return new THREE.ShaderMaterial({
        ...common,
        uniforms: {
            uColor: { value: new THREE.Color(1, 1, 1) },
            uLevel: { value: 0 },
            uGain: { value: gain },
        },
        vertexShader: /* glsl */`
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: /* glsl */`
            uniform vec3 uColor;
            uniform float uLevel;
            uniform float uGain;
            varying vec2 vUv;
            void main() {
                float along = pow(vUv.y, 1.8);                 // fades towards the floor
                float side = pow(sin(3.14159 * vUv.x), 1.5);   // soft left/right edges
                float a = uLevel * uGain * along * side;
                if (a < 0.002) discard;
                gl_FragColor = vec4(uColor * a, 1.0);
            }`,
    });
}

/** Round light pool on the floor (CircleGeometry, lying flat). */
export function createFloorPoolMaterial(gain = 0.5) {
    return new THREE.ShaderMaterial({
        ...common,
        side: THREE.FrontSide,
        uniforms: {
            uColor: { value: new THREE.Color(1, 1, 1) },
            uLevel: { value: 0 },
            uGain: { value: gain },
        },
        vertexShader: /* glsl */`
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: /* glsl */`
            uniform vec3 uColor;
            uniform float uLevel;
            uniform float uGain;
            varying vec2 vUv;
            void main() {
                float d = length(vUv - 0.5) * 2.0;
                float a = uLevel * uGain * pow(max(0.0, 1.0 - d), 2.2);
                if (a < 0.002) discard;
                gl_FragColor = vec4(uColor * a, 1.0);
            }`,
    });
}

/**
 * Pixel tube: lit from the bottom up to uFill, in separate LED segments.
 * Use with a CylinderGeometry (uv.y = 0 at the bottom).
 */
export function createPixelTubeMaterial(segments = 14) {
    return new THREE.ShaderMaterial({
        transparent: false,
        toneMapped: false,
        uniforms: {
            uColor: { value: new THREE.Color(1, 1, 1) },
            uLevel: { value: 0 },
            uFill: { value: 1 },
            uSegments: { value: segments },
        },
        vertexShader: /* glsl */`
            varying float vY;
            void main() {
                vY = uv.y;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: /* glsl */`
            uniform vec3 uColor;
            uniform float uLevel;
            uniform float uFill;
            uniform float uSegments;
            varying float vY;
            void main() {
                float cell = fract(vY * uSegments);
                float pix = smoothstep(0.0, 0.12, cell) * smoothstep(1.0, 0.88, cell); // gaps between LEDs
                float lit = step(vY, uFill + 0.001);
                vec3 c = uColor * uLevel * 2.2 * lit * (0.35 + 0.65 * pix);
                gl_FragColor = vec4(c + vec3(0.025), 1.0);                     // dark tube when off
            }`,
    });
}
