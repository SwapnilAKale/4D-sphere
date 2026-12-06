// Same Sphere, Different Smooth: a full-screen 4D toy.
// All 4D math (rotation, projection, morph) runs in the vertex shader; lines are instanced screen-space ribbons.
import * as THREE from 'three';

const $ = (s) => document.querySelector(s);
const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
const COARSE = matchMedia('(pointer: coarse)').matches;
const SMALL = COARSE || Math.min(innerWidth, innerHeight) < 600;
const Q = {
  dpr: Math.min(devicePixelRatio || 1, SMALL ? 1.5 : 2),
  bloom: !SMALL,
  circleSegs: SMALL ? 64 : 96,
  hopfDensity: SMALL ? 22 : 38,
  hopfSegs: SMALL ? 72 : 120,
  tessSegs: SMALL ? 16 : 24,
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const ease2 = (t) => ease(ease(t));

// ---------- palette (cyan → violet, warm orange reserved for kinks) ----------
const COL = { cyan: [0.27, 0.90, 1.0], sky: [0.30, 0.62, 1.0], indigo: [0.46, 0.46, 1.0], violet: [0.66, 0.36, 1.0], orchid: [0.88, 0.40, 1.0] };
const COOL = [COL.cyan, COL.sky, COL.indigo, COL.violet];
const CYCLE = [COL.cyan, COL.sky, COL.indigo, COL.violet, COL.orchid, COL.cyan];
function grad(stops, t) {
  t = clamp(t, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i, a = stops[i], b = stops[i + 1];
  return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
}
const mixW = (c, k) => [lerp(c[0], 1, k), lerp(c[1], 1, k), lerp(c[2], 1, k)];

// ---------- 4D rotations ----------
// R is a 4x4 row-major rotation matrix acting on column vectors (x,y,z,w).
// Every rotation of R^4 is a product of rotations in the six coordinate planes XY XZ XW YZ YW ZW
// (Wikipedia, "Rotations in 4-dimensional Euclidean space"). rotPlane left-multiplies R by the Givens
// rotation G(i,j,a), whose only non-identity entries are G[i][i]=G[j][j]=cos a, G[i][j]=-sin a, G[j][i]=sin a.
const X = 0, Y = 1, Z = 2, W = 3;
const ident = () => { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };
function rotPlane(m, i, j, a) {
  if (!a) return m;
  const c = Math.cos(a), s = Math.sin(a);
  for (let k = 0; k < 4; k++) {
    const mi = m[i * 4 + k], mj = m[j * 4 + k];
    m[i * 4 + k] = c * mi - s * mj;
    m[j * 4 + k] = s * mi + c * mj;
  }
  return m;
}
// Re-orthonormalize the rows (Gram–Schmidt) so accumulated float error never shears the shape.
function orthonormalize(m) {
  for (let r = 0; r < 4; r++) {
    for (let p = 0; p < r; p++) {
      let d = 0; for (let k = 0; k < 4; k++) d += m[r * 4 + k] * m[p * 4 + k];
      for (let k = 0; k < 4; k++) m[r * 4 + k] -= d * m[p * 4 + k];
    }
    let n = 0; for (let k = 0; k < 4; k++) n += m[r * 4 + k] ** 2;
    n = Math.sqrt(n) || 1; for (let k = 0; k < 4; k++) m[r * 4 + k] /= n;
  }
  return m;
}
// Rotations in planes that don't involve W commute with both projections used here (they fix w),
// so rotating in XZ / YZ is exactly an ordinary 3D turn of the projected picture.

// ---------- shaders ----------
const VS = /* glsl */`
attribute vec4 aA;  // segment start: a 4D point (or a unit direction, for the morph mode)
attribute vec4 aB;  // segment end
attribute vec4 aC;  // rgb color + reveal order
uniform mat4 uR4;
uniform float uProj, uShape, uMorph, uSmooth, uCubeS, uRoundS, uPerspD, uMaxR, uReveal;
uniform float uScale, uWidth, uWidthMul, uHalo;
uniform vec2 uRes;
varying vec3 vCol; varying float vSide; varying float vAlpha;
const vec3 KINK = vec3(1.0, 0.45, 0.12);

// Second-largest of four numbers (a small sorting network).
float second(vec4 a) {
  float lo1 = min(a.x, a.y), hi1 = max(a.x, a.y), lo2 = min(a.z, a.w), hi2 = max(a.z, a.w);
  return max(min(hi1, hi2), max(lo1, lo2));
}

vec4 shape(vec4 u, out float kink) {
  kink = 0.0;
  if (uShape < 0.5) return u;
  vec4 a = abs(u);
  float m1 = max(max(a.x, a.y), max(a.z, a.w));
  // Tesseract surface = the L-infinity unit sphere {max|x_i| = s}. Radially projecting the direction u onto it
  // gives u*s/max|u_i|. That map is continuous but not smooth where two coordinates tie for the max:
  // the tesseract's square faces, edges and corners. Those are the creases the glow marks.
  vec4 cube = u * (uCubeS / m1);
  // Rounded tesseract = the L4 sphere {x^4+y^4+z^4+w^4 = s^4}. x^4 is smooth and its gradient never
  // vanishes on the surface, so this box-like shape is smooth everywhere: no creases.
  vec4 a2 = a * a;
  vec4 rounded = u * (uRoundS / sqrt(sqrt(dot(a2, a2))));
  vec4 target = mix(cube, rounded, uSmooth);
  kink = smoothstep(0.86, 1.0, second(a) / m1) * uMorph * (1.0 - uSmooth);
  // Radial interpolation: every point slides along its own ray from the round 3-sphere to the target.
  return mix(u, target, uMorph);
}

vec3 project(vec4 p, out float fade) {
  vec3 q;
  if (uProj < 0.5) {
    // Stereographic projection from the north pole N = (0,0,0,1): (x,y,z,w) -> (x,y,z) / (1 - w).
    // It is conformal and sends circles on S^3 to circles (or lines through N) in R^3.
    // (Wikipedia, "Stereographic projection"; Lyons 2003, section 4.)
    q = p.xyz / max(1.0 - p.w, 1e-3);
  } else if (uProj < 1.5) {
    // 4D perspective: an eye on the +w axis at distance d looking at the w = 0 hyperplane: (x,y,z) * d/(d - w).
    q = p.xyz * (uPerspD / (uPerspD - p.w));
  } else {
    q = p.xyz; // already a 3D object (the slice)
  }
  q *= uScale;
  float r = length(q);
  fade = 1.0 - smoothstep(uMaxR * 0.5, uMaxR, r);   // fade lines that run off toward infinity
  if (r > uMaxR) q *= uMaxR / r;                      // and keep them in front of the camera
  return q;
}

void main() {
  float kA, kB, fA, fB;
  vec4 pA = uR4 * shape(aA, kA);
  vec4 pB = uR4 * shape(aB, kB);
  vec3 qA = project(pA, fA), qB = project(pB, fB);
  mat4 pmv = projectionMatrix * modelViewMatrix;
  vec4 cA = pmv * vec4(qA, 1.0), cB = pmv * vec4(qB, 1.0);
  // Screen-space ribbon: offset each end perpendicular to the segment by a fixed width in pixels.
  vec2 sA = cA.xy / cA.w * uRes, sB = cB.xy / cB.w * uRes;
  vec2 d = sB - sA; float L = length(d);
  d = L > 1e-6 ? d / L : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  bool atB = position.x > 0.5;
  vec4 c = atB ? cB : cA;
  float w = uWidth * uWidthMul * mix(1.0, 3.2, uHalo);
  c.xy += n * position.y * w * 2.0 / uRes * c.w;
  gl_Position = c;
  float k = atB ? kB : kA;
  float fade = atB ? fB : fA;
  vec4 p = atB ? pB : pA;
  float depth = (uProj > 0.5 && uProj < 1.5) ? mix(0.55, 1.15, clamp(p.w * 0.7 + 0.5, 0.0, 1.0)) : 1.0;
  float vis = clamp((uReveal - aC.a) * 25.0, 0.0, 1.0);
  vCol = mix(aC.rgb, KINK, k) * (1.0 + 0.3 * k) * depth;
  vSide = position.y;
  vAlpha = fade * vis;
}`;

const FS = /* glsl */`
uniform float uIntensity, uHalo, uLinear, uGain;
varying vec3 vCol; varying float vSide; varying float vAlpha;
void main() {
  float x2 = vSide * vSide;
  // Gaussian line profile. Without bloom (phones), a wider faint halo fakes the glow cheaply.
  float a = exp(-x2 * mix(4.0, 40.0, uHalo)) + uHalo * 0.2 * exp(-x2 * 3.0);
  vec3 c = vCol;
  if (uLinear > 0.5) c = pow(max(c, vec3(0.0)), vec3(2.2)); // bloom path works in linear light
  gl_FragColor = vec4(c * uIntensity * uGain, clamp(a * vAlpha, 0.0, 1.0));
}`;

// ---------- renderer ----------
const canvas = $('#gl');
let renderer;
function fail(err) {
  console.info('WebGL unavailable, showing the recorded fallback.', err?.message || '');
  document.body.classList.add('nogl');
  const v = document.createElement('video');
  Object.assign(v, { autoplay: true, muted: true, loop: true, playsInline: true, poster: 'og.png' });
  v.setAttribute('aria-label', 'Recording of the Hopf fibration: glowing linked circles on nested tori, slowly turning in 4D.');
  v.innerHTML = '<source src="media/hopf-fallback.mp4" type="video/mp4">';
  $('#fallback').appendChild(v);
  window.__app = { failed: true };
}
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  if (!renderer.getContext()) throw new Error('no context');
} catch (e) { fail(e); }

if (renderer) main();

function main() {
renderer.setClearColor(0x04050a, 1);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
camera.position.set(0, 0, 6.5);

const G = { // uniforms shared by every line material
  uRes: { value: new THREE.Vector2(1, 1) },
  uWidth: { value: 1.2 },
  uHalo: { value: 1 },
  uLinear: { value: 0 },
  uGain: { value: 1 },
};
const QUAD = new Float32Array([0, -1, 0, 0, 1, 0, 1, 1, 0, 0, -1, 0, 1, 1, 0, 1, -1, 0]);

function modeUniforms(o) {
  return {
    uR4: { value: new THREE.Matrix4() }, uProj: { value: o.proj }, uShape: { value: o.shape || 0 },
    uMorph: { value: 0 }, uSmooth: { value: 0 }, uCubeS: { value: 0.78 }, uRoundS: { value: 0.86 },
    uPerspD: { value: 2.6 }, uMaxR: { value: o.maxR }, uReveal: { value: 2 },
  };
}
function lineMesh(L, mu, { scale = 1, intensity = 1, widthMul = 1 } = {}) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(QUAD, 3));
  g.setAttribute('aA', new THREE.InstancedBufferAttribute(new Float32Array(L.A), 4));
  g.setAttribute('aB', new THREE.InstancedBufferAttribute(new Float32Array(L.B), 4));
  g.setAttribute('aC', new THREE.InstancedBufferAttribute(new Float32Array(L.C), 4));
  g.instanceCount = L.A.length / 4;
  const uniforms = { ...G, ...mu, uScale: { value: scale }, uIntensity: { value: intensity }, uWidthMul: { value: widthMul } };
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: VS, fragmentShader: FS, uniforms,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, // ribbon winding flips with segment direction on screen
  }));
  m.frustumCulled = false;
  return m;
}
class Lines {
  constructor() { this.A = []; this.B = []; this.C = []; }
  seg(a, b, c, o) { this.A.push(a[0], a[1], a[2], a[3]); this.B.push(b[0], b[1], b[2], b[3]); this.C.push(c[0], c[1], c[2], o); }
  curve(f, n, col, order = 0) {
    let prev = f(0);
    for (let i = 1; i <= n; i++) { const p = f(i); this.seg(prev, p, typeof col === 'function' ? col(i - 0.5) : col, order); prev = p; }
  }
}

// ---------- geometry builders ----------
// Hyperspherical coordinates on the unit 3-sphere (Wikipedia, "n-sphere", spherical coordinates):
// (ψ, θ, φ) -> (sinψ sinθ cosφ, sinψ sinθ sinφ, sinψ cosθ, cosψ). Each ψ-level is a 2-sphere ("latitude in 4D").
const hyperP = (psi, th, ph) => [Math.sin(psi) * Math.sin(th) * Math.cos(ph), Math.sin(psi) * Math.cos(th), Math.sin(psi) * Math.sin(th) * Math.sin(ph), Math.cos(psi)];
function buildHyper(mu) {
  const L = new Lines(), R = new Lines(), S = Q.circleSegs, TAU = Math.PI * 2;
  for (let k = 1; k <= 7; k++) {
    const psi = k * Math.PI / 8, col = grad(COOL, (k - 1) / 6);
    for (let j = 1; j <= 5; j++) { const th = j * Math.PI / 6; L.curve(i => hyperP(psi, th, TAU * i / S), S, col); }
    for (let m = 0; m < 8; m++) { const ph = m * Math.PI / 4; L.curve(i => hyperP(psi, Math.PI * i / (S / 2), ph), S / 2, col); }
  }
  // 4D "meridians": half great circles from the north pole (w = 1) to the south pole (w = -1).
  const dirs = [[0, 0], [Math.PI, 0]];
  for (let j = 1; j <= 5; j++) for (let m = 0; m < 8; m++) dirs.push([j * Math.PI / 6, m * Math.PI / 4]);
  for (const [th, ph] of dirs) R.curve(i => hyperP(Math.PI * i / (S / 2), th, ph), S / 2, (i) => grad(COOL, i / (S / 2)));
  const g = new THREE.Group();
  g.add(lineMesh(L, mu, { intensity: 0.95 }), lineMesh(R, mu, { intensity: 0.38 }));
  return g;
}

function buildSlice(mu) {
  const L = new Lines(), S = Q.circleSegs, TAU = Math.PI * 2;
  const P = (th, ph) => [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph), 0];
  for (let j = 1; j <= 7; j++) { const th = j * Math.PI / 8; L.curve(i => P(th, TAU * i / S), S, grad(COOL, (j - 1) / 6)); }
  for (let m = 0; m < 12; m++) { const ph = m * Math.PI / 6; L.curve(i => P(Math.PI * i / (S / 2), ph), S / 2, (i) => grad(COOL, i / (S / 2))); }
  const ghost = new Lines();
  ghost.curve(i => [Math.cos(TAU * i / S), 0, Math.sin(TAU * i / S), 0], S, [0.5, 0.55, 1.0]);
  const sphere = lineMesh(L, mu, { intensity: 1.0 });
  const ring = lineMesh(ghost, mu, { intensity: 0.22 });
  const g = new THREE.Group(); g.add(sphere, ring); g.userData = { sphere, ring };
  return g;
}

// Hopf fibration. With S^3 = {(z1,z2) in C^2 : |z1|^2+|z2|^2 = 1}, the Hopf map is
//   h(z1, z2) = (2 z1 conj(z2), |z1|^2 - |z2|^2)  in  C x R = R^3, which lands on the unit 2-sphere
// (Lyons, "An Elementary Introduction to the Hopf Fibration", Math. Magazine 76(2), 2003; Wikipedia "Hopf fibration").
// Solving h = (a + ib, c) gives the fiber over the point (a,b,c) of S^2 as the circle (θ in [0, 2π)):
//   z1 = sqrt((1+c)/2) e^{iθ},   z2 = (a - ib) e^{iθ} / sqrt(2(1+c)).
// Check: 2 z1 conj(z2) = a + ib, |z1|^2 = (1+c)/2, |z2|^2 = (1-c)/2. At c = -1 the fiber is z1 = 0, z2 = e^{iθ}.
function hopfPoint(a, b, c, th) {
  if (c < -0.99999) return [0, 0, Math.cos(th), Math.sin(th)];
  const N = Math.sqrt(2 * (1 + c)), ct = Math.cos(th), st = Math.sin(th);
  return [(1 + c) * ct / N, (1 + c) * st / N, (a * ct + b * st) / N, (a * st - b * ct) / N];
}
const baseFromAngles = (beta, alpha) => [Math.sin(beta) * Math.cos(alpha), Math.sin(beta) * Math.sin(alpha), Math.cos(beta)];
const baseColor = (b) => {
  const alpha = (Math.atan2(b[1], b[0]) + Math.PI * 2) % (Math.PI * 2);
  return mixW(grad(CYCLE, alpha / (Math.PI * 2)), 0.1 * (b[2] + 1) / 2);
};
const HOPF_RINGS = [0.45, 0.85, 1.25, 1.65, 2.05];
const HOPF_I = 0.42; // base-fiber brightness: dense overlaps add up, so keep each one dim
let hopfBase = [];
function buildHopf(mu) {
  const L = new Lines(), S = Q.hopfSegs, TAU = Math.PI * 2;
  hopfBase = [];
  // reveal order: rings from the equator outward, each ring sweeping around in longitude
  const rank = HOPF_RINGS.map((b, i) => [Math.abs(b - Math.PI / 2) + i * 1e-3, i]).sort((p, q) => p[0] - q[0]).map(p => p[1]);
  HOPF_RINGS.forEach((beta, ri) => {
    const n = Math.max(6, Math.round(Q.hopfDensity * Math.sin(beta)));
    const off = (ri % 2) * Math.PI / n;
    for (let j = 0; j < n; j++) {
      const b = baseFromAngles(beta, off + TAU * j / n), col = baseColor(b);
      hopfBase.push({ b, col });
      const order = (rank.indexOf(ri) + j / n) / HOPF_RINGS.length;
      L.curve(i => hopfPoint(b[0], b[1], b[2], TAU * i / S), S, col, order * 0.98);
    }
  });
  const g = new THREE.Group();
  const base = lineMesh(L, mu, { intensity: HOPF_I, scale: 0.9 });
  // added fibers: a fixed-capacity buffer we refill when the picker changes
  const CAP = 24, n = CAP * S;
  const custom = lineMesh({ A: new Array(n * 4).fill(0), B: new Array(n * 4).fill(0), C: new Array(n * 4).fill(0) }, mu, { intensity: 1.5, widthMul: 1.6, scale: 0.9 });
  custom.geometry.instanceCount = 0;
  g.add(base, custom); g.userData = { base, custom, CAP };
  return g;
}
function refillCustom(M) {
  const { custom, base } = M.group.userData, S = Q.hopfSegs, TAU = Math.PI * 2;
  const A = custom.geometry.attributes.aA, B = custom.geometry.attributes.aB, C = custom.geometry.attributes.aC;
  let k = 0;
  for (const b of M.custom) {
    const col = mixW(baseColor(b), 0.35);
    let prev = hopfPoint(b[0], b[1], b[2], 0);
    for (let i = 1; i <= S; i++) {
      const p = hopfPoint(b[0], b[1], b[2], TAU * i / S);
      A.array.set(prev, k * 4); B.array.set(p, k * 4); C.array.set([col[0], col[1], col[2], 0], k * 4);
      prev = p; k++;
    }
  }
  A.needsUpdate = B.needsUpdate = C.needsUpdate = true;
  custom.geometry.instanceCount = k;
  base.material.uniforms.uIntensity.value = M.custom.length ? 0.22 : HOPF_I;
  $('#clearFibers').hidden = !M.custom.length;
  drawPicker();
}

// Tesseract wireframe: grid lines on the boundary of the cube [-1,1]^4 (each line drawn once).
// Stored as unit directions; the shader's shape() decides the radius (round sphere, tesseract or rounded tesseract).
function buildTess(mu) {
  const L = new Lines(), GR = [-1, 0, 1], K = Q.tessSegs;
  for (let ax = 0; ax < 4; ax++) {
    const others = [0, 1, 2, 3].filter(i => i !== ax);
    for (const v0 of GR) for (const v1 of GR) for (const v2 of GR) {
      if (Math.abs(v0) !== 1 && Math.abs(v1) !== 1 && Math.abs(v2) !== 1) continue; // interior line: not on the surface
      const pt = (t) => { const p = [0, 0, 0, 0]; p[ax] = t; p[others[0]] = v0; p[others[1]] = v1; p[others[2]] = v2; const l = Math.hypot(...p); return p.map(x => x / l); };
      L.curve(i => pt(-1 + 2 * i / K), K, (i) => {
        const p = [0, 0, 0, 0]; p[ax] = -1 + 2 * i / K; p[others[0]] = v0; p[others[1]] = v1; p[others[2]] = v2;
        return grad(COOL, (p[3] + 1) / 2);
      });
    }
  }
  const g = new THREE.Group(); g.add(lineMesh(L, mu, { scale: 1.05, intensity: 0.8 }));
  return g;
}

// ---------- modes ----------
const CAPTION = {
  hyper: COARSE ? 'A sphere one dimension up. Drag to turn it. Two fingers to turn it through the 4th dimension.'
                : 'A sphere one dimension up. Drag to turn it. Shift-drag to turn it through the 4th dimension.',
  slice: 'How a 4D sphere would pass through our 3D world.',
  hopf: 'The 3-sphere is made entirely of circles, and every pair is linked.',
  kink: "Same shape if you allow kinks. In 4D, OpenAI just claimed there's a sphere where kinks can't be ironed out, and it can't be drawn.",
};
const LABEL = {
  hyper: 'A 3-sphere, the surface of a 4D ball, drawn as glowing circles and stereographically projected into 3D. It turns through the fourth dimension, so the circles flow inside out.',
  slice: 'A 3D slice through a 4D sphere: a sphere that appears as a point, grows, then shrinks and vanishes as the slice moves along the fourth axis.',
  hopf: 'The Hopf fibration: the 3-sphere filled with circles, colored by points on an ordinary sphere and nested on tori. Every pair of circles is linked.',
  kink: 'A tesseract surface morphing into a smooth 3-sphere, projected from 4D. On the stretchy route its creases glow orange; on the smooth route the edges are rounded and nothing glows.',
};
const DEFAULT_R = {
  hyper: () => rotPlane(rotPlane(rotPlane(ident(), Y, Z, 0.42), X, Z, 0.5), X, W, 0.55),
  slice: () => rotPlane(rotPlane(ident(), Y, Z, 0.42), X, Z, 0.3),
  hopf: () => rotPlane(rotPlane(ident(), Y, Z, 1.0), X, Z, 0.25), // no 4D turn: the classic nested-tori view
  kink: () => rotPlane(rotPlane(rotPlane(ident(), Y, Z, 0.5), X, Z, 0.55), X, W, 0.45),
};
const modes = {
  hyper: { proj: 0, maxR: 3.3, dist: 6.6, portraitFit: 1.22, auto: [[X, W, 0.16], [X, Z, 0.05]], build: buildHyper },
  slice: { proj: 2, maxR: 3.0, dist: 4.8, auto: [[X, Z, 0.14]], build: buildSlice, s: -0.4, phase: 0, scrubAt: -1e9 },
  // Hopf idle motion: equal and opposite turns in the XY and ZW planes (z1 -> e^{ia} z1, z2 -> e^{-ia} z2) rotate the
  // base sphere about its axis by 2a (since z1*conj(z2) -> e^{2ia} z1*conj(z2)), so fibers flow into one another.
  hopf: { proj: 0, maxR: 3.4, dist: 6.4, portraitFit: 1.3, auto: [[X, Y, 0.11], [Z, W, -0.11], [X, W, 0.015]], build: buildHopf, custom: [] },
  kink: { proj: 1, shape: 1, maxR: 3.2, dist: 6.4, auto: [[X, W, 0.1], [Y, Z, 0.035]], build: buildTess, morph: 0.7, smooth: 0, smoothCur: 0 },
};
for (const [k, M] of Object.entries(modes)) { M.key = k; M.R = DEFAULT_R[k](); M.dist0 = M.dist; M.reveal = 2; }
let cur = 'hyper', autoOn = !reduceMQ.matches, lastInteract = -1e9, cinema = null, rec = null;

function ensureBuilt(M) {
  if (M.group) return;
  M.mu = modeUniforms(M);
  M.group = M.build(M.mu);
  scene.add(M.group);
  if (M.key === 'hopf') refillCustom(M);
}
function setMode(key, { fromHash = false, instant = false } = {}) {
  if (!modes[key]) return;
  cur = key;
  const M = modes[key];
  ensureBuilt(M);
  for (const m of Object.values(modes)) if (m.group) m.group.visible = m === M;
  document.querySelectorAll('.pill').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === key)));
  $('#caption').textContent = CAPTION[key];
  canvas.setAttribute('aria-label', LABEL[key]);
  $('#tools-slice').hidden = key !== 'slice';
  $('#tools-kink').hidden = key !== 'kink';
  $('#pickerBox').hidden = key !== 'hopf';
  $('#insetBox').hidden = key !== 'slice';
  if (key === 'hopf') { M.reveal = (instant || reduceMQ.matches || fromHash) ? 2 : 0; drawPicker(); }
  if (key === 'kink') syncKinkUI();
  if (key === 'slice') syncSliceUI();
  frameFree();
  if (!fromHash) hashDirty = true;
}

// ---------- bloom (desktop) ----------
let composer = null, bloomPass = null;
async function enableBloom() {
  try {
    const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'), import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'), import('three/addons/postprocessing/OutputPass.js')]);
    if (!Q.bloom) return;
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.12, 0.25);
    // Khronos PBR Neutral tone mapping (applied by OutputPass): linear below ~0.8, rolls off highlights, so dense
    // overlaps of additive lines (the Hopf core) stay coloured instead of clipping to a white blob.
    renderer.toneMapping = THREE.NeutralToneMapping;
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
    G.uHalo.value = 0; G.uLinear.value = 1; G.uGain.value = 0.62;
    // The composer's render target stores the clear colour without linearising it, and OutputPass then
    // sRGB-encodes it again, which lifted #04050a to a grey-blue haze. Pre-linearise it once more here.
    const bg = new THREE.Color(0x04050a);
    renderer.setClearColor(new THREE.Color().setRGB(bg.r, bg.g, bg.b, THREE.SRGBColorSpace), 1);
    resize();
  } catch (e) { console.info('Bloom unavailable; using the additive glow.', e?.message || ''); }
}
function disableBloom() { Q.bloom = false; composer = null; renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor(0x04050a, 1); G.uHalo.value = 1; G.uLinear.value = 0; G.uGain.value = 1; }

// ---------- sizing ----------
let size = { w: 1, h: 1, dpr: 1 };
function setRenderSize(w, h, dpr) {
  size = { w, h, dpr };
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  if (composer) { composer.setPixelRatio(dpr); composer.setSize(w, h); }
  G.uRes.value.set(w * dpr, h * dpr);
  G.uWidth.value = 1.25 * dpr * (w * dpr < 900 ? 0.9 : 1);
  // keep the same horizontal field of view on portrait screens so the object isn't cropped
  camera.aspect = w / h;
  camera.fov = w >= h ? 40 : Math.min(78, 2 * Math.atan(Math.tan(20 * Math.PI / 180) / camera.aspect * 0.82) * 180 / Math.PI);
  camera.clearViewOffset(); // full-frame for recordings and snapshots; resize() re-frames the live view
  camera.updateProjectionMatrix();
}
// Centre the object in the space left between the top bar and the bottom controls, which on phones
// can take a third of the screen (Kinks mode has three rows of controls).
function frameFree() {
  if (rec) return;
  const w = innerWidth, h = innerHeight;
  const top = $('.top').getBoundingClientRect().bottom, bot = $('.bottom').getBoundingClientRect().top;
  const shift = clamp(h / 2 - (top + bot) / 2, -h * 0.05, h * 0.2);
  if (Math.abs(shift) < 2) camera.clearViewOffset(); else camera.setViewOffset(w, h, 0, shift, w, h);
  camera.updateProjectionMatrix();
}
function resize() { if (!rec) { setRenderSize(innerWidth, innerHeight, Q.dpr); frameFree(); } }
addEventListener('resize', resize);

// ---------- per-frame state ----------
function applyMode(M, dt, now) {
  const idle = (autoOn && !cinema) ? clamp((now - lastInteract - 2200) / 1500, 0, 1) : 0;
  if (!cinema) {
    if (idle > 0) for (const [i, j, w] of M.auto) rotPlane(M.R, i, j, w * dt * idle);
    if (M.key === 'slice' && autoOn && now - M.scrubAt > 6000) {
      M.phase += dt * 0.42 * idle; M.s = 1.08 * Math.sin(M.phase); syncSliceUI();
    }
    if (M.key === 'hopf' && M.reveal < 1.5) M.reveal = Math.min(2, M.reveal + dt / 2.4);
  }
  if (M.key === 'kink') M.smoothCur += (M.smooth - M.smoothCur) * Math.min(1, dt * 5);
  orthonormalize(M.R);
  const mu = M.mu, R = M.R;
  mu.uR4.value.set(R[0], R[1], R[2], R[3], R[4], R[5], R[6], R[7], R[8], R[9], R[10], R[11], R[12], R[13], R[14], R[15]);
  mu.uReveal.value = M.key === 'hopf' ? M.reveal : 2;
  if (M.key === 'kink') { mu.uMorph.value = M.morph; mu.uSmooth.value = M.smoothCur; }
  if (M.key === 'slice') {
    // The hyperplane w = s cuts the unit 3-sphere in a 2-sphere of radius sqrt(1 - s^2), empty for |s| > 1.
    const r = Math.sqrt(Math.max(0, 1 - M.s * M.s)), { sphere } = M.group.userData;
    sphere.visible = r > 0.002;
    sphere.material.uniforms.uScale.value = r;
    sphere.material.uniforms.uIntensity.value = lerp(0.55, 1.0, Math.sqrt(r));
  }
  // Portrait phones: pull back a little for the modes whose stereographic picture spreads wide.
  camera.position.set(0, 0, M.dist * (size.w < size.h ? (M.portraitFit || 1) : 1));
  camera.lookAt(0, 0, 0);
}

// ---------- cinematic presets (8 s choreography used by Record) ----------
const DUR = 8;
const CINE = {
  hyper(t, M) {
    const R = ident(); rotPlane(R, Y, Z, 0.42); rotPlane(R, X, Z, 0.35 + 0.7 * t);
    rotPlane(R, X, W, -0.25 + Math.PI * ease2(t)); // a half-turn through the 4th dimension: the sphere turns inside out
    M.R = R; M.dist = lerp(7.6, 6.0, ease(t));
  },
  slice(t, M) {
    const R = ident(); rotPlane(R, Y, Z, 0.42); rotPlane(R, X, Z, 0.2 + 1.3 * t); M.R = R;
    M.s = lerp(-1.1, 1.1, ease(clamp((t - 0.04) / 0.92, 0, 1))); M.dist = 4.6; syncSliceUI();
  },
  hopf(t, M) {
    M.reveal = lerp(0, 1.02, ease(t / 0.6));
    const a = 0.9 * t; // isoclinic flow (see the idle motion), then a gentle turn through the 4th dimension
    const R = ident(); rotPlane(R, X, Y, a); rotPlane(R, Z, W, -a); rotPlane(R, X, W, 0.55 * ease((t - 0.35) / 0.65));
    rotPlane(R, Y, Z, 1.0 - 0.25 * t); rotPlane(R, X, Z, 0.25 + 0.3 * t);
    M.R = R; M.dist = lerp(8.2, 6.2, ease(t));
  },
  kink(t, M) {
    const R = ident(); rotPlane(R, Y, Z, 0.5); rotPlane(R, X, Z, 0.45 + 0.6 * t); rotPlane(R, X, W, 0.3 + 0.9 * t); M.R = R;
    M.morph = t < 0.3 ? ease(t / 0.3) : t < 0.65 ? 1 : t < 0.85 ? 1 - ease((t - 0.65) / 0.2) : 0;
    M.smooth = t < 0.45 ? 0 : 1; if (t < 0.02) M.smoothCur = 0;
    M.dist = 6.4; syncKinkUI();
  },
};
function startCinema(onDone) { cinema = { t0: performance.now(), onDone }; }

// ---------- render loop ----------
let last = 0, raf = 0, fpsFrames = 0, fpsT0 = 0;
const perf = { fps: 0, history: [], frames: 0, firstFrame: 0, bloom: () => !!composer, dpr: () => size.dpr };
function frame(now) {
  raf = requestAnimationFrame(frame);
  const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
  const M = modes[cur];
  if (cinema) {
    const t = (now - cinema.t0) / 1000 / DUR;
    CINE[cur](clamp(t, 0, 1), M);
    if (t >= 1) { const done = cinema.onDone; cinema = null; M.reveal = 2; done?.(); }
  }
  applyMode(M, dt, now);
  if (composer) composer.render(); else renderer.render(scene, camera);
  perf.frames++; if (!perf.firstFrame) perf.firstFrame = performance.now(); // ms since navigation start
  if (rec?.ctx) { rec.ctx.drawImage(canvas, 0, 0, rec.W, rec.H); overlay(rec.ctx, rec.W, rec.H); }
  // FPS meter + adaptive quality (never while recording)
  fpsFrames++;
  if (now - fpsT0 >= 1000) {
    perf.fps = Math.round(fpsFrames * 1000 / (now - fpsT0)); fpsFrames = 0; fpsT0 = now;
    perf.history.push(perf.fps); if (perf.history.length > 30) perf.history.shift();
    if (!rec && !cinema) adapt();
  }
  if (hashDirty && now - hashAt > 700) writeHash(now);
}
let lowStreak = 0;
function adapt() {
  if (document.hidden || perf.hold) return; // perf.hold: tests and stills that stall the page on purpose
  lowStreak = perf.fps < 50 ? lowStreak + 1 : 0;
  if (lowStreak < 2) return;
  lowStreak = 0;
  if (composer) { disableBloom(); resize(); return; }
  if (Q.dpr > 1) { Q.dpr = Math.max(1, Q.dpr - 0.5); resize(); return; }
  if (perf.fps < 40 && cur === 'hopf' && Q.hopfDensity > 18) {
    Q.hopfDensity = Math.round(Q.hopfDensity * 0.65); Q.hopfSegs = Math.max(48, Math.round(Q.hopfSegs * 0.75));
    const M = modes.hopf; scene.remove(M.group); M.group = null; ensureBuilt(M); setMode('hopf', { instant: true });
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
  else if (!raf) { last = 0; fpsT0 = performance.now(); fpsFrames = 0; raf = requestAnimationFrame(frame); }
});

// ---------- input ----------
const markInteract = () => { lastInteract = performance.now(); hideHint(); hashDirty = true; };
function turn3D(dx, dy) { // screen drag -> ordinary 3D turn (XZ and YZ planes)
  const k = Math.PI / Math.min(innerWidth, innerHeight), M = modes[cur];
  rotPlane(M.R, X, Z, -dx * k); rotPlane(M.R, Y, Z, dy * k);
}
function turn4D(dx, dy) { // screen drag -> turn through the 4th dimension (XW and YW planes)
  const k = Math.PI / Math.min(innerWidth, innerHeight), M = modes[cur];
  if (cur === 'slice') { M.s = clamp(M.s - dy * 2.4 / Math.min(innerWidth, innerHeight), -1.1, 1.1); M.scrubAt = performance.now(); syncSliceUI(); return; }
  rotPlane(M.R, X, W, dx * k); rotPlane(M.R, Y, W, -dy * k);
}
function zoom(f) { const M = modes[cur]; M.dist = clamp(M.dist * f, M.maxR + 0.9, 14); }
const ptrs = new Map();
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture?.(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, four: e.shiftKey || e.button === 2 || e.altKey });
  markInteract();
});
canvas.addEventListener('pointermove', (e) => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  if (ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const c0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d0 = Math.hypot(a.x - b.x, a.y - b.y), t0 = Math.atan2(b.y - a.y, b.x - a.x);
    p.x = e.clientX; p.y = e.clientY;
    const c1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d1 = Math.hypot(a.x - b.x, a.y - b.y), t1 = Math.atan2(b.y - a.y, b.x - a.x);
    turn4D(c1.x - c0.x, c1.y - c0.y);
    if (d0 > 20 && d1 > 20) zoom(d0 / d1);
    let dt = t1 - t0; if (dt > Math.PI) dt -= 2 * Math.PI; if (dt < -Math.PI) dt += 2 * Math.PI;
    if (cur !== 'slice') rotPlane(modes[cur].R, Z, W, dt); // twist: the ZW plane
  } else {
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    (p.four || e.shiftKey) ? turn4D(dx, dy) : turn3D(dx, dy);
  }
  markInteract();
});
const up = (e) => { ptrs.delete(e.pointerId); };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); markInteract(); }, { passive: false });

addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (drawerOpen) closeDrawer(); else if (rec) stopRecording(); return; }
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || e.metaKey || e.ctrlKey || rec) return;
  if (drawerOpen) { if (e.key.toLowerCase() === 'i') closeDrawer(); return; }
  const k = e.key, s = 0.09, M = modes[cur];
  let handled = true;
  if (k >= '1' && k <= '4') setMode(['hyper', 'slice', 'hopf', 'kink'][+k - 1]);
  else if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
    const dx = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, dy = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
    const px = s * Math.min(innerWidth, innerHeight) / Math.PI;
    e.shiftKey ? turn4D(dx * px, dy * px) : turn3D(dx * px, dy * px);
  }
  else if (k === 'q' || k === 'Q') rotPlane(M.R, Z, W, -s);
  else if (k === 'e' || k === 'E') rotPlane(M.R, Z, W, s);
  else if (k === '+' || k === '=') zoom(0.9);
  else if (k === '-' || k === '_') zoom(1.1);
  else if (k === ' ' && (tag === 'body' || tag === 'canvas')) { autoOn = !autoOn; toast(autoOn ? 'Auto-rotation on' : 'Auto-rotation paused'); }
  else if (k === 'r' || k === 'R') { M.R = DEFAULT_R[cur](); M.dist = M.dist0; }
  else if (k === 'i' || k === 'I') openDrawer();
  else handled = false;
  if (handled) { e.preventDefault(); markInteract(); }
});

// ---------- UI wiring ----------
document.querySelectorAll('.pill').forEach(b => b.addEventListener('click', () => { setMode(b.dataset.mode); markInteract(); }));
const sliceRange = $('#sliceRange');
function syncSliceUI() {
  const M = modes.slice; sliceRange.value = Math.round(M.s * 100);
  sliceRange.setAttribute('aria-valuetext', Math.abs(M.s) >= 1 ? `w = ${M.s.toFixed(2)}: the slice misses the sphere` : `w = ${M.s.toFixed(2)}: a sphere of radius ${Math.sqrt(1 - M.s * M.s).toFixed(2)}`);
  // inset: side view of S^3 as a circle of radius 44; the slice is the line at height s
  const y = -M.s * 44, half = Math.abs(M.s) < 1 ? 44 * Math.sqrt(1 - M.s * M.s) : 0;
  $('#insetLine').setAttribute('y1', y); $('#insetLine').setAttribute('y2', y);
  const ch = $('#insetChord'); ch.setAttribute('y1', y); ch.setAttribute('y2', y); ch.setAttribute('x1', -half); ch.setAttribute('x2', half); ch.style.opacity = half ? 1 : 0;
}
sliceRange.addEventListener('input', () => { const M = modes.slice; M.s = sliceRange.value / 100; M.scrubAt = performance.now(); M.phase = Math.asin(clamp(M.s / 1.08, -1, 1)); syncSliceUI(); markInteract(); });
const morphRange = $('#morphRange');
function syncKinkUI() {
  const M = modes.kink; morphRange.value = Math.round(M.morph * 100);
  morphRange.setAttribute('aria-valuetext', `${Math.round(M.morph * 100)}% of the way to ${M.smooth ? 'a rounded tesseract' : 'a tesseract'}`);
  document.querySelectorAll('[data-route]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.route === 'smooth') === !!M.smooth)));
}
morphRange.addEventListener('input', () => { modes.kink.morph = morphRange.value / 100; syncKinkUI(); markInteract(); });
document.querySelectorAll('[data-route]').forEach(b => b.addEventListener('click', () => { modes.kink.smooth = b.dataset.route === 'smooth' ? 1 : 0; syncKinkUI(); markInteract(); }));
$('#statusChip').addEventListener('click', () => openDrawer('status'));

// hint: a hand that says "drag me" until the first touch
const hint = $('#hint'); let hintTimer = setTimeout(() => hint.classList.add('show'), 900);
setTimeout(hideHint, 7000);
function hideHint() { clearTimeout(hintTimer); hint.classList.remove('show'); }

let toastT = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200); }

// ---------- Hopf base-sphere picker ----------
const picker = $('#picker'), pctx = picker.getContext('2d'), TILT = 0.45;
// Orthographic view of S^2 tilted by TILT so the north pole leans toward the viewer.
// View basis: right e1 = (1,0,0), up e2 = (0, sinT, cosT), toward viewer e3 = (0, -cosT, sinT).
const toView = (b) => [b[0], b[1] * Math.sin(TILT) + b[2] * Math.cos(TILT), -b[1] * Math.cos(TILT) + b[2] * Math.sin(TILT)];
const fromView = (X_, Y_, Z_) => [X_, Y_ * Math.sin(TILT) - Z_ * Math.cos(TILT), Y_ * Math.cos(TILT) + Z_ * Math.sin(TILT)];
function drawPicker() {
  const css = picker.clientWidth || 132, d = Math.min(2, devicePixelRatio || 1);
  if (picker.width !== css * d) { picker.width = picker.height = css * d; }
  const W_ = picker.width, c = W_ / 2, R = W_ * 0.42;
  pctx.clearRect(0, 0, W_, W_);
  const g = pctx.createRadialGradient(c - R * 0.35, c - R * 0.4, R * 0.1, c, c, R);
  g.addColorStop(0, 'rgba(70,90,140,.55)'); g.addColorStop(1, 'rgba(14,18,32,.85)');
  pctx.fillStyle = g; pctx.beginPath(); pctx.arc(c, c, R, 0, Math.PI * 2); pctx.fill();
  pctx.strokeStyle = 'rgba(255,255,255,.18)'; pctx.lineWidth = d; pctx.stroke();
  const pts = hopfBase.map(h => ({ v: toView(h.b), col: h.col })).sort((p, q) => p.v[2] - q.v[2]);
  for (const p of pts) {
    const front = p.v[2] > 0, [r, gg, b] = p.col.map(x => Math.round(Math.min(1, x) * 255));
    pctx.fillStyle = `rgba(${r},${gg},${b},${front ? 0.95 : 0.25})`;
    pctx.beginPath(); pctx.arc(c + p.v[0] * R, c - p.v[1] * R, (front ? 1.9 : 1.2) * d, 0, Math.PI * 2); pctx.fill();
  }
  for (const b of modes.hopf.custom) {
    const v = toView(b); if (v[2] < 0) continue;
    pctx.strokeStyle = '#fff'; pctx.lineWidth = 1.5 * d;
    pctx.beginPath(); pctx.arc(c + v[0] * R, c - v[1] * R, 4 * d, 0, Math.PI * 2); pctx.stroke();
  }
}
let pickLast = null, pickAt = 0;
function pickAt_(e, force) {
  const r = picker.getBoundingClientRect(), R = r.width * 0.42;
  let X_ = (e.clientX - r.left - r.width / 2) / R, Y_ = -(e.clientY - r.top - r.height / 2) / R;
  const l = Math.hypot(X_, Y_); if (l > 0.999) { X_ /= l * 1.001; Y_ /= l * 1.001; }
  const b = fromView(X_, Y_, Math.sqrt(Math.max(0, 1 - X_ * X_ - Y_ * Y_)));
  const now = performance.now();
  if (!force && pickLast && (Math.acos(clamp(b[0] * pickLast[0] + b[1] * pickLast[1] + b[2] * pickLast[2], -1, 1)) < 0.14 || now - pickAt < 50)) return;
  pickLast = b; pickAt = now;
  const M = modes.hopf; M.custom.push(b); while (M.custom.length > M.group.userData.CAP) M.custom.shift();
  refillCustom(M); markInteract();
}
let picking = false;
picker.addEventListener('pointerdown', (e) => { picking = true; picker.setPointerCapture?.(e.pointerId); pickAt_(e, true); });
picker.addEventListener('pointermove', (e) => { if (picking) pickAt_(e, false); });
picker.addEventListener('pointerup', () => { picking = false; pickLast = null; });
picker.addEventListener('pointercancel', () => { picking = false; pickLast = null; });
$('#clearFibers').addEventListener('click', () => { modes.hopf.custom = []; refillCustom(modes.hopf); markInteract(); });

// ---------- drawer ----------
const info = $('#info'), scrim = $('#scrim'), infoBtn = $('#infoBtn');
let drawerOpen = false;
function openDrawer(anchor) {
  drawerOpen = true; info.classList.add('open'); scrim.classList.add('open');
  info.setAttribute('aria-hidden', 'false'); infoBtn.setAttribute('aria-expanded', 'true');
  $('#infoClose').focus();
  if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start', behavior: reduceMQ.matches ? 'auto' : 'smooth' }), 60);
}
function closeDrawer() {
  drawerOpen = false; info.classList.remove('open'); scrim.classList.remove('open');
  info.setAttribute('aria-hidden', 'true'); infoBtn.setAttribute('aria-expanded', 'false'); infoBtn.focus();
}
infoBtn.addEventListener('click', () => drawerOpen ? closeDrawer() : openDrawer());
$('#infoClose').addEventListener('click', closeDrawer);
scrim.addEventListener('click', closeDrawer);
info.addEventListener('keydown', (e) => { // keep Tab inside the open panel
  if (e.key !== 'Tab') return;
  const f = [...info.querySelectorAll('a[href],button')]; if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
});

// ---------- watermark, snapshot, record ----------
function overlay(ctx, Wd, Ht) {
  const s = Ht / 720;
  ctx.save();
  ctx.font = `600 ${Math.round(22 * s)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
  ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = 8 * s;
  ctx.fillStyle = 'rgba(255,255,255,.78)';
  ctx.fillText('@SKaleworks · 4D-sphere', Wd - 26 * s, Ht - 22 * s);
  if (cur === 'kink') { // keep the honesty note on clips that might travel without context
    ctx.textAlign = 'left'; ctx.font = `500 ${Math.round(18 * s)}px system-ui, sans-serif`; ctx.fillStyle = 'rgba(255,255,255,.66)';
    ctx.fillText('Illustration only: an exotic 4-sphere can’t be drawn', 26 * s, Ht - 22 * s);
  }
  if (cur === 'slice') { // the inset, so the clip still says where the slice is
    const M = modes.slice, cx = 92 * s, cy = Ht - 120 * s, r = 52 * s, y = cy - M.s * r;
    ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(125,134,255,.8)'; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([5 * s, 4 * s]); ctx.strokeStyle = 'rgba(70,230,255,.8)'; ctx.lineWidth = 1.5 * s;
    ctx.beginPath(); ctx.moveTo(cx - r * 1.3, y); ctx.lineTo(cx + r * 1.3, y); ctx.stroke(); ctx.setLineDash([]);
    if (Math.abs(M.s) < 1) { const h = r * Math.sqrt(1 - M.s * M.s); ctx.lineWidth = 4 * s; ctx.strokeStyle = '#46e6ff'; ctx.beginPath(); ctx.moveTo(cx - h, y); ctx.lineTo(cx + h, y); ctx.stroke(); }
    ctx.fillStyle = 'rgba(255,255,255,.66)'; ctx.font = `500 ${Math.round(14 * s)}px system-ui, sans-serif`; ctx.textAlign = 'center';
    ctx.fillText('w', cx + r * 1.15, cy - r * 0.9);
  }
  ctx.restore();
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function renderStill(Wd, Ht, withOverlay = true) {
  const prev = { ...size };
  setRenderSize(Wd, Ht, 1);
  applyMode(modes[cur], 0, performance.now());
  if (composer) composer.render(); else renderer.render(scene, camera);
  const c = document.createElement('canvas'); c.width = Wd; c.height = Ht;
  const ctx = c.getContext('2d'); ctx.drawImage(canvas, 0, 0, Wd, Ht); if (withOverlay) overlay(ctx, Wd, Ht);
  setRenderSize(prev.w, prev.h, prev.dpr); frameFree();
  return c;
}
$('#snapBtn').addEventListener('click', () => {
  renderStill(1200, 675).toBlob(b => { download(b, `4d-sphere-${cur}.png`); toast('Snapshot saved'); }, 'image/png');
});
const MIMES = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
function record() {
  if (rec || cinema) return;
  const mime = window.MediaRecorder && MIMES.find(t => MediaRecorder.isTypeSupported(t));
  if (!mime || !HTMLCanvasElement.prototype.captureStream) { toast('Recording isn’t supported in this browser. Try Snapshot.'); return; }
  const Wd = 1280, Ht = 720, c = document.createElement('canvas'); c.width = Wd; c.height = Ht;
  rec = { W: Wd, H: Ht, canvas: c, ctx: c.getContext('2d'), chunks: [], mime, prev: { ...size } };
  document.body.classList.add('rec'); if (drawerOpen) closeDrawer();
  setRenderSize(Wd, Ht, 1);
  rec.ctx.fillStyle = '#04050a'; rec.ctx.fillRect(0, 0, Wd, Ht);
  const stream = c.captureStream(60);
  const mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 14_000_000 });
  rec.mr = mr;
  mr.ondataavailable = (e) => { if (e.data.size) rec.chunks.push(e.data); };
  mr.onstop = () => {
    const type = mime.split(';')[0], ext = type === 'video/mp4' ? 'mp4' : 'webm';
    if (rec.save) download(new Blob(rec.chunks, { type }), `4d-sphere-${cur}.${ext}`);
    toast(rec.save ? `Saved an 8-second ${ext.toUpperCase()} clip` : 'Recording cancelled');
    const p = rec.prev; rec = null; document.body.classList.remove('rec'); setRenderSize(p.w, p.h, p.dpr); frameFree();
    window.__lastRecording = { type, at: Date.now() };
  };
  mr.start(250);
  const t0 = performance.now(), tick = setInterval(() => { if (!rec) return clearInterval(tick); $('#recText').textContent = `Recording ${Math.max(0, Math.ceil(DUR - (performance.now() - t0) / 1000))}s`; }, 200);
  startCinema(() => stopRecording(true));
}
function stopRecording(save = false) {
  if (!rec || rec.stopping) return;
  rec.stopping = true; rec.save = save; cinema = null; modes[cur].reveal = 2;
  setTimeout(() => rec.mr.state !== 'inactive' && rec.mr.stop(), 120);
}
$('#recBtn').addEventListener('click', record);
$('#recStop').addEventListener('click', () => stopRecording(false));

// ---------- shareable URL state ----------
let hashDirty = false, hashAt = 0;
function writeHash(now) {
  hashDirty = false; hashAt = now || performance.now();
  const M = modes[cur], f = (v, n = 3) => (+v).toFixed(n).replace(/\.?0+$/, '') || '0';
  let h = `m=${cur}&r=${Array.from(M.R, v => f(v)).join(',')}&z=${f(M.dist, 2)}`;
  if (cur === 'slice') h += `&s=${f(M.s)}`;
  if (cur === 'kink') h += `&t=${f(M.morph, 2)}&k=${M.smooth ? 1 : 0}`;
  if (cur === 'hopf' && M.custom.length) h += `&f=${M.custom.map(b => b.map(v => f(v)).join(':')).join(';')}`;
  if (!autoOn) h += '&a=0';
  history.replaceState(null, '', '#' + h);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const m = p.get('m'); if (!modes[m]) return false;
  const M = modes[m];
  const r = (p.get('r') || '').split(',').map(Number);
  // hold a shared view still for a moment before the idle drift starts, so the recipient sees what was sent
  if (r.length === 16 && r.every(Number.isFinite)) { M.R = orthonormalize(Float64Array.from(r)); lastInteract = performance.now(); }
  const z = +p.get('z'); if (Number.isFinite(z) && z > 0) M.dist = clamp(z, M.maxR + 0.9, 14);
  if (m === 'slice' && p.has('s')) { M.s = clamp(+p.get('s') || 0, -1.1, 1.1); M.scrubAt = performance.now() + 1e9; }
  if (m === 'kink') { if (p.has('t')) M.morph = clamp(+p.get('t') || 0, 0, 1); M.smooth = M.smoothCur = p.get('k') === '1' ? 1 : 0; }
  if (m === 'hopf' && p.get('f')) M.custom = p.get('f').split(';').map(s => s.split(':').map(Number)).filter(b => b.length === 3 && b.every(Number.isFinite)).slice(0, 24)
    .map(b => { const l = Math.hypot(...b) || 1; return b.map(v => v / l); });
  if (p.get('a') === '0') autoOn = false;
  setMode(m, { fromHash: true });
  if (m === 'hopf' && M.custom.length) refillCustom(M);
  return true;
}
addEventListener('hashchange', readHash); // replaceState never fires this, so it only runs for links/manual edits

// ---------- go ----------
resize();
if (!readHash()) setMode('hyper', { fromHash: true });
if (Q.bloom) enableBloom();
// Compile the line shaders off the main thread where the driver allows it (KHR_parallel_shader_compile),
// so the first frame isn't one long blocking task on slow phones.
const startLoop = () => { if (!raf && !document.hidden) { fpsT0 = performance.now(); raf = requestAnimationFrame(frame); } };
(renderer.compileAsync ? renderer.compileAsync(scene, camera) : Promise.resolve()).catch(() => {}).then(startLoop);
setTimeout(startLoop, 1500); // never wait on a driver that doesn't answer
reduceMQ.addEventListener?.('change', () => { autoOn = !reduceMQ.matches; });

window.__app = {
  modes, perf, Q, setMode, record, stopRecording, renderStill, startCinema, drawPicker,
  get mode() { return cur; }, get recording() { return !!rec; }, get cinema() { return !!cinema; },
  addFiber(b) { const M = modes.hopf; M.custom.push(b); refillCustom(M); },
  bloomOn: () => !!composer, disableBloom: () => { disableBloom(); resize(); },
  cineFrame(t) { CINE[cur](t, modes[cur]); applyMode(modes[cur], 0, performance.now()); if (composer) composer.render(); else renderer.render(scene, camera); },
};
} // main
