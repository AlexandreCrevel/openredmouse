import type { Action, Macro, Step } from './model.ts';
import { HOLD, UNTIL_KEY } from './model.ts';
import { type Text, t } from './i18n.ts';

/** `KeyboardEvent.code` (a physical position) -> HID usage: does not depend on the keyboard layout. */
export const CODES: Record<string, number> = {
  Enter: 0x28,
  Escape: 0x29,
  Backspace: 0x2a,
  Tab: 0x2b,
  Space: 0x2c,
  Minus: 0x2d,
  Equal: 0x2e,
  BracketLeft: 0x2f,
  BracketRight: 0x30,
  Backslash: 0x31,
  Semicolon: 0x33,
  Quote: 0x34,
  Backquote: 0x35,
  Comma: 0x36,
  Period: 0x37,
  Slash: 0x38,
  CapsLock: 0x39,
  PrintScreen: 0x46,
  ScrollLock: 0x47,
  Pause: 0x48,
  Insert: 0x49,
  Home: 0x4a,
  PageUp: 0x4b,
  Delete: 0x4c,
  End: 0x4d,
  PageDown: 0x4e,
  ArrowRight: 0x4f,
  ArrowLeft: 0x50,
  ArrowDown: 0x51,
  ArrowUp: 0x52,
  NumLock: 0x53,
  NumpadDivide: 0x54,
  NumpadMultiply: 0x55,
  NumpadSubtract: 0x56,
  NumpadAdd: 0x57,
  NumpadEnter: 0x58,
  Numpad0: 0x62,
  NumpadDecimal: 0x63,
  IntlBackslash: 0x64,
  ContextMenu: 0x65,
  Digit0: 0x27,
};
for (let i = 0; i < 26; i++) CODES[`Key${String.fromCharCode(65 + i)}`] = 4 + i;
for (let i = 1; i <= 9; i++) {
  CODES[`Digit${i}`] = 0x1d + i;
  CODES[`Numpad${i}`] = 0x58 + i;
}
for (let i = 1; i <= 12; i++) {
  CODES[`F${i}`] = 0x39 + i;
  CODES[`F${i + 12}`] = 0x67 + i;
}

/** HID bits of the modifiers. */
export const MOD_CODES: Record<string, number> = {
  ControlLeft: 1,
  ShiftLeft: 2,
  AltLeft: 4,
  MetaLeft: 8,
  ControlRight: 16,
  ShiftRight: 32,
  AltRight: 64,
  MetaRight: 128,
};
/** Codes and their names. Names that are the same in every language are not in the i18n table. */
type Named = readonly (readonly [number, Text])[];
export const MOD_BITS = [1, 2, 4, 8, 16, 32, 64, 128];
const MOD_NAMES: Record<number, () => string> = {
  1: () => 'Ctrl',
  2: () => t('Shift'),
  4: () => 'Alt',
  8: () => 'Super',
  16: () => t('Right Ctrl'),
  32: () => t('Right Shift'),
  64: () => 'AltGr',
  128: () => t('Right Super'),
};
export const modLabel = (bit: number): string => MOD_NAMES[bit]?.() ?? `0x${bit.toString(16)}`;

const FIXED: Record<number, Text> = {
  0x28: 'Enter',
  0x29: 'Esc',
  0x2a: 'Backspace',
  0x2c: 'Space',
  0x39: 'Caps Lock',
  0x46: 'Print Screen',
  0x47: 'Scroll Lock',
  0x49: 'Insert',
  0x4a: 'Home',
  0x4b: 'Page Up',
  0x4c: 'Delete',
  0x4d: 'End',
  0x4e: 'Page Down',
  0x53: 'Num Lock',
};
/** The same in every language. */
const SYMBOLS: Record<number, string> = {
  0x2b: 'Tab',
  0x48: 'Pause',
  0x4f: '→',
  0x50: '←',
  0x51: '↓',
  0x52: '↑',
  0x65: 'Menu',
};
const KEYPAD: Record<number, string> = { 0x54: '/', 0x55: '*', 0x56: '-', 0x57: '+', 0x58: '↵', 0x62: '0', 0x63: '.' };
const QWERTY: Record<number, string> = {
  0x2d: '-',
  0x2e: '=',
  0x2f: '[',
  0x30: ']',
  0x31: '\\',
  0x33: ';',
  0x34: "'",
  0x35: '`',
  0x36: ',',
  0x37: '.',
  0x38: '/',
  0x64: '<',
};
const AZERTY: Record<number, string> = {
  0x04: 'Q',
  0x14: 'A',
  0x1a: 'Z',
  0x1d: 'W',
  0x10: ',',
  0x33: 'M',
  0x1e: '1 &',
  0x1f: '2 é',
  0x20: '3 "',
  0x21: "4 '",
  0x22: '5 (',
  0x23: '6 -',
  0x24: '7 è',
  0x25: '8 _',
  0x26: '9 ç',
  0x27: '0 à',
  0x2d: ')',
  0x2e: '=',
  0x2f: '^',
  0x30: '$',
  0x31: '*',
  0x34: 'ù',
  0x35: '²',
  0x36: ';',
  0x37: ':',
  0x38: '!',
  0x64: '<',
};

export type Layout = 'azerty' | 'qwerty';

export function keyLabel(code: number, layout: Layout): string {
  const local = layout === 'azerty' ? AZERTY[code] : QWERTY[code];
  if (local) return local;
  if (code >= 0x04 && code <= 0x1d) return String.fromCharCode(61 + code);
  if (code >= 0x1e && code <= 0x26) return String(code - 0x1d);
  if (code === 0x27) return '0';
  if (code >= 0x3a && code <= 0x45) return `F${code - 0x39}`;
  if (code >= 0x68 && code <= 0x73) return `F${code - 0x67 + 12}`;
  if (code >= 0x59 && code <= 0x61) return t('Keypad {key}', { key: code - 0x58 });
  const pad = KEYPAD[code];
  if (pad) return t('Keypad {key}', { key: pad });
  const name = FIXED[code];
  return name ? t(name) : (SYMBOLS[code] ?? t('Key {code}', { code: `0x${code.toString(16)}` }));
}

const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);
export const KEY_GROUPS: [Text, number[]][] = [
  ['Letters', range(0x04, 0x1d)],
  ['Digits', range(0x1e, 0x27)],
  ['Function keys', range(0x3a, 0x45)],
  ['Extra function keys (not on keyboards)', range(0x68, 0x73)],
  ['Keypad', [...range(0x59, 0x62), 0x54, 0x55, 0x56, 0x57, 0x58, 0x63, 0x53]],
  ['Editing and navigation', [0x28, 0x29, 0x2a, 0x2b, 0x2c, ...range(0x49, 0x52), 0x65]],
  ['Punctuation', [...range(0x2d, 0x31), ...range(0x33, 0x38), 0x64]],
  ['Other', [0x39, 0x46, 0x47, 0x48]],
];

export const MEDIA: [Text, Named][] = [
  [
    'Playback',
    [
      [0xcd, 'Play / pause'],
      [0xb5, 'Next track'],
      [0xb6, 'Previous track'],
      [0xb7, 'Stop'],
      [0x183, 'Media player'],
    ],
  ],
  [
    'Volume',
    [
      [0xe9, 'Volume up'],
      [0xea, 'Volume down'],
      [0xe2, 'Mute'],
    ],
  ],
  [
    'Browser',
    [
      [0x224, 'Previous page'],
      [0x225, 'Next page'],
      [0x227, 'Refresh'],
      [0x226, 'Stop loading'],
      [0x223, 'Home page'],
      [0x221, 'Search'],
      [0x22a, 'Favorites'],
    ],
  ],
  [
    'Applications',
    [
      [0x192, 'Calculator'],
      [0x18a, 'Email'],
      [0x194, 'Computer'],
    ],
  ],
  [
    'Screen',
    [
      [0x6f, 'Brightness up'],
      [0x70, 'Brightness down'],
    ],
  ],
];
export function mediaLabel(code: number): string {
  const name = MEDIA.flatMap(([, list]) => list).find(([c]) => c === code)?.[1];
  return name ? t(name) : t('Media {code}', { code: `0x${code.toString(16)}` });
}

export const MOUSE: Named = [
  [1, 'Left click'],
  [2, 'Right click'],
  [4, 'Middle click'],
  [8, 'Back'],
  [16, 'Forward'],
];
export const DPI_STEPS: Named = [
  [2, 'DPI up'],
  [3, 'DPI down'],
  [1, 'Cycle DPI'],
];
function find(list: Named, value: number): string {
  const name = list.find(([c]) => c === value)?.[1];
  return name ? t(name) : '?';
}

export function comboLabel(mods: number, key: number, layout: Layout): string {
  const parts = MOD_BITS.filter((b) => mods & b).map(modLabel);
  if (key) parts.push(keyLabel(key, layout));
  return parts.join(' + ') || t('Not set');
}

export function repeatLabel(repeat: number): string {
  if (repeat === HOLD) return t('while held');
  return repeat === UNTIL_KEY ? t('until a key') : `× ${repeat}`;
}

export function actionLabel(a: Action, macros: Macro[], layout: Layout): string {
  switch (a.type) {
    case 'disable':
      return t('Disabled');
    case 'mouse':
      return find(MOUSE, a.button);
    case 'dpi':
      return find(DPI_STEPS, a.step);
    case 'key':
      return comboLabel(a.mods, a.key, layout);
    case 'media':
      return mediaLabel(a.code);
    case 'macro':
      return macros.find((m) => m.slot === a.slot)?.name ?? t('Missing macro');
    case 'fire':
      return a.times === 1 ? t('1 click') : t('{n} clicks', { n: a.times });
    case 'polling-switch':
      return t('Polling rate');
    case 'light-toggle':
      return t('Lighting');
    case 'raw':
      return t('Custom');
  }
}

export function stepLabel(e: Step, layout: Layout): string {
  switch (e.kind) {
    case 'modifier':
      return modLabel(e.code);
    case 'key':
      return keyLabel(e.code, layout);
    case 'media':
      return mediaLabel(e.code);
    case 'mouse':
      return find(MOUSE, e.code);
  }
}

/** The macro step for a keyboard key, or null if the mouse cannot send it. */
export function stepFromCode(code: string, down: boolean): Step | null {
  const mod = MOD_CODES[code];
  if (mod) return { down, kind: 'modifier', code: mod, delay: 0 };
  const key = CODES[code];
  return key ? { down, kind: 'key', code: key, delay: 0 } : null;
}
