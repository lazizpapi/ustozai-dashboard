"use client";

import { useEffect, useId, useRef } from "react";

import type { AIState } from "@/components/smoothui/ai-core";

/*
 * The analyst's face: a soft cube with two eyes on the surface of a sphere.
 *
 * Adapted from Bencho's "Eye tracker" block (https://bencho.dev/blocks/eye-tracker,
 * MIT, by Bencho). Kept: the eyes are points on a turning sphere, so the one
 * heading for the rim shrinks and narrows, which is what makes a flat shape
 * read as round; one spring drives the turn; drawing goes straight to the DOM
 * each frame, never through React state. Dropped: the other body shapes and
 * the morph between them, the joke speech bubble (a click here opens the chat,
 * which the caller owns), and the fixed 200px frame, which would sit invisibly
 * over the page corner and swallow clicks.
 *
 * Added: the face takes the same AIState as the orb it replaces, because in
 * the chat dock the face is the status light. It follows the pointer while
 * idle, looks down at the text box while you type, glances about while it
 * works, smiles when an answer lands and droops when one fails.
 */

const R = 50; // the sphere's radius in the 100-unit viewBox
const CUBE =
  "M30 6 H70 A24 24 0 0 1 94 30 V70 A24 24 0 0 1 70 94 H30 A24 24 0 0 1 6 70 V30 A24 24 0 0 1 30 6 Z";
const EYE = { w: 9, h: 15, r: 4.5 }; // Bencho's "Slant" eyes
const GAP = 0.19; // half the gap between the eyes, as a fraction of the radius
const TILT = 64; // how far a diagonal look leans the pair, in degrees at the rim
/** Pointer distance, in px, at which the turn reaches most of its range. */
const REACH = 320;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Where each state looks, as a spot on the ball (fractions of the radius). */
function restingAim(state: AIState): { x: number; y: number } {
  if (state === "listening") return { x: 0, y: 0.55 };
  if (state === "error") return { x: 0, y: 0.45 };
  return { x: 0, y: 0 };
}

export interface EyeTrackerProps {
  /** Rendered size of the cube, in px. */
  size?: number;
  state?: AIState;
  /** Follow the pointer while idle. Off where several faces share a screen. */
  gaze?: boolean;
}

export function EyeTracker({ size = 38, state = "idle", gaze = true }: EyeTrackerProps) {
  const svg = useRef<SVGSVGElement>(null);
  const eyes = useRef<(SVGGElement | null)[]>([]);
  const stateNow = useRef(state);
  const gazeNow = useRef(gaze);
  // The drawing loop reads these, so it never restarts when they change.
  useEffect(() => {
    stateNow.current = state;
    gazeNow.current = gaze;
  }, [state, gaze]);

  // A small face needs bigger eyes to read at all.
  const scale = size < 30 ? 1.35 : 1.15;
  const eye = { w: EYE.w * scale, h: EYE.h * scale, r: EYE.r * scale };
  const clip = `eye-tracker-${useId().replace(/:/g, "")}`;

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const t = { x: 0, y: 0, vx: 0, vy: 0 };
    const pointer = { x: 0, y: 0, inside: false };
    let glance = { x: 0, y: 0, until: 0 };
    let raf = 0;
    let prev = 0;
    let blink = 0;
    let nextBlink = performance.now() + 2200;
    let seen = true;

    const target = (now: number): { x: number; y: number } => {
      const current = stateNow.current;
      if (current === "thinking" || current === "streaming") {
        // Working: a quick look somewhere, held briefly, then another.
        if (now > glance.until) {
          const a = Math.random() * Math.PI * 2;
          const far = 0.4 + Math.random() * 0.3;
          glance = { x: Math.cos(a) * far, y: Math.sin(a) * far, until: now + 550 };
        }
        return glance;
      }
      if (current !== "idle" || !gazeNow.current || !pointer.inside) return restingAim(current);
      const r = el.getBoundingClientRect();
      const dx = pointer.x - (r.left + r.width / 2);
      const dy = pointer.y - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      // Capped below the rim so both eyes stay on the cube at small sizes.
      const far = Math.tanh(d / REACH) * 0.65;
      return { x: (dx / d) * far, y: (dy / d) * far };
    };

    const draw = (now: number) => {
      const current = stateNow.current;
      let lid = 1;
      if (current === "done") {
        lid = 0.4; // a squint that reads as a smile
      } else if (current === "error") {
        lid = 0.6;
      } else {
        if (now > nextBlink) {
          blink = now;
          nextBlink = now + 2600 + Math.random() * 3200;
        }
        const since = now - blink;
        if (since < 160) lid = 1 - 0.9 * Math.sin((since / 160) * Math.PI);
      }

      const as = (v: number) => Math.asin(clamp(v, -0.92, 0.92));
      const yaw = as(t.x);
      const pitch = -as(t.y);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const lean = TILT * t.x * t.y;
      const g0 = GAP * Math.max(1, scale * 0.8);

      [-g0, g0].forEach((x0, i) => {
        const g = eyes.current[i];
        const rect = g?.firstElementChild as SVGRectElement | null | undefined;
        if (!g || !rect) return;
        // The eye as a point on the unit sphere, turned with the ball.
        const z0 = Math.sqrt(1 - x0 * x0);
        const x1 = x0 * cy + z0 * sy;
        const z1 = -x0 * sy + z0 * cy;
        const y2 = -z1 * sp;
        const z2 = z1 * cp;
        // The eye nearer the rim is further away: smaller, and narrower still.
        const near = clamp(z2, 0, 1);
        const k = 0.45 + 0.55 * near;
        const w = eye.w * k * (0.7 + 0.3 * near);
        const h = Math.max(0.6, eye.h * k * lid);
        rect.setAttribute("x", (-w / 2).toFixed(2));
        rect.setAttribute("y", (-h / 2).toFixed(2));
        rect.setAttribute("width", w.toFixed(2));
        rect.setAttribute("height", h.toFixed(2));
        rect.setAttribute("rx", Math.min(eye.r, w / 2, h / 2).toFixed(2));
        // A failed answer droops the outer corners.
        const droop = current === "error" ? (i === 0 ? -18 : 18) : 0;
        g.setAttribute(
          "transform",
          `translate(${(50 + x1 * R).toFixed(2)} ${(50 + y2 * R).toFixed(2)}) rotate(${(lean + droop).toFixed(2)})`,
        );
        g.style.opacity = z2 < 0.05 ? "0" : "1";
      });
    };

    const tick = (now: number) => {
      if (!seen || document.hidden) {
        raf = 0;
        prev = 0;
        return;
      }
      const dt = prev ? Math.min(2.5, (now - prev) / 16.67) : 1;
      prev = now;
      const aim = target(now);
      if (still) {
        t.x = aim.x;
        t.y = aim.y;
      } else {
        t.vx += ((aim.x - t.x) * 0.06 - t.vx * 0.27) * dt;
        t.vy += ((aim.y - t.y) * 0.06 - t.vy * 0.27) * dt;
        t.x += t.vx * dt;
        t.y += t.vy * dt;
      }
      draw(now);
      raf = requestAnimationFrame(tick);
    };

    const resume = () => {
      if (!raf && seen && !document.hidden) raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      resume();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", resume);

    const move = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.inside = true;
    };
    const leave = () => {
      pointer.inside = false;
    };
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [eye.h, eye.r, eye.w, scale]);

  return (
    <svg
      ref={svg}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden
      className="shrink-0 overflow-visible"
    >
      <defs>
        <clipPath id={clip}>
          <path d={CUBE} />
        </clipPath>
      </defs>
      <path d={CUBE} className="fill-foreground" />
      <g clipPath={`url(#${clip})`}>
        {[0, 1].map((i) => (
          <g
            key={i}
            ref={(node) => {
              eyes.current[i] = node;
            }}
            transform={`translate(${50 + (i ? 1 : -1) * GAP * R} 50)`}
          >
            <rect
              className="fill-background"
              x={-eye.w / 2}
              y={-eye.h / 2}
              width={eye.w}
              height={eye.h}
              rx={eye.r}
            />
          </g>
        ))}
      </g>
    </svg>
  );
}
