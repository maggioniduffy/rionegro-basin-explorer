import type { CustomLayerInterface, Map as MapLibreMap } from "maplibre-gl";
import { FLOW_COLOR_STOPS } from "./color";
import {
  FLOW_FADE_ZOOMS,
  FLOW_MIN_ZOOM,
  FLOW_PARTICLES,
  FLOW_TRAIL,
} from "./config";
import { buildTrack, type Track } from "./geometry";
import { buildNetwork, type FlowNetwork } from "./network";
import type { FlowNetPub } from "./net-pub-schema";
import {
  createNetParticles,
  createParticles,
  fillSegments as fillSpeedSegments,
  FLOW_VERTEX_FLOATS,
  hashSeed,
  mulberry32,
  resizeNetParticles,
  resizeParticles,
  stepNetParticles,
  stepParticles,
  type NetParticleState,
  type ParticleState,
  type ParticleTrail,
} from "./particles";
import type { FlowDensity, FlowSection } from "./schema";
import {
  createTrackParticles,
  fillTrackSegments,
  stepTrackParticles,
  type CentrelineTracks,
  type TrackColor,
  type TrackParticleState,
} from "./tracks";

export const FLOW_LAYER_ID = "flow-particles";
/** Insert before this layer: above reaches-*, below the dams and localities. */
export const FLOW_BEFORE_ID = "dam-walls";

/** Fixed simulation step used by controller.step (e2e), in seconds. */
const FRAME_S = 1 / 60;
/** Seconds over which a respawned particle fades in (matches fillSegments). */
const FADE_IN_S = 0.5;
/** Head dot diameter in CSS pixels. Provisional. */
const POINT_SIZE_PX = 3;

declare global {
  interface Window {
    /** E2E only (NEXT_PUBLIC_E2E=1): advances the flow simulation by n fixed frames. */
    __flowStep?: (n: number) => void;
  }
}

interface PlaybackController {
  setPlaying(playing: boolean): void;
  setSpeed(multiplier: number): void;
  /** Advances n fixed 1/60 s steps whether or not playing, then repaints (e2e). */
  step(frames: number): void;
  /** True while the layer asks the map for continuous repaints. */
  isAnimating(): boolean;
}

export interface FlowController extends PlaybackController {
  setDensity(density: FlowDensity): void;
  /**
   * Seeds the particles from the section id; null clears the layer. With a net they run on
   * its network (branches, reservoir drift); without one, or if the net seeds none, on the
   * section's track as in F1.
   */
  setSection(
    section: FlowSection | null,
    net?: FlowNetPub | null,
    minZoom?: number,
  ): void;
}

export interface TrackFlowController extends PlaybackController {
  /** Seeds a track scene. Pass null to clear it. */
  setTracks(
    scene: {
      tracks: CentrelineTracks;
      seed: number;
      colorAt: TrackColor;
    } | null,
  ): void;
}

export interface TrackFlowOptions {
  particleCount: number;
  /** Nonempty RGB palette, channels in [0, 1], evenly spaced over scalar values [0, 1]. */
  palette: readonly (readonly [number, number, number])[];
}

const VERTEX = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_opacity;
uniform float u_point_size;
uniform vec3 u_colors[5];
uniform float u_at[5];
in vec2 a_pos;
in float a_speed;
in float a_alpha;
out vec3 v_color;
out float v_alpha;

// Same piecewise-linear ramp as speedColor in color.ts.
vec3 ramp(float v) {
  float c = clamp(v, 0.0, 1.0);
  vec3 col = u_colors[4];
  for (int k = 0; k < 4; k++) {
    if (c <= u_at[k + 1]) {
      col = mix(u_colors[k], u_colors[k + 1], (c - u_at[k]) / (u_at[k + 1] - u_at[k]));
      break;
    }
  }
  return col;
}

void main() {
  gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
  gl_PointSize = u_point_size;
  v_color = ramp(a_speed);
  v_alpha = a_alpha * u_opacity;
}
`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform bool u_round;
in vec3 v_color;
in float v_alpha;
out vec4 outColor;

void main() {
  if (u_round && length(gl_PointCoord - vec2(0.5)) > 0.5) discard;
  outColor = vec4(v_color * v_alpha, v_alpha); // premultiplied
}
`;

function paletteVertex(size: number): string {
  return `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_opacity;
uniform float u_point_size;
uniform vec3 u_colors[${size}];
in vec2 a_pos;
in float a_speed;
in float a_alpha;
out vec3 v_color;
out float v_alpha;

void main() {
  gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
  gl_PointSize = u_point_size;
  float at = clamp(a_speed, 0.0, 1.0) * float(${size - 1});
  int lo = int(at);
  int hi = min(lo + 1, ${size - 1});
  v_color = mix(u_colors[lo], u_colors[hi], fract(at));
  v_alpha = a_alpha * u_opacity;
}
`;
}

function compile(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`flow layer shader: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vertex: string): WebGLProgram {
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`flow layer program: ${log}`);
  }
  return program;
}

/** u = a x translate(tx, ty, 0), column-major; only the last column changes. Float64 throughout. */
function translatedMatrix(
  a: ArrayLike<number>,
  tx: number,
  ty: number,
  out: Float64Array,
): void {
  for (let i = 0; i < 12; i++) out[i] = a[i]!;
  for (let r = 0; r < 4; r++)
    out[12 + r] = a[r]! * tx + a[4 + r]! * ty + a[12 + r]!;
}

interface GlState {
  program: WebGLProgram;
  particleCapacity: number;
  lineVao: WebGLVertexArrayObject;
  lineBuf: WebGLBuffer;
  pointVao: WebGLVertexArrayObject;
  pointBuf: WebGLBuffer;
  uMatrix: WebGLUniformLocation | null;
  uOpacity: WebGLUniformLocation | null;
  uPointSize: WebGLUniformLocation | null;
  uRound: WebGLUniformLocation | null;
  uColors: WebGLUniformLocation | null;
  uAt: WebGLUniformLocation | null;
}

export function createFlowLayer(): {
  layer: CustomLayerInterface;
  controller: FlowController;
};
export function createFlowLayer(options: TrackFlowOptions): {
  layer: CustomLayerInterface;
  controller: TrackFlowController;
};
export function createFlowLayer(options?: TrackFlowOptions): {
  layer: CustomLayerInterface;
  controller: FlowController | TrackFlowController;
} {
  if (options && options.palette.length === 0)
    throw new RangeError("Track palette must have at least one colour");
  // Keep the scalar attribute active even for a solid-colour palette.
  const palette =
    options?.palette.length === 1
      ? [options.palette[0]!, options.palette[0]!]
      : options?.palette;
  let particleCount = options?.particleCount ?? FLOW_PARTICLES;
  if (!Number.isSafeInteger(particleCount) || particleCount < 0)
    throw new RangeError("Particle count must be a nonnegative integer");
  let map: MapLibreMap | null = null;
  let glState: GlState | null = null;
  let track: Track | null = null;
  let network: FlowNetwork | null = null;
  // Mercator origin the particle positions are relative to (the track's, or the network's).
  let originX = 0;
  let originY = 0;
  let particles: ParticleTrail | null = null;
  let rng: (() => number) | null = null;
  let playing = false;
  let multiplier = 1;
  let animating = false;
  let lastT: number | null = null;
  let minZoom = FLOW_MIN_ZOOM;

  const allocateLineData = (count: number) =>
    new Float32Array(count * (FLOW_TRAIL - 1) * 2 * FLOW_VERTEX_FLOATS);
  let lineData = allocateLineData(particleCount);
  let pointData = new Float32Array(particleCount * FLOW_VERTEX_FLOATS);
  const matrix64 = new Float64Array(16);
  const matrix32 = new Float32Array(16);
  const colors = new Float32Array(
    palette
      ? palette.flat()
      : FLOW_COLOR_STOPS.flatMap((s) => {
          const n = parseInt(s.hex.slice(1), 16);
          return [
            ((n >> 16) & 255) / 255,
            ((n >> 8) & 255) / 255,
            (n & 255) / 255,
          ];
        }),
  );
  const stopAt = new Float32Array(FLOW_COLOR_STOPS.map((s) => s.at));
  const vertex = palette ? paletteVertex(palette.length) : VERTEX;
  const fillSegments: (state: ParticleTrail, data: Float32Array) => number =
    options
      ? (state, data) => fillTrackSegments(state as TrackParticleState, data)
      : fillSpeedSegments;

  const repaint = () => map?.triggerRepaint();

  const onVisibility = () => {
    lastT = null;
    if (!document.hidden && playing) repaint();
  };

  function advanceSection(dt: number) {
    if (!particles || !rng) return;
    if (network)
      stepNetParticles(
        particles as NetParticleState,
        network,
        dt,
        multiplier,
        rng,
      );
    else if (track)
      stepParticles(particles as ParticleState, track, dt, multiplier, rng);
  }

  const advance = options
    ? (dt: number) => {
        if (particles)
          stepTrackParticles(particles as TrackParticleState, dt, multiplier);
      }
    : advanceSection;

  const playback: PlaybackController = {
    setPlaying(value) {
      playing = value;
      lastT = null;
      if (value) repaint();
    },
    setSpeed(value) {
      multiplier = value;
    },
    step(frames) {
      for (let i = 0; i < frames; i++) advance(FRAME_S);
      repaint();
    },
    isAnimating: () => animating,
  };

  const trackController: TrackFlowController = {
    ...playback,
    setTracks(scene) {
      lastT = null;
      const trackParticles = scene
        ? createTrackParticles(
            scene.tracks,
            particleCount,
            scene.seed,
            scene.colorAt,
          )
        : null;
      particles = trackParticles?.count ? trackParticles : null;
      originX = scene?.tracks.originX ?? 0;
      originY = scene?.tracks.originY ?? 0;
      repaint();
    },
  };

  const sectionController: FlowController = {
    ...playback,
    setDensity(density) {
      const count = FLOW_PARTICLES * density;
      if (count === particleCount) return;
      particleCount = count;
      lineData = allocateLineData(count);
      pointData = new Float32Array(count * FLOW_VERTEX_FLOATS);
      if (particles && rng) {
        if (network)
          particles = resizeNetParticles(
            particles as NetParticleState,
            network,
            count,
            rng,
          );
        else if (track)
          particles = resizeParticles(
            particles as ParticleState,
            track,
            count,
            rng,
          );
      }
      repaint();
    },
    setSection(section, net, sectionMinZoom = FLOW_MIN_ZOOM) {
      minZoom = sectionMinZoom;
      lastT = null;
      network = null;
      if (!section) {
        track = null;
        particles = null;
        rng = null;
      } else {
        rng = mulberry32(hashSeed(section.id));
        let netParticles: NetParticleState | null = null;
        if (net) {
          const built = buildNetwork(net);
          netParticles = createNetParticles(built, particleCount, rng);
          if (netParticles.count > 0) {
            network = built;
            track = null;
            particles = netParticles;
            originX = built.originX;
            originY = built.originY;
          } else {
            // Nothing to seed on the net: the F1 track, with a fresh seed as in F1.
            netParticles = null;
            rng = mulberry32(hashSeed(section.id));
          }
        }
        if (!netParticles) {
          track = buildTrack(section);
          particles = createParticles(track, particleCount, rng);
          originX = track.originX;
          originY = track.originY;
        }
      }
      repaint();
    },
  };
  const controller = options ? trackController : sectionController;

  function bindAttribs(gl: WebGL2RenderingContext, program: WebGLProgram) {
    const stride = FLOW_VERTEX_FLOATS * 4;
    const pos = gl.getAttribLocation(program, "a_pos");
    const speed = gl.getAttribLocation(program, "a_speed");
    const alpha = gl.getAttribLocation(program, "a_alpha");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(speed);
    gl.vertexAttribPointer(speed, 1, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(alpha);
    gl.vertexAttribPointer(alpha, 1, gl.FLOAT, false, stride, 12);
  }

  function makeStream(
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
    bytes: number,
  ) {
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
    bindAttribs(gl, program);
    gl.bindVertexArray(null);
    return { vao, buf };
  }

  const layer: CustomLayerInterface = {
    id: FLOW_LAYER_ID,
    type: "custom",
    renderingMode: "2d",

    onAdd(m, gl) {
      map = m;
      const program = link(gl, vertex);
      const lines = makeStream(gl, program, lineData.byteLength);
      const points = makeStream(gl, program, pointData.byteLength);
      glState = {
        program,
        particleCapacity: particleCount,
        lineVao: lines.vao,
        lineBuf: lines.buf,
        pointVao: points.vao,
        pointBuf: points.buf,
        uMatrix: gl.getUniformLocation(program, "u_matrix"),
        uOpacity: gl.getUniformLocation(program, "u_opacity"),
        uPointSize: gl.getUniformLocation(program, "u_point_size"),
        uRound: gl.getUniformLocation(program, "u_round"),
        uColors: gl.getUniformLocation(program, "u_colors"),
        uAt: gl.getUniformLocation(program, "u_at"),
      };
      document.addEventListener("visibilitychange", onVisibility);
      if (process.env.NEXT_PUBLIC_E2E === "1")
        window.__flowStep = (n) => controller.step(n);
    },

    onRemove(_m, gl) {
      document.removeEventListener("visibilitychange", onVisibility);
      if (process.env.NEXT_PUBLIC_E2E === "1") delete window.__flowStep;
      if (glState) {
        gl.deleteProgram(glState.program);
        gl.deleteVertexArray(glState.lineVao);
        gl.deleteVertexArray(glState.pointVao);
        gl.deleteBuffer(glState.lineBuf);
        gl.deleteBuffer(glState.pointBuf);
        glState = null;
      }
      animating = false;
      map = null;
    },

    render(gl, options) {
      const g = glState;
      if (!g || !map) return;
      const now = performance.now();
      const dt = lastT === null ? 0 : (now - lastT) / 1000;
      lastT = now;

      const opacity = Math.min(
        1,
        Math.max(
          0,
          (map.getZoom() - (minZoom - FLOW_FADE_ZOOMS)) / FLOW_FADE_ZOOMS,
        ),
      );
      // Animate only with a section, while it is visible and on screen, so a paused,
      // empty or zoomed-out map idles.
      animating =
        playing && particles !== null && opacity > 0 && !document.hidden;
      if (animating) advance(dt);
      if (!particles || opacity <= 0) return;

      if (g.particleCapacity !== particleCount) {
        // Replace the storage on the existing buffers and keep their VAO bindings.
        gl.bindBuffer(gl.ARRAY_BUFFER, g.lineBuf);
        gl.bufferData(gl.ARRAY_BUFFER, lineData.byteLength, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, g.pointBuf);
        gl.bufferData(gl.ARRAY_BUFFER, pointData.byteLength, gl.DYNAMIC_DRAW);
        g.particleCapacity = particleCount;
      }

      // Positions are relative to the track origin (float32); the origin is added in float64.
      translatedMatrix(
        options.defaultProjectionData.mainMatrix,
        originX,
        originY,
        matrix64,
      );
      matrix32.set(matrix64);

      const lineVerts = fillSegments(particles, lineData);
      const slot = particles.head;
      let w = 0;
      for (let p = 0; p < particles.count; p++) {
        const o = (p * FLOW_TRAIL + slot) * 2;
        pointData[w++] = particles.trail[o]!;
        pointData[w++] = particles.trail[o + 1]!;
        pointData[w++] = particles.v[p]!;
        pointData[w++] = Math.min(1, particles.age[p]! / FADE_IN_S);
      }

      gl.useProgram(g.program);
      gl.uniformMatrix4fv(g.uMatrix, false, matrix32);
      gl.uniform1f(g.uOpacity, opacity);
      gl.uniform3fv(g.uColors, colors);
      gl.uniform1fv(g.uAt, stopAt);
      // Depth state is not ours; the particles sit on top of the map layers drawn before.
      gl.disable(gl.DEPTH_TEST);

      gl.uniform1f(g.uPointSize, 1);
      gl.uniform1i(g.uRound, 0);
      gl.bindVertexArray(g.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.lineBuf);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        lineData,
        0,
        lineVerts * FLOW_VERTEX_FLOATS,
      );
      gl.drawArrays(gl.LINES, 0, lineVerts);

      gl.uniform1f(
        g.uPointSize,
        POINT_SIZE_PX * (window.devicePixelRatio || 1),
      );
      gl.uniform1i(g.uRound, 1);
      gl.bindVertexArray(g.pointVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.pointBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, pointData);
      gl.drawArrays(gl.POINTS, 0, particles.count);
      gl.bindVertexArray(null);

      if (animating) map.triggerRepaint();
    },
  };

  return { layer, controller };
}
