import { PREVIEW, api } from './api.ts';
import { h, icon } from './dom.ts';
import { type Text, getLanguage, t } from './i18n.ts';
import type { Status } from './model.ts';
import { buttonsPage, stopCapture } from './pages/buttons.ts';
import { lightPage } from './pages/light.ts';
import { macrosPage, newMacro } from './pages/macros.ts';
import { performancePage } from './pages/performance.ts';
import { profilesPage } from './pages/profiles.ts';
import { describeMouse, settingsPage } from './pages/settings.ts';
import { stopRecording } from './recorder.ts';
import {
  type Page,
  errorText,
  fail,
  load,
  loadPreferences,
  loadProfiles,
  pending,
  refusal,
  render,
  savePreferences,
  send,
  setPressed,
  startFrom,
  state,
  unsaved,
  view,
} from './state.ts';
import { ask, mayDrop, toast } from './ui.ts';

const POLL = 10_000;
const PAGES: [Page, Text, string][] = [
  ['buttons', 'Buttons', 'mouse'],
  ['macros', 'Macros', 'macro'],
  ['performance', 'Performance', 'gauge'],
  ['light', 'Lighting', 'light'],
  ['profiles', 'Profiles', 'profiles'],
  ['settings', 'Preferences', 'settings'],
];
const root = document.getElementById('app')!;

function go(page: Page): void {
  stopRecording();
  state.page = page;
  render();
  if (page === 'profiles') void loadProfiles();
}

// ---------------------------------------------------------------- drawing

let drawn: Page | null = null;
/** The key of the control that had the focus before the page became inert. */
let waitingFocus: string | undefined;

function draw(): void {
  stopCapture();
  const scroll = root.querySelector('main')?.scrollTop ?? 0;
  const focus = (document.activeElement as HTMLElement | null)?.dataset['key'] ?? waitingFocus;
  waitingFocus = state.busy ? focus : undefined;
  document.documentElement.lang = getLanguage();
  const main = h('main', { inert: Boolean(state.busy) }, content());
  root.replaceChildren(sidebar(), main, h('div', { id: 'bar' }));
  drawBattery();
  drawBar();
  if (drawn === state.page) main.scrollTop = scroll;
  drawn = state.page;
  if (focus) {
    const el = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focus)}"]`);
    el?.focus();
    if (el instanceof HTMLInputElement && (el.type === 'number' || el.type === 'text')) el.select();
  }
  api.log(
    `page ${state.page}, ${root.querySelectorAll('button').length} buttons, ${pending().length} changes${state.busy ? `, ${state.busy}` : ''}`,
  );
}

function content(): Node {
  if (state.page === 'settings') return settingsPage();
  const { device, draft } = state;
  if (!device || !draft) return waiting();
  switch (state.page) {
    case 'buttons':
      return buttonsPage(draft, () => {
        newMacro();
        go('macros');
      });
    case 'macros':
      return macrosPage(draft);
    case 'performance':
      return performancePage(draft);
    case 'light':
      return lightPage(draft);
    case 'profiles':
      return profilesPage(draft);
  }
}

function waiting(): HTMLElement {
  const text = state.busy ? t('Keep the mouse moving.') : (state.loadError ?? '');
  return h(
    'div',
    { class: 'empty full' },
    icon('mouse', 48),
    h('h1', {}, state.busy ? t(state.busy) : t('Mouse not found')),
    h('p', { class: 'muted' }, text),
    state.draft && h('p', { class: 'muted' }, t('Your unsent changes are kept.')),
    !state.busy &&
      h('button', { class: 'btn primary', 'data-key': 'retry', onclick: () => void load(true) }, t('Try again')),
  );
}

function sidebar(): HTMLElement {
  const link = ([page, name, image]: [Page, Text, string]): HTMLElement =>
    h(
      'button',
      {
        class: 'nav',
        'data-key': `nav-${page}`,
        'aria-current': state.page === page && 'page',
        onclick: () => go(page),
      },
      icon(image),
      t(name),
    );
  return h(
    'aside',
    {},
    h('div', { class: 'brand' }, icon('mouse', 22), h('strong', {}, 'OpenRedMouse')),
    h('nav', { 'aria-label': t('Sections') }, ...PAGES.map(link)),
    h('div', { id: 'battery' }),
  );
}

function connection(status: Status | null): string {
  if (!status) return t('Searching…');
  if (!status.connected) return t('Mouse not connected');
  if (status.wired) return t('Connected by cable');
  return status.online ? t('Wireless') : t('Asleep');
}

function drawBattery(): void {
  const box = document.getElementById('battery');
  if (!box) return;
  const { status, preferences } = state;
  const line = document.getElementById('mouse-state');
  if (line) line.textContent = describeMouse();
  const level = status?.connected ? status.battery : null;
  const cells = Array.from({ length: 10 }, (_, i) => h('i', { class: level !== null && level > i * 10 && 'on' }));
  const meter =
    level === null
      ? { 'aria-hidden': 'true' }
      : { role: 'meter', 'aria-label': t('Battery'), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': level };
  box.className = `battery${level !== null && level <= preferences.low_battery ? ' low' : ''}`;
  box.title = status?.error ? errorText(status.error) : t('The mouse reports its battery in steps of 10%.');
  box.replaceChildren(
    h(
      'div',
      { class: 'row between' },
      h('span', { class: 'muted' }, t('Battery')),
      h('b', {}, level === null ? '—' : `${level} %`),
    ),
    h('div', { class: 'gauge', ...meter }, ...cells),
    h('div', { class: 'state' }, h('span', { class: `dot${status?.online ? ' live' : ''}` }), connection(status)),
  );
}

let reported = false;
/** Tells the Rust side whether quitting would lose changes. */
function reportUnsaved(): void {
  if (unsaved() === reported) return;
  reported = !reported;
  api.setUnsaved(reported);
}

/** Other models have the same USB ids, and nothing tells them apart: asks the first time. */
async function isM913(): Promise<boolean> {
  if (state.preferences.model_confirmed) return true;
  const question = {
    title: t('Is your mouse a Redragon M913?'),
    text: t(
      'Other models look the same to this program, and the settings of an M913 could upset them. Check the name on the box or under the mouse.',
    ),
    confirm: t('Yes, an M913'),
  };
  if ((await ask(question)) === null) return false;
  await savePreferences({ model_confirmed: true });
  return true;
}

/** The bar that says what is not in the mouse yet. */
function drawBar(): void {
  reportUnsaved();
  const bar = document.getElementById('bar');
  if (!bar) return;
  const changes = pending();
  bar.className = changes.length ? 'show' : '';
  bar.inert = !changes.length || Boolean(state.busy);
  if (!changes.length || !state.draft) {
    bar.replaceChildren();
    return;
  }
  const error = refusal();
  const some = changes.slice(0, 4).join(', ');
  const detail = changes.length > 4 ? t('{list} and {n} more', { list: some, n: changes.length - 4 }) : some;
  const discard = async (): Promise<void> => {
    stopRecording();
    if (!(await mayDrop(t('Discard the changes?'), t('Discard'))) || !state.device) return;
    startFrom(state.device);
    render();
  };
  const confirm = async (): Promise<void> => {
    stopRecording();
    if (await isM913()) await send();
  };
  bar.replaceChildren(
    h(
      'div',
      { class: 'bar-text' },
      h('b', {}, changes.length === 1 ? t('1 change to send') : t('{n} changes to send', { n: changes.length })),
      h('span', { class: error ? 'error' : 'muted' }, error ?? detail),
    ),
    h('button', { class: 'btn', 'data-key': 'discard', onclick: () => void discard() }, t('Discard')),
    h(
      'button',
      { class: 'btn primary', 'data-key': 'send', disabled: Boolean(error), onclick: () => void confirm() },
      t(state.busy ?? 'Send to the mouse'),
    ),
  );
}

// ---------------------------------------------------------------- startup

function onStatus(status: Status): void {
  state.status = status;
  drawBattery();
  if (!state.device && status.online) void load(true);
}

function watchPointer(): void {
  const options = { capture: true };
  addEventListener('pointerdown', () => setPressed(true), options);
  for (const name of ['pointerup', 'pointercancel']) addEventListener(name, () => setPressed(false), options);
  // Without `capture`, only when the window itself loses the focus: a field loses it in the middle of
  // the click that leaves it.
  addEventListener('blur', () => setPressed(false));
}

/** Quitting from the menu of the icon, or by closing the window without that icon. */
async function quit(): Promise<void> {
  if (await mayDrop(t('Quit OpenRedMouse?'), t('Quit'))) return api.quit();
  // The Rust side quits without a question the second time, unless told again.
  reported = false;
  reportUnsaved();
}

async function start(): Promise<void> {
  Object.assign(view, { draw, bar: drawBar, toast });
  watchPointer();
  addEventListener('error', (e) => api.log(`error: ${e.message}`));
  addEventListener('unhandledrejection', (e) => api.log(`error: ${String(e.reason)}`));
  addEventListener('securitypolicyviolation', (e) => api.log(`blocked: ${e.violatedDirective} ${e.blockedURI}`));
  addEventListener('contextmenu', (e) => {
    if (!(e.target as Element).closest('input')) e.preventDefault();
  });
  await loadPreferences();
  await load(true);
  api.onStatus(onStatus);
  api.onQuit(() => void quit());
  const poll = (): Promise<void> => api.status().then(onStatus, fail);
  await poll();
  setInterval(() => document.visibilityState === 'visible' && void poll(), POLL);
}

if (PREVIEW) Object.assign(window, { state, render, go });
void start();
