/**
 * Port of OpenCode's analytic unit-mass damped-harmonic spring solver
 * (`packages/ui/src/motion/spring.ts` + `packages/desktop/crates/opencode-ui/src/roll.rs`
 * + `packages/desktop/crates/session-view/src/disclosure.rs`).
 */

export interface SpringSpec {
  /** Period-equivalent duration in seconds (SwiftUI / Motion.dev convention). */
  readonly duration: number;
  /** Nonnegative bounce factor in [0, 1). 0 = critically damped, zero overshoot. */
  readonly bounce: number;
}

/** Exact OpenCode motion grammar constants. */
export const OC_SPRINGS = {
  /** Vertical roll for drums, headings, and odometer wheels (Motion visualDuration: 0.30, bounce: 0). */
  ROLL: { duration: 0.36, bounce: 0.0 } as SpringSpec,
  /** Width glide lead (0.78× of ROLL so width opens before vertical roll lands). */
  SLIDE_WIDTH: { duration: 0.28, bounce: 0.0 } as SpringSpec,
  /** Tool group & disclosure height fold (150–200ms ease-out, zero bounce). */
  FOLD: { duration: 0.2, bounce: 0.0 } as SpringSpec,
  /** Row growth spring for streaming messages and blocks (`knobs.rs:62`). */
  ROW_GROWTH: { duration: 0.32, bounce: 0.0 } as SpringSpec,
  /** Turn tail handoff spring (`knobs.rs:64`). */
  ACTIONS_TAIL: { duration: 0.34, bounce: 0.0 } as SpringSpec,
  /** Toast card enter/exit springs (`opencode-ui/src/toast/view.rs:29-31`). */
  TOAST_IN: { duration: 0.3, bounce: 0.0 } as SpringSpec,
  TOAST_OUT: { duration: 0.25, bounce: 0.0 } as SpringSpec,
  /** Expanding thought body opacity fade-in. */
  THOUGHT_FADE: { duration: 0.12, bounce: 0.0 } as SpringSpec,
  /** Copy checkmark scale pop (0.7 -> 1.0). */
  COPY_TICK: { duration: 0.15, bounce: 0.0 } as SpringSpec,
} as const;

export const OC_TIMING = {
  /** Vertical feather pad for word drums (8px general, 6px inside 28px triggers). */
  WORD_PAD: 8,
  TRIGGER_PAD_Y: 6,
  /** Trailing horizontal linear ramp width (12px general, 6px before disclosure arrow). */
  EDGE_X: 12,
  CHEVRON_EDGE_X: 6,
  /** Stagger when a heading enters alongside Working -> Thinking. */
  HEADING_STAGGER_MS: 30,
  /** Entrance hold before a newly inserted clause uncovers (`roll.rs:34`). */
  ENTER_HOLD_MS: 70,
  /** Separator crossfade duration (`roll.rs:40`). */
  SEPARATOR_SWAP_MS: 120,
  /** InlineSwap word cross-dissolve timings (ms). */
  INLINE_SWAP_OUT_MS: 80,
  INLINE_SWAP_IN_HOLD_MS: 65,
  INLINE_SWAP_IN_MS: 160,
  INLINE_SUFFIX_IN_MS: 180,
  /** Turn-end status -> footer handoff (ms). Total = 230ms. */
  HANDOFF_OUT_MS: 90,
  HANDOFF_DELAY_MS: 90,
  HANDOFF_IN_MS: 140,
  HANDOFF_THOUGHT_OUT_MS: 140,
  /** Status anti-flap steadiness (ms). */
  STATUS_SETTLE_MS: 250,
  STATUS_DWELL_MS: 500,
  /** Shimmer sweep geometry & constant velocity. */
  SHIMMER_SPEED_PX_S: 145,
  SHIMMER_WAITING_SPEED_PX_S: 190,
  SHIMMER_BAND_PX: 140,
  SHIMMER_INTENSITY: 0.85,
  /** Fold moving edge feather (px) and max pinned-end sweep travel (px). */
  FOLD_FEATHER_PX: 24,
  FOLD_TRAVEL_CAP_PX: 1000,
  /** Copy tick display duration (ms) and initial scale. */
  COPY_SHOW_MS: 2000,
  COPY_FROM_SCALE: 0.7,
  /** Adaptive Drip streaming pacing constants (seconds / bytes). */
  DRIP_DRAIN_S: 0.09,
  DRIP_STALL_SNAP_S: 0.25,
  DRIP_TABLE_HOLD_S: 0.18,
  DRIP_MAX_STREAM_DT_S: 0.14,
  DRIP_MAX_BOUNDARY_WAIT_S: 0.12,
  /** OpenCode default per-word ink fade duration (`experiments.rs:17`). */
  DRIP_WORD_FADE_S: 0.18,
  /** Vertical bottom edge feather height while streaming (`experiments.rs:12`). */
  STREAM_FEATHER_PX: 14,
  /** Timeline fade distance above the composer (`knobs.rs:52`). */
  COMPOSER_FADE_PX: 20,
  /** Initial length above which a freshly mounted stream opens at end without re-dripping (`drip.rs:191`). */
  DRIP_SEED_MAX_LEN: 256,
  /** Incomplete table row byte threshold before releasing early (`snap.rs:32`). */
  DRIP_TABLE_LONG_ROW_BYTES: 280,
  /** Message arrival glow curve constants (`knobs.rs:56-60`). */
  GLOW_RISE_S: 0.07,
  GLOW_DECAY_S: 0.11,
  GLOW_TAIL_S: 0.2,
  GLOW_FADE_S: 0.7,
  GLOW_LENGTH_S: 0.9,
  /** Session revert timeout & doubt window (`opencode-runtime/src/machines/rewind.rs`). */
  REVERT_TIMEOUT_MS: 30_000,
  REVERT_DOUBT_MS: 60_000,
  /** Von's subtle hover-actions fade duration (ms). */
  HOVER_ACTIONS_FADE_MS: 120,
  /** Soft Radar spinner loop duration (seconds). */
  RADAR_LOOP_S: 1.8,
} as const;

/** Exact port of OpenCode's arrival glow envelope (`session-view/src/knobs.rs:331-342`). */
export function ocGlowIntensity(t: number): number {
  const rise = OC_TIMING.GLOW_RISE_S;
  const fade = OC_TIMING.GLOW_FADE_S;
  const end = OC_TIMING.GLOW_LENGTH_S;
  if (t <= 0 || t >= end) return 0;
  let g: number;
  if (t < rise) {
    const rem = 1 - Math.max(0, t) / rise;
    g = 1 - rem * rem * rem;
  } else {
    const d = t - rise;
    g =
      0.78 * Math.pow(0.5, d / OC_TIMING.GLOW_DECAY_S) +
      0.22 * Math.pow(0.5, d / OC_TIMING.GLOW_TAIL_S);
  }
  const out = Math.min(1, Math.max(0, (t - fade) / Math.max(end - fade, 1e-3)));
  return g * (1 - out * out * (3 - 2 * out));
}

/** Exact CSS cubic-bezier curves matching OpenCode's easing grammar. */
export const OC_EASING = {
  EASE_OUT: "cubic-bezier(0.22, 1, 0.36, 1)",
  EXIT: "cubic-bezier(0.4, 0, 1, 1)",
  /** Approximates critically damped spring motion for compositor CSS transitions. */
  SPRING_CRIT: "cubic-bezier(0.2, 0.9, 0.25, 1)",
  FOLD_OUT: "cubic-bezier(0.25, 1, 0.5, 1)",
  TRIANGLE: "cubic-bezier(0.25, 0.1, 0.25, 1)",
} as const;

/** Analytic damped-harmonic unit-mass spring (exact step solution). */
export class OcSpring {
  value: number;
  target: number;
  velocity = 0;
  readonly omega: number;
  readonly zeta: number;

  constructor(value: number, spec: SpringSpec) {
    this.value = value;
    this.target = value;
    this.omega = (2 * Math.PI) / Math.max(spec.duration, (2 * Math.PI) / 240);
    this.zeta = Math.min(2, Math.max(0, 1 - spec.bounce));
  }

  set(target: number, velocity?: number): this {
    this.target = target;
    if (velocity !== undefined) this.velocity = velocity;
    return this;
  }

  snap(value: number): this {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    return this;
  }

  step(dt: number): number {
    const x0 = this.value - this.target;
    const v0 = this.velocity;
    if (x0 === 0 && v0 === 0) return this.target;
    const t = Math.min(0.1, Math.max(0, dt));
    if (t === 0) return this.value;

    const w = this.omega;
    const z = this.zeta;
    const zw = z * w;
    const e = Math.exp(-zw * t);

    let x: number;
    let v: number;

    if (Math.abs(z - 1) < 1e-6) {
      // Critically damped (OpenCode default: bounce = 0).
      const c1 = x0;
      const c2 = v0 + w * x0;
      x = e * (c1 + c2 * t);
      v = e * (c2 - w * (c1 + c2 * t));
    } else if (z < 1) {
      const wd = w * Math.sqrt(1 - z * z);
      const wdt = wd * t;
      const cos = Math.cos(wdt);
      const sin = Math.sin(wdt);
      const c2 = (v0 + zw * x0) / wd;
      x = e * (x0 * cos + c2 * sin);
      v = e * ((c2 * wd - x0 * zw) * cos - (x0 * wd + c2 * zw) * sin);
    } else {
      const wd = w * Math.sqrt(z * z - 1);
      const wdt = wd * t;
      const cosh = Math.cosh(wdt);
      const sinh = Math.sinh(wdt);
      const c2 = (v0 + zw * x0) / wd;
      x = e * (x0 * cosh + c2 * sinh);
      v = e * ((c2 * wd - x0 * zw) * cosh + (x0 * wd - c2 * zw) * sinh);
    }

    this.value = this.target + x;
    this.velocity = v;
    if (Math.abs(x) < 0.001 && Math.abs(v) < 0.01) {
      this.value = this.target;
      this.velocity = 0;
    }
    return this.value;
  }

  get settled(): boolean {
    return this.value === this.target && this.velocity === 0;
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Shared bounded LRU slot cache for animations surviving virtualized list recycling. */
export class OcSlotStore<T> {
  private readonly map = new Map<string, T>();
  private readonly maxEntries: number;

  constructor(maxEntries = 512) {
    this.maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.map.set(key, value);
    }
    return value;
  }

  set(key: string, value: T): void {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.maxEntries) {
      const evictCount = Math.floor(this.maxEntries * 0.25);
      let i = 0;
      for (const oldest of this.map.keys()) {
        this.map.delete(oldest);
        if (++i >= evictCount) break;
      }
    }
  }

  delete(key: string): void {
    this.map.delete(key);
  }
}
