import { t } from './i18n.ts';

/** Shared with the Rust side: src-tauri/src/model.rs. */
export type Action =
  | { type: 'disable' }
  | { type: 'mouse'; button: number }
  | { type: 'dpi'; step: number }
  | { type: 'key'; mods: number; key: number }
  | { type: 'media'; code: number }
  | { type: 'macro'; slot: number; repeat: number }
  | { type: 'fire'; speed: number; times: number }
  | { type: 'polling-switch' }
  | { type: 'light-toggle' }
  | { type: 'raw'; record: number[]; slot: number[] | null };

export type Kind = 'modifier' | 'key' | 'media' | 'mouse';
export interface Step {
  down: boolean;
  kind: Kind;
  code: number;
  delay: number;
}
export interface Macro {
  slot: number;
  name: string;
  events: Step[];
  /** The bytes of a macro this program cannot read. It has no steps then, and stays as it is. */
  raw?: number[];
}
export type LightMode = 'off' | 'steady' | 'breathing' | 'neon';

export interface Light {
  mode: LightMode;
  color: string;
  brightness: number;
  speed: number;
}

export interface Config {
  polling: number;
  dpi: { levels: number[]; count: number };
  light: Light;
  buttons: Record<string, Action>;
  macros: Macro[];
}

/** src-tauri/src/error.rs */
export interface AppError {
  code: string;
  detail: string;
}

export interface Status {
  connected: boolean;
  wired: boolean;
  online: boolean;
  battery: number | null;
  error: AppError | null;
}
export interface Entry {
  id: string;
  name: string;
  saved: number;
  config: Config;
}
export interface Preferences {
  language: 'auto' | 'en' | 'fr';
  /** Empty until chosen. */
  layout: '' | 'azerty' | 'qwerty';
  low_battery: number;
  tray: boolean;
  /** The user said that the mouse is an M913: other models have the same USB ids. */
  model_confirmed: boolean;
  autostart: boolean;
  /** What "auto" stands for; decided by the Rust side. */
  system_language: 'en' | 'fr';
}

export const SIDE = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
export const TOP = ['left', 'right', 'middle', 'fire'];
export function buttonName(id: string): string {
  switch (id) {
    case 'left':
      return t('Left button');
    case 'right':
      return t('Right button');
    case 'middle':
      return t('Wheel button');
    case 'fire':
      return t('Fire button');
    default:
      return t('Button {n}', { n: id });
  }
}

export const MACRO_SLOTS = 15;
export const MACRO_STEPS = 70;
/** Special repeat values of a macro. */
export const HOLD = 254;
export const UNTIL_KEY = 255;

/** Text that does not depend on the order of keys, to compare settings. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join()}]`;
  if (v && typeof v === 'object') {
    return `{${Object.entries(v)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${k}:${stable(x)}`)
      .join()}}`;
  }
  return JSON.stringify(v);
}

/** What differs between two configurations, in words. */
export function differences(a: Config, b: Config): string[] {
  const out: string[] = [];
  for (const id of [...SIDE, ...TOP]) if (stable(a.buttons[id]) !== stable(b.buttons[id])) out.push(buttonName(id));
  if (stable(a.dpi) !== stable(b.dpi)) out.push('DPI');
  if (a.polling !== b.polling) out.push(t('Polling rate'));
  if (stable(a.light) !== stable(b.light)) out.push(t('Lighting'));
  const bySlot = (c: Config) => new Map(c.macros.map((m) => [m.slot, m]));
  const [ma, mb] = [bySlot(a), bySlot(b)];
  for (const slot of new Set([...ma.keys(), ...mb.keys()])) {
    if (stable(ma.get(slot) ?? null) !== stable(mb.get(slot) ?? null))
      out.push(t('Macro “{name}”', { name: (mb.get(slot) ?? ma.get(slot))!.name }));
  }
  return out;
}

export function freeSlot(macros: Macro[]): number | null {
  for (let i = 0; i < MACRO_SLOTS; i++) if (!macros.some((m) => m.slot === i)) return i;
  return null;
}

/** DPI slider, 0 to 1000: geometric, for fine control of the low values. */
export const dpiFromSlider = (p: number): number =>
  Math.min(16000, Math.max(100, Math.round((100 * 160 ** (p / 1000)) / 100) * 100));
export const sliderFromDpi = (dpi: number): number => Math.round((Math.log(dpi / 100) / Math.log(160)) * 1000);

/**
 * What prevents sending, if anything. A macro that one of the `kept` settings holds, in the mouse or in
 * a backup, is left alone: it was made elsewhere, and refusing it would block every other change.
 */
export function problem(c: Config, ...kept: (Config | null)[]): string | null {
  if (!Object.values(c.buttons).some((a) => a.type === 'mouse' && a.button === 1))
    return t('Keep at least one button on “Left click”.');
  for (const [id, a] of Object.entries(c.buttons)) {
    if (a.type !== 'key') continue;
    const n = popcount(a.mods) + (a.key ? 1 : 0);
    if (n === 0) return t('{button}: choose a key.', { button: buttonName(id) });
    if (n > 3) return t('{button}: 3 keys at most, modifiers included.', { button: buttonName(id) });
  }
  const known = new Set(kept.flatMap((k) => k?.macros.map(stable) ?? []));
  for (const m of c.macros) {
    if (m.raw || known.has(stable(m))) continue;
    if (!m.name.trim()) return t('A macro has no name.');
    if (!m.events.length) return t('Macro “{name}”: add at least one step.', { name: m.name });
    if (unreleased(m.events).length) return t('Macro “{name}”: a key is never released.', { name: m.name });
  }
  return null;
}

const popcount = (n: number): number => n.toString(2).replaceAll('0', '').length;

/** Keys pressed and never released, in order. */
export function unreleased(events: Step[]): Step[] {
  const held: Step[] = [];
  for (const e of events) {
    const i = held.findIndex((h) => h.kind === e.kind && h.code === e.code);
    if (i >= 0) held.splice(i, 1);
    if (e.down) held.push(e);
  }
  return held;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value) || 0));
