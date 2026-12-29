import { h, icon } from '../dom.ts';
import { type Text, t } from '../i18n.ts';
import {
  CODES,
  DPI_STEPS,
  KEY_GROUPS,
  MEDIA,
  MOD_BITS,
  MOD_CODES,
  MOUSE,
  actionLabel,
  comboLabel,
  keyLabel,
  modLabel,
} from '../keys.ts';
import { type Action, type Config, HOLD, SIDE, TOP, UNTIL_KEY, buttonName, stable } from '../model.ts';
import { mouseArt } from '../mouse-art.ts';
import { edit, layout, render, state } from '../state.ts';
import { choice, header, numberField, optionGroup, reloadButton, select, slider } from '../ui.ts';

type Tab = 'key' | 'mouse' | 'media' | 'macro' | 'fire' | 'function' | 'disable';
const TABS: [Tab, Text, string][] = [
  ['key', 'Key', 'keyboard'],
  ['mouse', 'Mouse', 'mouse'],
  ['media', 'Media', 'media'],
  ['macro', 'Macro', 'macro'],
  ['fire', 'Rapid fire', 'bolt'],
  ['function', 'Setting', 'tools'],
  ['disable', 'Disabled', 'off'],
];

let selected = '1';
/** A tab opened by hand, before choosing an action in it. */
let opened: Tab | null = null;

function tabOf(action: Action): Tab | null {
  switch (action.type) {
    case 'dpi':
    case 'polling-switch':
    case 'light-toggle':
      return 'function';
    case 'raw':
      return null;
    default:
      return action.type;
  }
}

function set(next: Action): void {
  edit((draft) => {
    draft.buttons[selected] = next;
    opened = null;
  });
}

function pick(id: string): void {
  selected = id;
  opened = null;
  render();
}

export function buttonsPage(config: Config, createMacro: () => void): HTMLElement {
  const tile = (id: string, tag: string): HTMLElement => {
    const action = config.buttons[id]!;
    const changed = stable(state.device?.buttons[id]) !== stable(action);
    const classes = `tile${selected === id ? ' on' : ''}${action.type === 'disable' ? ' dim' : ''}`;
    return h(
      'button',
      { class: classes, 'data-key': `button-${id}`, 'aria-pressed': String(selected === id), onclick: () => pick(id) },
      h('small', {}, tag, changed && h('i', { class: 'changed', title: t('Not sent yet') })),
      h('span', {}, actionLabel(action, config.macros, layout())),
    );
  };
  return h(
    'div',
    { class: 'page' },
    header(t('Buttons'), t('Choose a button, then what it does.'), reloadButton()),
    h(
      'div',
      { class: 'studio' },
      h(
        'section',
        { class: 'side' },
        h('h2', {}, t('Thumb grid')),
        h('div', { class: 'thumb' }, ...SIDE.map((id) => tile(id, id))),
      ),
      h(
        'section',
        { class: 'top', 'aria-label': t('Top of the mouse') },
        mouseArt(config, selected, pick),
        h('div', { class: 'tops' }, ...TOP.map((id) => tile(id, buttonName(id)))),
      ),
      inspector(config, createMacro),
    ),
  );
}

function inspector(config: Config, createMacro: () => void): HTMLElement {
  const action = config.buttons[selected]!;
  const tab = opened ?? tabOf(action);
  const open = (next: Tab): void => {
    if (next === 'disable') set({ type: 'disable' });
    else if (next === 'fire' && action.type !== 'fire') set({ type: 'fire', speed: 50, times: 3 });
    else {
      opened = next;
      render();
    }
  };
  const name = buttonName(selected);
  return h(
    'section',
    { class: 'card inspector', 'aria-label': t('Setting of: {button}', { button: name }) },
    h(
      'div',
      { class: 'inspector-head' },
      h('small', {}, name),
      h('strong', {}, actionLabel(action, config.macros, layout())),
    ),
    h(
      'div',
      { class: 'tabs' },
      ...TABS.map(([id, label, image]) => choice(`tab-${id}`, tab === id, () => open(id), icon(image, 16), t(label))),
    ),
    h('div', { class: 'options' }, ...options(config, action, tab, createMacro)),
  );
}

function list(items: [Text, boolean, Action][]): HTMLElement {
  return h(
    'div',
    { class: 'list' },
    ...items.map(([label, on, action]) => choice(`option-${label}`, on, () => set(action), t(label))),
  );
}

function options(config: Config, action: Action, tab: Tab | null, createMacro: () => void): Node[] {
  switch (tab) {
    case 'key':
      return keyOptions(action);
    case 'mouse':
      return [
        list(
          MOUSE.map(([button, label]) => [
            label,
            action.type === 'mouse' && action.button === button,
            { type: 'mouse', button },
          ]),
        ),
      ];
    case 'media':
      return MEDIA.flatMap(([group, items]) => [
        h('h3', {}, t(group)),
        list(
          items.map(([code, label]) => [
            label,
            action.type === 'media' && action.code === code,
            { type: 'media', code },
          ]),
        ),
      ]);
    case 'function':
      return [
        h('h3', {}, t('Sensitivity')),
        list(
          DPI_STEPS.map(([step, label]) => [
            label,
            action.type === 'dpi' && action.step === step,
            { type: 'dpi', step },
          ]),
        ),
        h('h3', {}, t('Mouse')),
        list([
          ['Change the polling rate', action.type === 'polling-switch', { type: 'polling-switch' }],
          ['Turn the lights on or off', action.type === 'light-toggle', { type: 'light-toggle' }],
        ]),
      ];
    case 'fire':
      return action.type === 'fire' ? fireOptions(action) : [];
    case 'macro':
      return macroOptions(config, action, createMacro);
    case 'disable':
      return [h('p', { class: 'muted' }, t('This button does nothing.'))];
    case null:
      return [
        h(
          'p',
          { class: 'muted' },
          t('This setting comes from another program. It stays as it is until you choose something else.'),
        ),
      ];
  }
}

function fireOptions(action: Action & { type: 'fire' }): Node[] {
  // The draft, not `action`: the slider changes it without a redraw.
  const change = (part: { speed?: number; times?: number }, redraw: boolean): void =>
    edit((draft) => {
      const current = draft.buttons[selected]!;
      if (current.type === 'fire') draft.buttons[selected] = { ...current, ...part };
    }, redraw);
  const output = h('output', {}, String(action.speed));
  return [
    h('p', { class: 'muted' }, t('One press sends several left clicks.')),
    h('h3', {}, t('Number of clicks')),
    h(
      'div',
      { class: 'segments' },
      ...[1, 2, 3].map((n) => choice(`times-${n}`, action.times === n, () => change({ times: n }, true), String(n))),
    ),
    h('h3', {}, t('Interval'), output),
    slider({
      key: 'fire-speed',
      label: t('Interval between clicks'),
      min: 3,
      max: 255,
      value: action.speed,
      show: String,
      input: (speed) => {
        output.textContent = String(speed);
        change({ speed }, false);
      },
    }),
    h('p', { class: 'muted' }, t('Lower is faster. Below 25, the system may see a single click.')),
  ];
}

function macroOptions(config: Config, action: Action, createMacro: () => void): Node[] {
  if (!config.macros.length) {
    return [
      h('p', { class: 'muted' }, t('You have no macro yet.')),
      h(
        'button',
        { class: 'btn primary', 'data-key': 'create-macro', onclick: createMacro },
        icon('plus', 16),
        t('Create a macro'),
      ),
    ];
  }
  const repeat = action.type === 'macro' ? action.repeat : 1;
  const chosen = action.type === 'macro' ? action.slot : null;
  const macros = config.macros.map((m) =>
    choice(`use-${m.slot}`, chosen === m.slot, () => set({ type: 'macro', slot: m.slot, repeat }), m.name),
  );
  const out: Node[] = [h('h3', {}, t('Macro')), h('div', { class: 'list' }, ...macros)];
  if (chosen === null) return out;
  const play = (value: number): void => set({ type: 'macro', slot: chosen, repeat: value });
  out.push(
    h('h3', {}, t('Playback')),
    h(
      'div',
      { class: 'list' },
      choice('repeat-times', repeat < HOLD, () => play(repeat < HOLD ? repeat : 1), t('A number of times')),
      choice('repeat-hold', repeat === HOLD, () => play(HOLD), t('While the button is held')),
      choice('repeat-key', repeat === UNTIL_KEY, () => play(UNTIL_KEY), t('Until a key is pressed')),
    ),
  );
  if (repeat < HOLD) {
    const label = t('Repeats');
    const count = numberField({ key: 'repeat', label, min: 1, max: HOLD - 1, value: repeat, change: play });
    out.push(h('label', { class: 'field' }, label, count));
  }
  return out;
}

let capture: AbortController | null = null;
export function stopCapture(): void {
  capture?.abort();
  capture = null;
}

function keyOptions(action: Action): Node[] {
  const { mods, key } = action.type === 'key' ? action : { mods: 0, key: 0 };
  const groups = KEY_GROUPS.map(([group, keys]) =>
    optionGroup(
      t(group),
      keys.map((k) => [String(k), keyLabel(k, layout())]),
    ),
  );
  const button = h(
    'button',
    { class: 'capture', 'data-key': 'capture' },
    h('b', {}, comboLabel(mods, key, layout())),
    h('span', {}, t('Click here, then press the key')),
  );
  button.addEventListener('click', () => captureKey(button));
  return [
    button,
    h('h3', {}, t('Modifiers')),
    h(
      'div',
      { class: 'chips' },
      // The other right-hand ones only when they are set, to remove them.
      ...MOD_BITS.filter((bit) => bit <= 8 || bit === 64 || mods & bit).map((bit) =>
        choice(`mod-${bit}`, Boolean(mods & bit), () => set({ type: 'key', mods: mods ^ bit, key }), modLabel(bit)),
      ),
    ),
    h('h3', {}, t('All keys')),
    select(
      'key-select',
      t('All keys'),
      String(key),
      [h('option', { value: 0 }, t('None (modifiers only)')), ...groups],
      (value) => set({ type: 'key', mods, key: Number(value) }),
    ),
    h('p', { class: 'muted' }, t('F13 to F24 are not on your keyboard, so they clash with no other shortcut.')),
  ];
}

/** Takes the next key, with the modifiers held, or modifiers alone if they are released first. */
function captureKey(button: HTMLElement): void {
  stopCapture();
  capture = new AbortController();
  const options = { capture: true, signal: capture.signal };
  const label = h('b', {}, '…');
  button.classList.add('live');
  button.replaceChildren(label, h('span', {}, t('Press a key or a combination')));
  let held = 0;
  const finish = (key: number): void => {
    stopCapture();
    set({ type: 'key', mods: held, key });
  };
  const onKey = (e: KeyboardEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    // Enter, still held after it pressed the button that brought us here.
    if (e.repeat) return;
    const mod = MOD_CODES[e.code];
    if (e.type === 'keyup') {
      if (mod && held) finish(0);
    } else if (mod) {
      held |= mod;
      label.textContent = comboLabel(held, 0, layout());
    } else if (CODES[e.code]) finish(CODES[e.code]!);
  };
  addEventListener('keydown', onKey, options);
  addEventListener('keyup', onKey, options);
  // A click elsewhere gives up; the redraw waits until that click is over.
  addEventListener(
    'pointerdown',
    () => {
      stopCapture();
      render();
    },
    options,
  );
}
