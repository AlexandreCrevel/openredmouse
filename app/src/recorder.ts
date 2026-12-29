import { stepFromCode } from './keys.ts';
import { MACRO_STEPS, type Step, unreleased } from './model.ts';

export const LONGEST_DELAY = 65_535;
/** What Redragon's software stores after a step without a pause. */
export const SHORTEST_DELAY = 3;
const IDLE = 8000;
/** `MouseEvent.button` -> HID button. */
const CLICKS = [1, 4, 2, 8, 16];

/** Turns presses and releases into macro steps. Times are in milliseconds. */
export class Recording {
  readonly steps: Step[] = [];
  private last = 0;
  private readonly fixedDelay: number | null;

  constructor(fixedDelay: number | null) {
    this.fixedDelay = fixedDelay;
  }

  /** Returns false when the macro is full. */
  add(step: Step, time: number): boolean {
    const held = unreleased(this.steps);
    const known = held.some((e) => e.kind === step.kind && e.code === step.code);
    // The release of a key pressed before the recording, or a press repeated by the keyboard.
    if (step.down === known) return true;
    // Keep room to release everything.
    if (step.down && this.steps.length + held.length + 2 > MACRO_STEPS) return false;
    this.pause(this.fixedDelay ?? time - this.last);
    this.last = time;
    this.steps.push({ ...step });
    return true;
  }

  /** The steps, with every key released. */
  finish(): Step[] {
    for (const e of unreleased(this.steps)) {
      this.pause(this.fixedDelay ?? 10);
      this.steps.push({ ...e, down: false });
    }
    this.pause(this.fixedDelay ?? SHORTEST_DELAY);
    return this.steps;
  }

  private pause(delay: number): void {
    const step = this.steps.at(-1);
    if (step) step.delay = Math.min(LONGEST_DELAY, Math.max(SHORTEST_DELAY, Math.round(delay)));
  }
}

let stopCurrent: (() => void) | null = null;
export const isRecording = (): boolean => stopCurrent !== null;
export const stopRecording = (): void => stopCurrent?.();

/**
 * Records every key of the window, and the clicks inside `zone` (a selector: the page is redrawn
 * meanwhile). Stops by itself without input, since Tab and Escape are recorded like other keys.
 */
export function startRecording(
  zone: string,
  fixedDelay: number | null,
  onStep: (steps: Step[]) => void,
  onEnd: (steps: Step[]) => void,
): void {
  stopRecording();
  const recording = new Recording(fixedDelay);
  const listeners = new AbortController();
  let idle = setTimeout(stopRecording, IDLE);
  const add = (step: Step | null): void => {
    clearTimeout(idle);
    idle = setTimeout(stopRecording, IDLE);
    if (!step) return;
    const room = recording.add(step, performance.now());
    onStep(recording.steps);
    if (!room) stopRecording();
  };
  const options = { capture: true, signal: listeners.signal };
  const onKey = (e: KeyboardEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) add(stepFromCode(e.code, e.type === 'keydown'));
  };
  const onClick = (e: MouseEvent): void => {
    const code = CLICKS[e.button];
    const down = e.type === 'mousedown';
    const inside = (e.target as Element).closest?.(zone);
    // A release counts anywhere, if its press was recorded.
    if (!code || (down && !inside)) return;
    if (inside) e.preventDefault();
    add({ down, kind: 'mouse', code, delay: 0 });
  };
  addEventListener('keydown', onKey, options);
  addEventListener('keyup', onKey, options);
  // Not `pointerdown`: it says nothing of a second button pressed meanwhile, nor of Back and Forward,
  // which the window turns into mouse events.
  addEventListener('mousedown', onClick, options);
  addEventListener('mouseup', onClick, options);
  stopCurrent = () => {
    stopCurrent = null;
    clearTimeout(idle);
    listeners.abort();
    onEnd(recording.finish());
  };
}
