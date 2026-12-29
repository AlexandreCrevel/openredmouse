import { api } from './api.ts';
import { type Text, getLanguage, setLanguage, t } from './i18n.ts';
import type { Layout } from './keys.ts';
import { type AppError, type Config, type Entry, type Preferences, type Status, differences } from './model.ts';

export type Page = 'buttons' | 'macros' | 'performance' | 'light' | 'profiles' | 'settings';

export const state = {
  page: 'buttons' as Page,
  /** What the mouse holds, as last read. Null when that is unknown. */
  device: null as Config | null,
  /** What the user is editing. Survives a lost mouse. */
  draft: null as Config | null,
  status: null as Status | null,
  preferences: {
    language: 'auto',
    layout: '',
    low_battery: 20,
    tray: true,
    autostart: false,
    system_language: 'en',
  } as Preferences,
  /** What is going on with the mouse. The page ignores input meanwhile. */
  busy: null as Text | null,
  loadError: null as string | null,
  profiles: [] as Entry[],
  backups: [] as Entry[],
};

export const layout = (): Layout => state.preferences.layout || (getLanguage() === 'fr' ? 'azerty' : 'qwerty');
export function applyLanguage(): void {
  const { language, system_language } = state.preferences;
  setLanguage(language === 'auto' ? system_language : language);
}
export const pending = (): string[] => (state.device && state.draft ? differences(state.device, state.draft) : []);

// ---------------------------------------------------------------- drawing

/** What the shell provides, so that this module needs no page. */
export const view = {
  draw: (): void => undefined,
  bar: (): void => undefined,
  toast: (_text: string, _kind: 'ok' | 'error'): void => undefined,
};
let queued = false;
let pressed = false;

/**
 * Redraws soon, never in the middle of a click: replacing a button between press and release would
 * swallow the click, and replacing a field while focus moves would lose the focus.
 */
export function render(): void {
  if (queued) return;
  queued = true;
  setTimeout(flush, 0);
}
function flush(): void {
  if (!queued || pressed) return;
  queued = false;
  view.draw();
}
export function setPressed(value: boolean): void {
  pressed = value;
  if (!pressed && queued) setTimeout(flush, 0);
}

// ---------------------------------------------------------------- errors

const ERRORS: Record<string, Text> = {
  'not-found': 'No M913 found. Plug in its receiver or its cable.',
  unsupported: 'This newer M913 (3554:f55d or f55e) is not supported yet.',
  'permission-denied': 'No permission to use the mouse. Install the udev rule, then plug the receiver in again.',
  asleep: 'The mouse does not answer. Move it to wake it up, then try again.',
  unplugged: 'The mouse was unplugged.',
  'not-stored': 'The mouse did not keep a setting. Try sending again.',
  changed: 'The mouse settings had changed, so nothing was sent. Check your changes, then send again.',
  invalid: 'Invalid setting: {detail}',
  'not-a-profile': 'This file is not an OpenRedMouse profile.',
  file: 'File error: {detail}',
};
export const isAppError = (e: unknown): e is AppError =>
  typeof e === 'object' && e !== null && 'code' in e && 'detail' in e;
export function errorText(e: unknown): string {
  if (!isAppError(e)) return e instanceof Error ? e.message : String(e);
  const text = ERRORS[e.code];
  return text ? t(text, { detail: e.detail }) : e.detail;
}
export function fail(e: unknown): void {
  view.toast(errorText(e), 'error');
  api.log(`error: ${isAppError(e) ? `${e.code} ${e.detail}` : String(e)}`);
}

// ---------------------------------------------------------------- the mouse

/** Changes the draft. `redraw` is false while a slider moves: only the bar at the bottom follows. */
export function edit(change: (draft: Config) => void, redraw = true): void {
  if (!state.draft || state.busy) return;
  change(state.draft);
  if (redraw) render();
  else view.bar();
}

export async function load(keepDraft: boolean): Promise<void> {
  if (state.busy) return;
  state.busy = 'Reading the mouse…';
  render();
  try {
    state.device = await api.read();
    if (!keepDraft || !state.draft) state.draft = structuredClone(state.device);
    state.loadError = null;
  } catch (e) {
    state.loadError = errorText(e);
    if (state.device) fail(e);
  }
  state.busy = null;
  render();
}

export async function send(): Promise<void> {
  const { device, draft } = state;
  if (!device || !draft || state.busy) return;
  state.busy = 'Sending…';
  render();
  try {
    state.device = await api.apply(device, draft);
    state.draft = structuredClone(state.device);
    view.toast(t('Settings saved in the mouse'), 'ok');
  } catch (e) {
    fail(e);
    // Part of the settings may have been written: read again, and keep the draft to retry.
    try {
      state.device = await api.read();
    } catch (again) {
      state.device = null;
      state.loadError = errorText(again);
    }
  }
  state.busy = null;
  render();
}
