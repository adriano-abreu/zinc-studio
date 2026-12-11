import type { SilkLook } from './types';

/** Ready-made colour sets for the silk background: base, middle and highlight. */
export const SILK_PALETTES: { label: string; colors: [string, string, string] }[] = [
  { label: 'Noite', colors: ['#0a0f2e', '#3b5bff', '#ffd6a8'] },
  { label: 'Neon', colors: ['#12021f', '#c026d3', '#22d3ee'] },
  { label: 'Floresta', colors: ['#03140f', '#0f9d6b', '#d9ff6b'] },
  { label: 'Brasa', colors: ['#1a0a05', '#e2531f', '#ffe3b3'] },
  { label: 'Grafite', colors: ['#0b0b0d', '#5a5f6e', '#f1f1ee'] },
  { label: 'Coral', colors: ['#06121f', '#0e7490', '#fda4af'] },
];

export const DEFAULT_SILK: SilkLook = { colors: SILK_PALETTES[0].colors, scale: 1.4, speed: 0.6, seed: 3.7 };

/** A CSS stand-in for the swatches, which cannot each run the shader. */
export const silkCss = ([a, b, c]: readonly string[]) =>
  `radial-gradient(90% 70% at 70% 30%, ${c} 0%, transparent 55%), radial-gradient(120% 90% at 25% 80%, ${b} 0%, transparent 65%), ${a}`;

const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';

// Domain-warped fbm ("silk"): two layers of warping, colour bands along the folds, a vignette and grain.
const FRAG = `precision highp float;
uniform vec2 res; uniform float t; uniform float scale; uniform float seed;
uniform vec3 c1; uniform vec3 c2; uniform vec3 c3;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21) + seed); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int k = 0; k < 6; k++) { v += a * noise(p); p = r * p * 2.02 + 0.13; a *= 0.5; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / res.y; vec2 p = uv * scale * 2.0;
  vec2 q = vec2(fbm(p + 0.07 * t), fbm(p + vec2(5.2, 1.3) - 0.05 * t));
  vec2 r = vec2(fbm(p + 3.5 * q + vec2(1.7, 9.2) + 0.11 * t), fbm(p + 3.5 * q + vec2(8.3, 2.8) - 0.09 * t));
  float f = fbm(p + 3.0 * r);
  vec3 col = mix(c1, c2, smoothstep(0.15, 0.75, f));
  col = mix(col, c3, smoothstep(0.55, 1.0, f * f + 0.6 * length(q) * r.x));
  float bands = abs(fract(f * 9.0) - 0.5); col += (c3 - col) * 0.12 * smoothstep(0.06, 0.0, bands);
  vec2 c = gl_FragCoord.xy / res - 0.5; col *= 1.0 - 0.55 * dot(c, c);
  col += (hash(gl_FragCoord.xy + t) - 0.5) * 0.035;
  gl_FragColor = vec4(col, 1.0);
}`;

type Silk = { gl: WebGLRenderingContext; uniforms: Record<string, WebGLUniformLocation | null> };

// One WebGL context for the whole renderer: the preview and the export draw into it in turn.
let silk: Silk | null | undefined;

function setup(): Silk | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false, alpha: false });
  if (!gl) return null;
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uniforms = Object.fromEntries(['res', 't', 'scale', 'seed', 'c1', 'c2', 'c3'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  canvas.addEventListener('webglcontextlost', () => (silk = undefined));
  return { gl, uniforms };
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

/**
 * Paint the silk background at `time` (seconds of the edited video) into a W×H canvas.
 * Returns null when WebGL is unavailable, so the caller can fall back to a flat colour.
 */
export function renderSilk(W: number, H: number, look: SilkLook, time: number): HTMLCanvasElement | null {
  if (silk === undefined) {
    try {
      silk = setup();
    } catch (err) {
      console.error('silk background', err);
      silk = null;
    }
  }
  if (!silk) return null;
  const { gl, uniforms: u } = silk;
  const canvas = gl.canvas as HTMLCanvasElement;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  gl.viewport(0, 0, W, H);
  gl.uniform2f(u.res, W, H);
  gl.uniform1f(u.t, time * look.speed);
  gl.uniform1f(u.scale, look.scale);
  gl.uniform1f(u.seed, look.seed);
  gl.uniform3fv(u.c1, rgb(look.colors[0]));
  gl.uniform3fv(u.c2, rgb(look.colors[1]));
  gl.uniform3fv(u.c3, rgb(look.colors[2]));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return canvas;
}
