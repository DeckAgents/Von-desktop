import { useEffect, useRef } from "react";

import { useTheme } from "../../hooks/useTheme";

const VERT_SRC = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

// Single-pass analytical smoked-glass & optical-prism shader (zero raymarch loops).
const FRAG_SRC = `
  precision mediump float;

  varying vec2 vUv;
  uniform vec2 uRes;
  uniform float uTime;
  uniform float uTheme; // 0.0 = dark obsidian, 1.0 = light studio stone

  mat2 rot(float a) {
    float s = sin(a), c = cos(a);
    return mat2(c, -s, s, c);
  }

  void evalRibbon(
    vec2 p, vec2 center, vec2 radii, float thick, float angle, float t, float phase,
    out float mask, out float outerSoft, out float u, out float edge, out float razor,
    out float glintA, out float glintB, out float sweep, out float edgeCool, out float edgeWarm
  ) {
    vec2 q = (p - center) * rot(angle);
    q.x += sin(q.y * 2.1 + t * 0.65 + phase) * 0.09;
    q.y += cos(q.x * 1.9 - t * 0.52 + phase) * 0.07;

    vec2 k = q / radii;
    float r = length(k);
    float d = abs(r - 1.0) * min(radii.x, radii.y);

    float ang = atan(q.y, q.x);
    float localW = thick * (0.68 + 0.42 * (0.5 + 0.5 * sin(ang * 2.0 + t * 0.72 + phase)));

    mask = 1.0 - smoothstep(localW - 0.012, localW + 0.016, d);
    outerSoft = exp(-max(d - localW, 0.0) * 16.0);

    u = clamp(d / max(localW, 0.001), 0.0001, 1.0);
    edge = pow(u, 2.6);
    razor = pow(u, 7.0);

    glintA = pow(max(0.0001, 0.5 + 0.5 * cos(ang - t * 0.48 - phase)), 4.0);
    glintB = pow(max(0.0001, 0.5 + 0.5 * cos(ang + 2.35 + t * 0.34 - phase)), 6.0);
    sweep = 0.22 + 0.78 * glintA + 0.55 * glintB;

    float signSide = sign(r - 1.0);
    float shift = 0.032 + 0.024 * sin(ang * 3.0 - t * 0.55);
    edgeCool = smoothstep(localW * 0.42, localW * 0.98, d + signSide * shift * 0.85) * mask;
    edgeWarm = smoothstep(localW * 0.42, localW * 0.98, d - signSide * shift * 0.85) * mask;
  }

  vec3 darkRibbon(vec2 p, vec2 center, vec2 radii, float thick, float angle, float t, float phase) {
    float mask, outerSoft, u, edge, razor, glintA, glintB, sweep, edgeCool, edgeWarm;
    evalRibbon(p, center, radii, thick, angle, t, phase, mask, outerSoft, u, edge, razor, glintA, glintB, sweep, edgeCool, edgeWarm);

    float darkSweep = 0.06 + 0.56 * glintA + 0.38 * glintB;

    vec3 obsidian = vec3(0.022, 0.024, 0.028);
    vec3 silver = vec3(0.56, 0.60, 0.66);
    vec3 steelBlue = vec3(0.24, 0.44, 0.64);
    vec3 bronze = vec3(0.58, 0.41, 0.22);

    vec3 col = obsidian * (0.35 + 0.65 * darkSweep) * mask;
    col += silver * (edge * 0.14 + razor * 0.44) * darkSweep * mask;
    col += steelBlue * edgeCool * glintA * 0.36;
    col += bronze * edgeWarm * (glintB * 0.40 + glintA * 0.14);
    col += mix(silver, steelBlue, 0.45) * (outerSoft * 0.06) * (0.2 + 0.8 * glintA);
    return col;
  }

  vec3 compositeLightRibbon(vec3 bg, vec2 p, vec2 center, vec2 radii, float thick, float angle, float t, float phase) {
    float mask, outerSoft, u, edge, razor, glintA, glintB, sweep, edgeCool, edgeWarm;
    evalRibbon(p, center, radii, thick, angle, t, phase, mask, outerSoft, u, edge, razor, glintA, glintB, sweep, edgeCool, edgeWarm);

    float shadow = outerSoft * (1.0 - mask) * 0.20;
    bg = mix(bg, vec3(0.46, 0.50, 0.58), shadow);

    float lit = clamp(sweep * 0.72, 0.0, 1.0);
    vec3 faceCol = mix(vec3(0.71, 0.74, 0.79), vec3(0.97, 0.975, 0.985), lit);
    faceCol = mix(faceCol, vec3(0.64, 0.67, 0.73), smoothstep(0.0, 0.62, u) * 0.26 * (1.0 - lit * 0.6));
    float bevelLine = smoothstep(0.72, 0.97, u) * mask;
    faceCol = mix(faceCol, vec3(0.46, 0.50, 0.57), bevelLine * 0.56);
    faceCol = mix(faceCol, vec3(0.40, 0.65, 0.88), edgeCool * (0.28 + glintA * 0.42));
    faceCol = mix(faceCol, vec3(0.86, 0.66, 0.40), edgeWarm * (0.24 + glintB * 0.42 + glintA * 0.14));
    faceCol = mix(faceCol, vec3(1.0), razor * (0.55 + 0.45 * lit));

    float alpha = mask * (0.76 + 0.18 * edge + 0.06 * lit);
    return mix(bg, faceCol, clamp(alpha, 0.0, 0.96));
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * uRes.xy) / min(uRes.x, uRes.y);
    vec2 p = uv;
    float t = uTime * 0.38;
    float L = clamp(uTheme, 0.0, 1.0);

    float lift = exp(-dot(uv * vec2(0.85, 1.0), uv * vec2(0.85, 1.0)) * 1.45);

    vec2 c1 = vec2(-0.18 + sin(t * 0.35) * 0.08, 0.04 + cos(t * 0.28) * 0.06);
    vec2 r1 = vec2(0.92, 0.64);
    float a1 = -0.38 + sin(t * 0.22) * 0.28;

    vec2 c2 = vec2(0.24 + cos(t * 0.31) * 0.09, -0.10 + sin(t * 0.25) * 0.07);
    vec2 r2 = vec2(0.84, 0.56);
    float a2 = 0.62 - t * 0.14;

    vec2 c3 = vec2(-0.04 + sin(t * 0.24) * 0.06, 0.20 + cos(t * 0.29) * 0.05);
    vec2 r3 = vec2(1.12, 0.72);
    float a3 = 0.18 + sin(t * 0.19) * 0.24;

    vec3 darkFinal = vec3(0.0);
    if (L < 0.999) {
      vec3 dCol = vec3(0.008, 0.008, 0.010) + vec3(0.012, 0.014, 0.018) * lift;
      dCol += darkRibbon(p, c1, r1, 0.165, a1, t, 0.0);
      dCol += darkRibbon(p, c2, r2, 0.125, a2, t * 0.92, 2.1);
      dCol += darkRibbon(p, c3, r3, 0.085, a3, t * 0.78, 4.2);
      darkFinal = clamp(dCol / (dCol + 1.0) * 1.08, 0.0, 1.0);
    }

    vec3 lightFinal = vec3(0.0);
    if (L > 0.001) {
      vec3 lCol = vec3(0.835, 0.846, 0.865) + vec3(0.045, 0.046, 0.048) * lift;
      lCol = compositeLightRibbon(lCol, p, c3, r3, 0.085, a3, t * 0.78, 4.2);
      lCol = compositeLightRibbon(lCol, p, c2, r2, 0.125, a2, t * 0.92, 2.1);
      lCol = compositeLightRibbon(lCol, p, c1, r1, 0.165, a1, t, 0.0);
      lightFinal = clamp(lCol, 0.0, 1.0);
    }

    vec3 col = mix(darkFinal, lightFinal, L);
    col += (hash(gl_FragCoord.xy) - 0.5) * mix(0.008, 0.004, L);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function LiquidGlassBackground() {
  const { resolvedTheme } = useTheme();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetThemeRef = useRef(resolvedTheme === "light" ? 1 : 0);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- pushes the latest resolved theme value into the running WebGL render loop without restarting it.
  useEffect(() => {
    targetThemeRef.current = resolvedTheme === "light" ? 1 : 0;
  }, [resolvedTheme]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- initializes and cleans up the live WebGL shader canvas for the auth/onboarding stage.
  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;

    const gl =
      canvas.getContext("webgl", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      }) ?? (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);

    if (!gl) {
      stage.classList.add("no-webgl");
      return;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      stage.classList.add("no-webgl");
      return;
    }

    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      stage.classList.add("no-webgl");
      return;
    }

    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      stage.classList.add("no-webgl");
      return;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(prog, "aPos");
    const uRes = gl.getUniformLocation(prog, "uRes");
    const uTime = gl.getUniformLocation(prog, "uTime");
    const uTheme = gl.getUniformLocation(prog, "uTheme");

    // oxlint-disable-next-line react/hooks -- WebGLRenderingContext.useProgram is not a React hook.
    gl.useProgram(prog);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const reducedMotion = () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let curTheme = targetThemeRef.current;
    let width = 1;
    let height = 1;
    let rafId: number | null = null;
    const start = performance.now() - 2800;

    const resize = () => {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const scale = Math.min(1, 1280 / vw);
      width = Math.max(1, Math.round(vw * scale));
      height = Math.max(1, Math.round(vh * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
    };

    const drawFrame = (now: number) => {
      const t = (now - start) * 0.001;
      const target = targetThemeRef.current;
      curTheme += (target - curTheme) * 0.075;
      if (Math.abs(target - curTheme) < 0.001 || reducedMotion()) {
        curTheme = target;
      }
      gl.uniform2f(uRes, width, height);
      gl.uniform1f(uTime, t);
      gl.uniform1f(uTheme, curTheme);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    const frame = (now: number) => {
      drawFrame(now);
      if (!reducedMotion()) {
        rafId = requestAnimationFrame(frame);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else if (!reducedMotion() && rafId === null) {
        rafId = requestAnimationFrame(frame);
      }
    };

    resize();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", handleVisibility);
    frame(performance.now());

    // Keep reduced-motion canvas in sync if theme toggles while animation loop is idle.
    const reducedThemePoll = reducedMotion()
      ? window.setInterval(() => {
          if (Math.abs(targetThemeRef.current - curTheme) > 0.001) {
            drawFrame(performance.now());
          }
        }, 120)
      : null;

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (reducedThemePoll !== null) window.clearInterval(reducedThemePoll);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", handleVisibility);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  return (
    <div ref={stageRef} className="von-bg-stage" aria-hidden="true">
      <canvas ref={canvasRef} className="von-hero-canvas" />
      <div className="von-hero-fallback" />
      <div className="von-bg-vignette" />
    </div>
  );
}
