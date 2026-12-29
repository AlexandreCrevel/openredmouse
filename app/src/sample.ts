import type { Config } from './model.ts';

/** Made-up settings, for the tests and the preview in a browser. */
export function sample(): Config {
  const buttons: Config['buttons'] = {
    left: { type: 'mouse', button: 1 },
    right: { type: 'mouse', button: 2 },
    middle: { type: 'mouse', button: 4 },
    fire: { type: 'mouse', button: 8 },
  };
  for (let i = 1; i <= 12; i++) buttons[i] = { type: 'key', mods: 0, key: 0x39 + i };
  buttons['5'] = { type: 'key', mods: 3, key: 0x14 };
  buttons['8'] = { type: 'media', code: 0xcd };
  buttons['11'] = { type: 'macro', slot: 0, repeat: 1 };
  return {
    polling: 500,
    dpi: { levels: [800, 1600, 2400, 4000, 8000], count: 4 },
    light: { mode: 'steady', color: '#ff4b55', brightness: 160, speed: 3 },
    buttons,
    macros: [
      {
        slot: 0,
        name: 'Combo',
        events: [
          { down: true, kind: 'key', code: 0x1e, delay: 40 },
          { down: false, kind: 'key', code: 0x1e, delay: 120 },
          { down: true, kind: 'modifier', code: 2, delay: 10 },
          { down: true, kind: 'key', code: 0x14, delay: 35 },
          { down: false, kind: 'key', code: 0x14, delay: 10 },
          { down: false, kind: 'modifier', code: 2, delay: 3 },
        ],
      },
    ],
  };
}
