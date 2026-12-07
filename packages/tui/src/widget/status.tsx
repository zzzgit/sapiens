import { createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js";
import { useRenderer } from "@opentui/solid";
import type { Theme } from "../theme";

/** The status line's label while a turn runs. */
export const BUSY_STATUS = "Working…";
/** Shown instead of {@link BUSY_STATUS} while a file-editing tool is running. */
export const EDITING_STATUS = "Editing…";

/** Labels whose trailing ellipsis animates while the agent works. */
const ANIMATED_STATUSES: ReadonlySet<string> = new Set([BUSY_STATUS, EDITING_STATUS]);
/** The most dots the ellipsis grows to. */
const ANIMATED_MAX_DOTS = 3;
/** One full out-and-back cycle: 0, 1, 2, 3, 2, 1 dots. */
const ANIMATED_STEPS = ANIMATED_MAX_DOTS * 2;
/** Dots advance 2.5 times a second: fast enough to read as motion, slow enough to type against. */
const ANIMATED_FPS = 2.5;

/** How many dots the ellipsis shows at a point in the cycle: it fills up, then empties again. */
function dotCount(step: number): number {
  const phase = step % ANIMATED_STEPS;
  return phase <= ANIMATED_MAX_DOTS ? phase : ANIMATED_STEPS - phase;
}

/** `Working…` renders as `Working`, `Working.`, `Working..`, … as the dots fill and empty. */
function animatedLabel(label: string, dots: number): string {
  return `${label.slice(0, -1)}${".".repeat(dots)}`;
}

export interface StatusLabelProps {
  /** The status text as the app tracks it, ellipsis included. */
  label: string;
  theme: Theme;
}

/**
 * The status line's message, whose trailing dots cycle while the agent works so
 * a long turn visibly keeps running. Any other label renders as it is.
 */
export function StatusLabel(props: StatusLabelProps): JSX.Element {
  const renderer = useRenderer();
  const [step, setStep] = createSignal(0);
  const animated = createMemo(() => ANIMATED_STATUSES.has(props.label));
  // Tick only while an animated label is on screen, so a settled conversation
  // stops repainting (and tests see the terminal go idle).
  createEffect(() => {
    if (!animated()) {
      setStep(0);
      return;
    }
    // The renderer's own clock requests the frames, so the label animates
    // without a stray timer and stops when the label leaves the screen.
    onCleanup(
      renderer.onAnimationTick(ANIMATED_FPS, () => {
        setStep((current) => (current + 1) % ANIMATED_STEPS);
      }),
    );
  });
  return (
    <text fg={props.theme.muted}>
      {animated() ? animatedLabel(props.label, dotCount(step())) : props.label}
    </text>
  );
}
