// GLSL for the laser beams. The vertex shader computes each beam's aim from
// the pattern uniforms (same formulas as src/LaserPatterns.js); per-laser
// overrides come in through instance attributes:
//   aManual  – Studio inspector (pan/tilt/intensity)
//   aMapped  – x = 1: SVG/PNG projection aim; x = 2 + gate: custom/theme pattern
// Moved out of main.js unchanged.

export const laserVertexShader = `
  attribute float aBaseYaw;
  attribute float aSectionLaserHue;
  attribute vec3 aStaticColor;
  attribute float aInstanceID;
  attribute vec4 aManual;       // Studio override: x = enabled, y = pan (rad), z = tilt (rad), w = intensity
  attribute vec4 aManualColor;  // rgb = override colour, a = strobe flag
  attribute vec3 aMapped;       // SVG/PNG projection: x = enabled, y = pan (rad), z = tilt (rad)
  attribute vec4 aCueColor;     // "laser" cue colour per laser: rgb, a = on (src/LaserLayers.js)
  uniform float uKfPan;         // Studio timeline pan offset (rad)
  uniform float uKfTilt;        // Studio timeline tilt offset (rad)

  uniform float uTime;
  uniform float uBass;
  uniform float uMid;
  uniform float uHigh;
  uniform float uKick;
  uniform float uEnergy;
  uniform float uBuildUp;
  uniform float uSpread;
  uniform float uTilt;
  uniform float uIsPeakDrop;
  uniform float uIsSilent;
  uniform int uPattern;
  uniform float uSalvoX;
  uniform float uSalvoZ;
  uniform float uTunnelOmega;
  uniform float uMelody;
  uniform float uTransient;
  uniform float uPlaying;
  uniform float uEnergyChaosBase;
  uniform float uActivity;
  uniform float uVariationPhase;
  uniform float uIntensity;
  uniform float uOpLevel;   // brightness level (part + drum punch), computed in JS
  uniform float uBlackout;
  uniform float uFlashDecay;
  uniform float uStrobeOn;
  uniform float uIsStudioMode;
  uniform float uIsDynamicTheme;
  uniform float uLaserCount;

  uniform float uLissXf;
  uniform float uLissYf;
  uniform float uLissZf;
  uniform float uLissXp;
  uniform float uLissYp;
  uniform float uLissZp;

  // Beam occlusion (src/BeamOcclusion.js): stage boxes, floor at y = 0
  uniform vec3 uOccMin[24];
  uniform vec3 uOccMax[24];
  uniform int uOccCount;
  uniform float uOccEnabled;

  // Haze (src/BeamHaze.js): thicker fog = wider, softer beams
  uniform float uThickness;     // slider "Strahldicke"
  uniform float uFan;           // slider "Strahl-Fächer" (rad)
  uniform float uHaze;          // slider "Nebel", 0..1
  uniform float uHalo;          // 0 = bright core, 1 = the glow around it

  varying vec4 vColor;
  varying float vAlong;   // metres from the laser
  varying float vEnd;     // where this beam ends (metres)
  varying float vFacing;  // < 1 when the beam points at the camera
  varying vec3 vWorld;    // for the fog clouds the beam runs through
  varying vec3 vNormalW;
  varying vec3 vAxis;

  float occBox(vec3 o, vec3 d, vec3 bmin, vec3 bmax) {
      vec3 inv = 1.0 / (d + vec3(equal(d, vec3(0.0))) * 1e-6);
      vec3 ta = (bmin - o) * inv;
      vec3 tb = (bmax - o) * inv;
      vec3 tlo = min(ta, tb);
      vec3 thi = max(ta, tb);
      float t0 = max(max(tlo.x, tlo.y), tlo.z);
      float t1 = min(min(thi.x, thi.y), thi.z);
      if (t1 < t0 || t0 <= 0.05) return 1e6; // miss, or the laser sits inside the box
      return t0;
  }

  float beamEnd(vec3 o, vec3 d, float maxLen) {
      float len = maxLen;
      if (uOccEnabled < 0.5) return len;
      if (d.y < -1e-4) len = min(len, o.y / -d.y);
      for (int i = 0; i < 24; i++) {
          if (i >= uOccCount) break;
          len = min(len, occBox(o, d, uOccMin[i], uOccMax[i]));
      }
      return max(len, 0.0);
  }

  vec3 rotateYXZ(vec3 v, float pitchX, float yawY) {
      float cp = cos(pitchX);
      float sp = sin(pitchX);
      vec3 v1 = vec3(
          v.x,
          v.y * cp - v.z * sp,
          v.y * sp + v.z * cp
      );
      float cy = cos(yawY);
      float sy = sin(yawY);
      vec3 v2 = vec3(
          v1.x * cy + v1.z * sy,
          v1.y,
          -v1.x * sy + v1.z * cy
      );
      return v2;
  }

  vec3 hsl2rgb(vec3 c) {
      vec3 rgb = clamp(abs(mod(c.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      return c.z + c.y * (rgb - 0.5) * (1.0 - abs(2.0 * c.z - 1.0));
  }

  void main() {
      float wn = aInstanceID / max(uLaserCount - 1.0, 1.0);
      float iPhase = (mod(aInstanceID, 2.0) == 0.0) ? 1.0 : -1.0;
      
      float norm2 = wn * 2.0 - 1.0;
      float freqBias = (uPlaying > 0.5) ? uMelody : 0.0;
      
      float buConverge = (uBuildUp > 0.45) ? (uBuildUp - 0.45) * 1.8 : 0.0;
      float sp = uSpread;
      
      float localTilt = 0.0;
      float localPan = 0.0;

      float phaseOff = wn * 3.14159265 * 2.0;
      float vOff = uVariationPhase * 0.6283;
      float lSeed = uLissXp + aInstanceID * 0.7391 + vOff;
      float vMod  = 1.0 + uVariationPhase * 0.09;
      
      float lxf = (uLissXf + mod(lSeed, 0.12))          * vMod;
      float lyf = (uLissYf + mod(lSeed * 1.618, 0.10)) * (2.0 - vMod);
      float lzf = (uLissZf + mod(lSeed * 2.718, 0.14)) * vMod;
      float lxp = uLissXp + phaseOff + vOff;
      float lyp = uLissYp + phaseOff * 0.7;
      float lzp = uLissZp + phaseOff * 1.3 + vOff * 0.5;
      
      if (uPattern == 0) { // fan
          float fanSpeed = uTime * lxf * 0.55;
          localPan  = norm2 * 0.7 * sp * (1.0 - buConverge * 0.6)
                     + sin(fanSpeed + lxp) * 0.18 * sp * (1.0 - buConverge)
                     + uMid * 0.25 * iPhase;
          localTilt = uTilt + 0.12 * sp
                     + sin(uTime * lyf * 0.4 + lyp) * 0.15 * sp
                     + uBass * 0.22 * (1.0 + uBuildUp);
      }
      else if (uPattern == 1) { // wave
          float travelPhase = uTime * lxf * 0.9 - wn * 3.14159265 * 3.5;
          localPan  = sin(travelPhase) * 0.75 * sp
                     + uMid * 0.2 * norm2;
          localTilt = uTilt
                     + cos(uTime * lyf * 0.5 + lyp) * 0.22 * sp
                     + uHigh * 0.18;
      }
      else if (uPattern == 2) { // xcross
          float xSpeed = uTime * lxf * 0.65;
          localPan  = iPhase * abs(sin(xSpeed + lxp)) * 0.9 * sp * (1.0 - buConverge * 0.7)
                     + uKick * norm2 * 0.6;
          localTilt = uTilt + 0.1
                     + cos(uTime * lyf * 0.3 + lyp) * 0.12 * sp;
      }
      else if (uPattern == 3) { // salvo
          float converge = max(buConverge, 0.35 + uEnergy * 0.4);
          localTilt = mix(
              uTilt + norm2 * 0.4 * sp,
              uTilt + uSalvoX,
              converge
          );
          localPan  = mix(
              norm2 * 0.8 * sp,
              uSalvoZ,
              converge
          );
      }
      else if (uPattern == 4) { // tunnel
          float angle = uTunnelOmega + wn * 3.14159265 * 2.0;
          float radius = 0.4 * sp * (1.0 - buConverge * 0.5);
          localPan  = sin(angle) * radius;
          localTilt = uTilt + (1.0 - cos(angle)) * radius * 0.5 + 0.1;
      }
      else if (uPattern == 5) { // sidesweep
          float sweep = sin(uTime * lzf * 0.5 + lzp + wn * 0.8) * 0.85 * sp;
          localPan  = sweep + uBass * iPhase * 0.35;
          localTilt = uTilt + sin(uTime * lyf * 0.25 + lyp) * 0.15 * sp;
      }
      else if (uPattern == 6) { // vortex
          float radius = 0.5 + sin(uTime * 0.5) * 0.5;
          float angle = uTime * 2.0 + wn * 3.14159265 * 4.0;
          localPan = cos(angle) * radius * sp;
          localTilt = uTilt + sin(angle) * radius * 0.5 * sp;
          if (uEnergy > 0.6) {
              float shake = sin(uTime * 123.45 + wn * 543.21) * uEnergy * 0.05;
              localPan += shake;
              localTilt += shake;
          }
      }
      else if (uPattern == 7) { // strobe
          float strobeVar = (uIsPeakDrop > 0.5) ? floor(uTime * 8.0) : 0.0;
          localPan  = sin(lxp + uVariationPhase * 0.6283 + strobeVar * 2.1) * norm2 * ((uIsPeakDrop > 0.5) ? 1.3 : 0.6) * sp;
          localTilt = uTilt + cos(lzp + wn * 3.14159265 + uVariationPhase * 0.6283 + strobeVar * 1.7) * ((uIsPeakDrop > 0.5) ? 0.7 : 0.35) * sp;
      }
      else if (uPattern == 8) { // scatter
          float scatterSpeed = (uIsPeakDrop > 0.5) ? 4.5 : 1.4;
          float scatterWarp = (uIsPeakDrop > 0.5) ? 2.5 : 1.0;
          localPan  = sin(uTime * lxf * scatterSpeed + lxp) * 1.2 * sp * scatterWarp
                     + cos(uTime * lyf * scatterSpeed * 0.8 + lyp) * 0.6 * sp * scatterWarp
                     + uMelody * 0.6 * iPhase;
          localTilt = uTilt
                     + sin(uTime * lzf * scatterSpeed * 0.9 + lzp) * 0.9 * sp * scatterWarp;
      }
      else if (uPattern == 9) { // sine
          float waveT = uTime * lxf * 1.2 + wn * 3.14159265 * 4.0;
          localPan = sin(waveT) * 0.6 * sp;
          localTilt = uTilt + cos(waveT * 0.8) * 0.2 * sp;
      }
      else if (uPattern == 10 || uPattern == 11) { // chase, chase-fast
          localPan = norm2 * 0.6 * sp;
          localTilt = uTilt + sin(uTime * lyf * 0.5 + wn * 3.14159265 * 2.0) * 0.15 * sp;
      }
      else if (uPattern == 12) { // zigzag
          localPan = norm2 * 0.8 * sp + iPhase * sin(uTime * 2.5) * 0.2 * sp;
          localTilt = uTilt + iPhase * 0.25 * sp;
      }
      else if (uPattern == 13 || uPattern == 14) { // sparkle, pulse
          localPan = sin(lxp + uVariationPhase * 0.6283 + uTime * 0.1) * norm2 * 0.7 * sp;
          localTilt = uTilt + cos(lzp + wn * 3.14159265) * 0.3 * sp;
      }
      else if (uPattern == 15) { // starburst
          localPan = sin(uTime * lxf * 3.0 + lxp) * 1.5 * sp * ((uIsPeakDrop > 0.5) ? 2.0 : 1.0);
          localTilt = uTilt + cos(uTime * lyf * 3.0 + lyp) * 0.8 * sp;
      }
      else if (uPattern == 16) { // flame
          localPan = norm2 * 0.5 * sp + sin(uTime * 2.0 + wn * 10.0) * 0.1 * sp;
          localTilt = uTilt + (sin(uTime * 5.0 + wn * 5.0) * 0.5 + 0.5) * 0.3 * sp;
      }
      else if (uPattern == 17) { // supernova
          float novaSpeed = uTime * 2.5;
          float expandRadius = 0.3 + sin(novaSpeed * 0.5) * 0.7;
          float angle = novaSpeed + wn * 3.14159265 * 8.0;
          localPan = cos(angle) * expandRadius * sp * (1.0 + buConverge * 0.5);
          localTilt = uTilt + sin(angle) * expandRadius * sp * (1.0 + buConverge * 0.5);
      }
      else if (uPattern == 18) { // phantom
          float phantomSpeed = uTime * 0.8;
          localPan  = sin(phantomSpeed + phaseOff * 3.0) * 0.8 * sp
                     + cos(uTime * 0.5 + aInstanceID) * 0.2 * sp * norm2;
          localTilt = uTilt + 0.1 * sp
                     + sin(uTime * 1.2 + aInstanceID * 2.0) * 0.15 * sp * iPhase
                     + uBass * 0.3;
      }
      else if (uPattern == 19) { // eclipse
          float eclipseSpeed = uTime * 1.5;
          float eclipseRadius = 0.4 * sp;
          localPan = sin(eclipseSpeed + aInstanceID * 0.5) * eclipseRadius + norm2 * 0.5 * sp;
          localTilt = uTilt + cos(eclipseSpeed + aInstanceID * 0.5) * eclipseRadius;
      }
      else if (uPattern == 20) { // glacier
          float iceSpeed = uTime * 0.4;
          float freezeRadius = 0.5 * sp;
          localPan = sin(iceSpeed + aInstanceID * 0.2) * freezeRadius + norm2 * 0.3 * sp;
          localTilt = uTilt + cos(iceSpeed * 0.8 + lyp) * freezeRadius * 0.5 + 0.1 * sp;
      }
      else if (uPattern == 21) { // hexagon
          float hexSpeed = uTime * 1.5;
          float radius = 0.4 * sp * (1.0 + uKick * 0.5);
          float angle = hexSpeed + floor(wn * 6.0) * (3.14159265 / 3.0);
          localPan = cos(angle) * radius + norm2 * 0.2 * sp;
          localTilt = uTilt + sin(angle) * radius;
      }
      else if (uPattern == 22) { // blood-sweep
          float sweep = sin(uTime * 2.0 + norm2 * 3.1415);
          localPan = sweep * sp * 1.5;
          localTilt = uTilt + cos(uTime * 4.0) * 0.2 + uBass * 0.3;
      }
      else if (uPattern == 23) { // starlight
          float driftX = uTime * lxf * 0.1;
          float driftY = uTime * lyf * 0.15;
          localPan = norm2 * 0.9 * sp + sin(driftX + lxp) * 0.2 * sp;
          localTilt = uTilt + cos(driftY + lyp) * 0.15 * sp - 0.1;
      }
      else {
          localTilt = uTilt;
          localPan = norm2 * 0.5;
      }
      
      if (uEnergyChaosBase > 0.0) {
          localPan  += sin(uTime * 45.0 + aInstanceID * 2.1) * 0.8 * uEnergyChaosBase * uActivity;
          localTilt += cos(uTime * 53.0 + aInstanceID * 2.7) * 0.5 * uEnergyChaosBase * uActivity;
      }
      
      if (aMapped.x > 0.5) {
          localPan = aMapped.y;
          localTilt = aMapped.z;
      }
      if (aManual.x > 0.5) {
          localPan = aManual.y;
          localTilt = aManual.z;
      }
      localPan += uKfPan;
      localTilt += uKfTilt;

      float yaw = aBaseYaw + localPan;
      float pitchX = localTilt;
      
      // Several beams per laser: fanned out in the laser's own plane. normal.z is
      // the place in the fan (-0.5 .. 0.5), all 16 attribute slots are taken.
      float fan = normal.z * uFan, fanC = cos(fan), fanS = sin(fan);

      // Shorten the beam to where it first hits the stage or the floor.
      vec3 worldOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 worldDir = normalize((modelMatrix * instanceMatrix * vec4(rotateYXZ(vec3(fanS, 0.0, fanC), pitchX, yaw), 0.0)).xyz);
      float endLen = beamEnd(worldOrigin, worldDir, 65.0);
      vec3 beamPos = position;
      beamPos.z = min(beamPos.z, endLen);
      beamPos.xy *= uThickness * mix(1.0, 0.7 + 2.6 * uHaze, uHalo);
      vAlong = beamPos.z;
      vEnd = endLen;
      beamPos = vec3(beamPos.x * fanC + beamPos.z * fanS, beamPos.y, beamPos.z * fanC - beamPos.x * fanS);
      vec3 localPos = rotateYXZ(beamPos, pitchX, yaw);
      
      float patternOpMod = 1.0;
      if (uIsSilent < 0.5) {
          if (uPattern == 10) {
              float chasePos = mod(uTime * 0.45, 1.0);
              patternOpMod = (abs(wn - chasePos) < 0.15) ? 1.0 : 0.0;
          } else if (uPattern == 11) {
              float chasePos = mod(uTime * 1.8, 1.0);
              patternOpMod = (abs(wn - chasePos) < 0.25) ? 1.0 : 0.0;
          } else if (uPattern == 13) {
              patternOpMod = (sin(uTime * 17.3 + aInstanceID * 21.1) > 0.85) ? 1.0 : 0.0;
          } else if (uPattern == 14) {
              patternOpMod = 0.5 + sin(uTime * 2.0 + iPhase * 3.14159265) * 0.5;
          } else if (uPattern == 15) {
              patternOpMod = (sin(uTime * 12.0 + aInstanceID * 5.0) > 0.5) ? 1.0 : 0.2;
          } else if (uPattern == 23) {
              patternOpMod = 0.4 + (sin(uTime * 3.0 + aInstanceID * 11.0) * sin(uTime * 1.5 + aInstanceID * 3.7)) * 0.6;
          } else if (uPattern == 7) {
              if (uStrobeOn < 0.5 && uPlaying > 0.5) {
                  patternOpMod = 0.0;
              }
          }
      }
      
      // Custom pattern from the pattern editor: aMapped.x = 2 + gate (0..1)
      if (aMapped.x > 1.5) patternOpMod = clamp(aMapped.x - 2.0, 0.0, 1.0);
      float freqBiasOp = (uPlaying > 0.5) ? uMelody : 0.0;
      float op = (uPlaying < 0.5)
          ? (0.85 * uIntensity)
          : (uIsSilent > 0.5
              ? 0.20
              : patternOpMod * uOpLevel);
          
      if (uIsStudioMode > 0.5) {
          op = max(op, 0.70);
      }
      if (aMapped.x > 0.5 && aMapped.x < 1.5) {
          op = max(op, 0.8);
      }
      op *= 1.0 - uBlackout; // pre-drop blackout
      if (aManual.x > 0.5) {
          op = 0.85 * aManual.w;
          if (aManualColor.a > 0.5 && fract(uTime * 8.0) > 0.5) op = 0.0;
      }
      
      vec3 baseColor;
      if (aManual.x > 0.5) {
          baseColor = aManualColor.rgb * (op * 1.2 + 0.2);
      } else if (aCueColor.a > 0.5) {
          baseColor = aCueColor.rgb * (op * 1.2 + 0.2);
      } else if (uIsDynamicTheme > 0.5) {
          float h = mod(aSectionLaserHue + (uPlaying < 0.5 ? (uTime * 15.0 + aInstanceID * 4.0) : 0.0), 360.0);
          baseColor = hsl2rgb(vec3(h / 360.0, 0.95, 0.55 * op + 0.15));
      } else {
          baseColor = aStaticColor * (op * 1.2 + 0.2);
      }
      
      vColor = vec4(baseColor, op);

      // A beam that points (almost) straight at the camera covers a big part of
      // the screen and, drawn additively, turned the whole stage white. Fade
      // those beams the closer they get to the view axis.
      vec3 worldPos = (modelMatrix * instanceMatrix * vec4(localPos, 1.0)).xyz;
      vWorld = worldPos;
      vAxis = worldDir;
      vNormalW = normalize((modelMatrix * instanceMatrix * vec4(rotateYXZ(vec3(normal.x * fanC, normal.y, -normal.x * fanS), pitchX, yaw), 0.0)).xyz);
      float facing = abs(dot(worldDir, normalize(cameraPosition - worldPos)));
      vFacing = 1.0 - smoothstep(0.80, 0.985, facing) * 0.85;

      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(localPos, 1.0);
  }
`;

export const laserFragmentShader = `
  varying vec4 vColor;
  varying float vAlong;
  varying float vEnd;
  varying float vFacing;
  uniform float opacity;
  uniform float uOpacityMultiplier;
  uniform float uBrightness; // master laser brightness (slider "Laser-Helligkeit")
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vAxis;
  uniform float uTime;
  uniform float uHaze;
  uniform float uHalo;
  uniform float uFogClouds; // 0 = even haze (weak machines), 1 = drifting clouds

  // Slow drifting clouds, 0..1. Bent sine waves instead of real noise: a few
  // hundred beams overlap, so this has to stay cheap.
  float fogClouds(vec3 p) {
      p += vec3(uTime * 0.55, uTime * -0.12, uTime * 0.3);
      vec3 q = p + 2.1 * sin(p.yzx * 0.23 + vec3(0.0, 1.7, 3.1));
      float big = sin(q.x * 0.31) * sin(q.y * 0.43 + 1.3) * sin(q.z * 0.27 + 0.6);
      float small = sin(q.x * 0.97 + 2.0) * sin(q.y * 1.21) * sin(q.z * 0.83 + 4.0);
      return clamp(0.5 + 0.62 * big + 0.3 * small, 0.0, 1.0);
  }

  void main() {
      // Soft ends: a free beam fades out into the haze over its last third,
      // a blocked one over its last half metre (no hard cut at the truss).
      float k = vAlong / max(vEnd, 0.001);
      float soft = vEnd >= 64.0 ? (1.0 - smoothstep(0.6, 1.0, k)) : (1.0 - smoothstep(max(0.0, 1.0 - 0.5 / max(vEnd, 0.5)), 1.0, k));
      // Round beam: full in the middle, soft towards the sides
      vec3 view = normalize(cameraPosition - vWorld);
      vec3 across = view - vAxis * dot(view, vAxis);
      float edge = abs(dot(normalize(vNormalW), across)) / max(length(across), 0.05);
      soft *= mix(0.45 + 0.75 * edge, 1.9 * edge * edge * edge, uHalo);
      // Dense and thin patches of haze light up differently
      soft *= mix(1.0, 0.35 + 1.3 * fogClouds(vWorld), uFogClouds * smoothstep(0.05, 0.6, uHaze) * mix(0.55, 0.9, uHalo));
      gl_FragColor = vec4(vColor.rgb, vColor.a * opacity * uOpacityMultiplier * uBrightness * vFacing * soft);
  }
`;

export const laserSpotsVertexShader = `
  attribute float aBaseYaw;
  attribute float aSectionLaserHue;
  attribute vec3 aStaticColor;
  attribute float aInstanceID;
  attribute vec4 aManual;       // Studio override: x = enabled, y = pan (rad), z = tilt (rad), w = intensity
  attribute vec4 aManualColor;  // rgb = override colour, a = strobe flag
  attribute vec3 aMapped;       // SVG/PNG projection: x = enabled, y = pan (rad), z = tilt (rad)
  attribute vec4 aCueColor;     // "laser" cue colour per laser: rgb, a = on (src/LaserLayers.js)
  uniform float uKfPan;         // Studio timeline pan offset (rad)
  uniform float uKfTilt;        // Studio timeline tilt offset (rad)

  uniform float uTime;
  uniform float uBass;
  uniform float uMid;
  uniform float uHigh;
  uniform float uKick;
  uniform float uEnergy;
  uniform float uBuildUp;
  uniform float uSpread;
  uniform float uTilt;
  uniform float uIsPeakDrop;
  uniform float uIsSilent;
  uniform int uPattern;
  uniform float uSalvoX;
  uniform float uSalvoZ;
  uniform float uTunnelOmega;
  uniform float uMelody;
  uniform float uTransient;
  uniform float uPlaying;
  uniform float uEnergyChaosBase;
  uniform float uActivity;
  uniform float uVariationPhase;
  uniform float uIntensity;
  uniform float uOpLevel;   // brightness level (part + drum punch), computed in JS
  uniform float uBlackout;
  uniform float uFlashDecay;
  uniform float uStrobeOn;
  uniform float uIsStudioMode;
  uniform float uIsDynamicTheme;
  uniform float uLaserCount;

  uniform float uLissXf;
  uniform float uLissYf;
  uniform float uLissZf;
  uniform float uLissXp;
  uniform float uLissYp;
  uniform float uLissZp;

  varying vec2 vUv;
  varying vec4 vColor;

  vec3 rotateYXZ(vec3 v, float pitchX, float yawY) {
      float cp = cos(pitchX);
      float sp = sin(pitchX);
      vec3 v1 = vec3(
          v.x,
          v.y * cp - v.z * sp,
          v.y * sp + v.z * cp
      );
      float cy = cos(yawY);
      float sy = sin(yawY);
      vec3 v2 = vec3(
          v1.x * cy + v1.z * sy,
          v1.y,
          -v1.x * sy + v1.z * cy
      );
      return v2;
  }

  vec3 hsl2rgb(vec3 c) {
      vec3 rgb = clamp(abs(mod(c.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      return c.z + c.y * (rgb - 0.5) * (1.0 - abs(2.0 * c.z - 1.0));
  }

  void main() {
      vUv = uv;
      float wn = aInstanceID / max(uLaserCount - 1.0, 1.0);
      float iPhase = (mod(aInstanceID, 2.0) == 0.0) ? 1.0 : -1.0;
      
      float norm2 = wn * 2.0 - 1.0;
      float freqBias = (uPlaying > 0.5) ? uMelody : 0.0;
      
      float buConverge = (uBuildUp > 0.45) ? (uBuildUp - 0.45) * 1.8 : 0.0;
      float sp = uSpread;
      
      float localTilt = 0.0;
      float localPan = 0.0;

      float phaseOff = wn * 3.14159265 * 2.0;
      float vOff = uVariationPhase * 0.6283;
      float lSeed = uLissXp + aInstanceID * 0.7391 + vOff;
      float vMod  = 1.0 + uVariationPhase * 0.09;
      
      float lxf = (uLissXf + mod(lSeed, 0.12))          * vMod;
      float lyf = (uLissYf + mod(lSeed * 1.618, 0.10)) * (2.0 - vMod);
      float lzf = (uLissZf + mod(lSeed * 2.718, 0.14)) * vMod;
      float lxp = uLissXp + phaseOff + vOff;
      float lyp = uLissYp + phaseOff * 0.7;
      float lzp = uLissZp + phaseOff * 1.3 + vOff * 0.5;
      
      if (uPattern == 0) {
          float fanSpeed = uTime * lxf * 0.55;
          localPan  = norm2 * 0.7 * sp * (1.0 - buConverge * 0.6)
                     + sin(fanSpeed + lxp) * 0.18 * sp * (1.0 - buConverge)
                     + uMid * 0.25 * iPhase;
          localTilt = uTilt + 0.12 * sp
                     + sin(uTime * lyf * 0.4 + lyp) * 0.15 * sp
                     + uBass * 0.22 * (1.0 + uBuildUp);
      }
      else if (uPattern == 1) {
          float travelPhase = uTime * lxf * 0.9 - wn * 3.14159265 * 3.5;
          localPan  = sin(travelPhase) * 0.75 * sp
                     + uMid * 0.2 * norm2;
          localTilt = uTilt
                     + cos(uTime * lyf * 0.5 + lyp) * 0.22 * sp
                     + uHigh * 0.18;
      }
      else if (uPattern == 2) {
          float xSpeed = uTime * lxf * 0.65;
          localPan  = iPhase * abs(sin(xSpeed + lxp)) * 0.9 * sp * (1.0 - buConverge * 0.7)
                     + uKick * norm2 * 0.6;
          localTilt = uTilt + 0.1
                     + cos(uTime * lyf * 0.3 + lyp) * 0.12 * sp;
      }
      else if (uPattern == 3) {
          float converge = max(buConverge, 0.35 + uEnergy * 0.4);
          localTilt = mix(
              uTilt + norm2 * 0.4 * sp,
              uTilt + uSalvoX,
              converge
          );
          localPan  = mix(
              norm2 * 0.8 * sp,
              uSalvoZ,
              converge
          );
      }
      else if (uPattern == 4) {
          float angle = uTunnelOmega + wn * 3.14159265 * 2.0;
          float radius = 0.4 * sp * (1.0 - buConverge * 0.5);
          localPan  = sin(angle) * radius;
          localTilt = uTilt + (1.0 - cos(angle)) * radius * 0.5 + 0.1;
      }
      else if (uPattern == 5) {
          float sweep = sin(uTime * lzf * 0.5 + lzp + wn * 0.8) * 0.85 * sp;
          localPan  = sweep + uBass * iPhase * 0.35;
          localTilt = uTilt + sin(uTime * lyf * 0.25 + lyp) * 0.15 * sp;
      }
      else if (uPattern == 6) {
          float radius = 0.5 + sin(uTime * 0.5) * 0.5;
          float angle = uTime * 2.0 + wn * 3.14159265 * 4.0;
          localPan = cos(angle) * radius * sp;
          localTilt = uTilt + sin(angle) * radius * 0.5 * sp;
          if (uEnergy > 0.6) {
              float shake = sin(uTime * 123.45 + wn * 543.21) * uEnergy * 0.05;
              localPan += shake;
              localTilt += shake;
          }
      }
      else if (uPattern == 7) {
          float strobeVar = (uIsPeakDrop > 0.5) ? floor(uTime * 8.0) : 0.0;
          localPan  = sin(lxp + uVariationPhase * 0.6283 + strobeVar * 2.1) * norm2 * ((uIsPeakDrop > 0.5) ? 1.3 : 0.6) * sp;
          localTilt = uTilt + cos(lzp + wn * 3.14159265 + uVariationPhase * 0.6283 + strobeVar * 1.7) * ((uIsPeakDrop > 0.5) ? 0.7 : 0.35) * sp;
      }
      else if (uPattern == 8) {
          float scatterSpeed = (uIsPeakDrop > 0.5) ? 4.5 : 1.4;
          float scatterWarp = (uIsPeakDrop > 0.5) ? 2.5 : 1.0;
          localPan  = sin(uTime * lxf * scatterSpeed + lxp) * 1.2 * sp * scatterWarp
                     + cos(uTime * lyf * scatterSpeed * 0.8 + lyp) * 0.6 * sp * scatterWarp
                     + uMelody * 0.6 * iPhase;
          localTilt = uTilt
                     + sin(uTime * lzf * scatterSpeed * 0.9 + lzp) * 0.9 * sp * scatterWarp;
      }
      else if (uPattern == 9) {
          float waveT = uTime * lxf * 1.2 + wn * 3.14159265 * 4.0;
          localPan = sin(waveT) * 0.6 * sp;
          localTilt = uTilt + cos(waveT * 0.8) * 0.2 * sp;
      }
      else if (uPattern == 10 || uPattern == 11) {
          localPan = norm2 * 0.6 * sp;
          localTilt = uTilt + sin(uTime * lyf * 0.5 + wn * 3.14159265 * 2.0) * 0.15 * sp;
      }
      else if (uPattern == 12) {
          localPan = norm2 * 0.8 * sp + iPhase * sin(uTime * 2.5) * 0.2 * sp;
          localTilt = uTilt + iPhase * 0.25 * sp;
      }
      else if (uPattern == 13 || uPattern == 14) {
          localPan = sin(lxp + uVariationPhase * 0.6283 + uTime * 0.1) * norm2 * 0.7 * sp;
          localTilt = uTilt + cos(lzp + wn * 3.14159265) * 0.3 * sp;
      }
      else if (uPattern == 15) {
          localPan = sin(uTime * lxf * 3.0 + lxp) * 1.5 * sp * ((uIsPeakDrop > 0.5) ? 2.0 : 1.0);
          localTilt = uTilt + cos(uTime * lyf * 3.0 + lyp) * 0.8 * sp;
      }
      else if (uPattern == 16) {
          localPan = norm2 * 0.5 * sp + sin(uTime * 2.0 + wn * 10.0) * 0.1 * sp;
          localTilt = uTilt + (sin(uTime * 5.0 + wn * 5.0) * 0.5 + 0.5) * 0.3 * sp;
      }
      else if (uPattern == 17) {
          float novaSpeed = uTime * 2.5;
          float expandRadius = 0.3 + sin(novaSpeed * 0.5) * 0.7;
          float angle = novaSpeed + wn * 3.14159265 * 8.0;
          localPan = cos(angle) * expandRadius * sp * (1.0 + buConverge * 0.5);
          localTilt = uTilt + sin(angle) * expandRadius * sp * (1.0 + buConverge * 0.5);
      }
      else if (uPattern == 18) { // phantom
          float phantomSpeed = uTime * 0.8;
          localPan  = sin(phantomSpeed + phaseOff * 3.0) * 0.8 * sp
                     + cos(uTime * 0.5 + aInstanceID) * 0.2 * sp * norm2;
          localTilt = uTilt + 0.1 * sp
                     + sin(uTime * 1.2 + aInstanceID * 2.0) * 0.15 * sp * iPhase
                     + uBass * 0.3;
      }
      else if (uPattern == 19) { // eclipse
          float eclipseSpeed = uTime * 1.5;
          float eclipseRadius = 0.4 * sp;
          localPan = sin(eclipseSpeed + aInstanceID * 0.5) * eclipseRadius + norm2 * 0.5 * sp;
          localTilt = uTilt + cos(eclipseSpeed + aInstanceID * 0.5) * eclipseRadius;
      }
      else if (uPattern == 20) { // glacier
          float iceSpeed = uTime * 0.4;
          float freezeRadius = 0.5 * sp;
          localPan = sin(iceSpeed + aInstanceID * 0.2) * freezeRadius + norm2 * 0.3 * sp;
          localTilt = uTilt + cos(iceSpeed * 0.8 + lyp) * freezeRadius * 0.5 + 0.1 * sp;
      }
      else if (uPattern == 21) { // hexagon
          float hexSpeed = uTime * 1.5;
          float radius = 0.4 * sp * (1.0 + uKick * 0.5);
          float angle = hexSpeed + floor(wn * 6.0) * (3.14159265 / 3.0);
          localPan = cos(angle) * radius + norm2 * 0.2 * sp;
          localTilt = uTilt + sin(angle) * radius;
      }
      else if (uPattern == 22) { // blood-sweep
          float sweep = sin(uTime * 2.0 + norm2 * 3.1415);
          localPan = sweep * sp * 1.5;
          localTilt = uTilt + cos(uTime * 4.0) * 0.2 + uBass * 0.3;
      }
      else if (uPattern == 23) { // starlight
          float driftX = uTime * lxf * 0.1;
          float driftY = uTime * lyf * 0.15;
          localPan = norm2 * 0.9 * sp + sin(driftX + lxp) * 0.2 * sp;
          localTilt = uTilt + cos(driftY + lyp) * 0.15 * sp - 0.1;
      }
      else {
          localTilt = uTilt;
          localPan = norm2 * 0.5;
      }
      
      if (uEnergyChaosBase > 0.0) {
          localPan  += sin(uTime * 45.0 + aInstanceID * 2.1) * 0.8 * uEnergyChaosBase * uActivity;
          localTilt += cos(uTime * 53.0 + aInstanceID * 2.7) * 0.5 * uEnergyChaosBase * uActivity;
      }
      
      if (aMapped.x > 0.5) {
          localPan = aMapped.y;
          localTilt = aMapped.z;
      }
      if (aManual.x > 0.5) {
          localPan = aManual.y;
          localTilt = aManual.z;
      }
      localPan += uKfPan;
      localTilt += uKfTilt;

      float yaw = aBaseYaw + localPan;
      float pitchX = localTilt;
      
      float patternOpMod = 1.0;
      if (uIsSilent < 0.5) {
          if (uPattern == 10) {
              float chasePos = mod(uTime * 0.45, 1.0);
              patternOpMod = (abs(wn - chasePos) < 0.15) ? 1.0 : 0.0;
          } else if (uPattern == 11) {
              float chasePos = mod(uTime * 1.8, 1.0);
              patternOpMod = (abs(wn - chasePos) < 0.25) ? 1.0 : 0.0;
          } else if (uPattern == 13) {
              patternOpMod = (sin(uTime * 17.3 + aInstanceID * 21.1) > 0.85) ? 1.0 : 0.0;
          } else if (uPattern == 14) {
              patternOpMod = 0.5 + sin(uTime * 2.0 + iPhase * 3.14159265) * 0.5;
          } else if (uPattern == 15) {
              patternOpMod = (sin(uTime * 12.0 + aInstanceID * 5.0) > 0.5) ? 1.0 : 0.2;
          } else if (uPattern == 23) {
              patternOpMod = 0.4 + (sin(uTime * 3.0 + aInstanceID * 11.0) * sin(uTime * 1.5 + aInstanceID * 3.7)) * 0.6;
          } else if (uPattern == 7) {
              if (uStrobeOn < 0.5 && uPlaying > 0.5) {
                  patternOpMod = 0.0;
              }
          }
      }
      
      // Custom pattern from the pattern editor: aMapped.x = 2 + gate (0..1)
      if (aMapped.x > 1.5) patternOpMod = clamp(aMapped.x - 2.0, 0.0, 1.0);
      float freqBiasOp = (uPlaying > 0.5) ? uMelody : 0.0;
      float op = (uIsSilent > 0.5)
          ? ((uPlaying < 0.5) ? 0.3 : 0.0)
          : patternOpMod * uOpLevel;
          
      if (uIsStudioMode > 0.5) {
          op = max(op, 0.5);
      }
      if (aMapped.x > 0.5 && aMapped.x < 1.5) {
          op = max(op, 0.8);
      }
      op *= 1.0 - uBlackout; // pre-drop blackout
      if (aManual.x > 0.5) {
          op = 0.85 * aManual.w;
          if (aManualColor.a > 0.5 && fract(uTime * 8.0) > 0.5) op = 0.0;
      }
      
      vec3 vDir = rotateYXZ(vec3(0.0, 0.0, 1.0), pitchX, yaw);
      
      vec3 laserOrigin = instanceMatrix[3].xyz;
      
      float tFloor = -laserOrigin.y / (vDir.y != 0.0 ? vDir.y : -1e-6);
      float tWall = (-22.0 - laserOrigin.z) / (vDir.z != 0.0 ? vDir.z : -1e-6);
      
      float tSelected = -1.0;
      vec3 hitPos = vec3(0.0, -999.0, 0.0);
      float isFloorHit = 0.0;
      
      if (tFloor > 0.0 && (tFloor < tWall || tWall <= 0.0)) {
          tSelected = tFloor;
          hitPos = laserOrigin + vDir * tFloor;
          isFloorHit = 1.0;
      } else if (tWall > 0.0) {
          tSelected = tWall;
          hitPos = laserOrigin + vDir * tWall;
      }
      
      float scale = 0.0;
      if (tSelected > 0.0 && tSelected < 85.0 && op > 0.01) {
          scale = (0.6 + op * 0.8) * (1.0 + uFlashDecay * 0.5);
      }
      
      vec3 localPos;
      if (isFloorHit > 0.5) {
          localPos = vec3(position.x, 0.0, -position.y) * scale;
      } else {
          localPos = vec3(position.x, position.y, 0.0) * scale;
      }
      vec3 worldPos = localPos + hitPos;
      
      vec3 spotColor;
      if (aManual.x > 0.5) {
          spotColor = aManualColor.rgb;
      } else if (aCueColor.a > 0.5) {
          spotColor = aCueColor.rgb;
      } else if (uIsDynamicTheme > 0.5) {
          float h = mod(aSectionLaserHue, 360.0);
          spotColor = hsl2rgb(vec3(h / 360.0, 0.95, 0.6));
      } else {
          spotColor = aStaticColor;
      }
      spotColor *= (op * 2.0);
      
      vColor = vec4(spotColor, (op > 0.01 && tSelected > 0.0 && tSelected < 85.0) ? 1.0 : 0.0);
      
      gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`;
