import { h } from '../dom.ts';
import { type Text, t } from '../i18n.ts';
import type { Config, Light, LightMode } from '../model.ts';
import { mouseArt } from '../mouse-art.ts';
import { edit, render, state } from '../state.ts';
import { choice, header, reloadButton, slider, toast } from '../ui.ts';

const MODES: [LightMode, Text, Text][] = [
  ['off', 'Off', 'Saves battery'],
  ['steady', 'Steady', 'One colour'],
  ['breathing', 'Breathing', 'One pulsing colour'],
  ['neon', 'Rainbow', 'Every colour'],
];
const SWATCHES = ['#ff0000', '#ff7a00', '#ffd500', '#22e05a', '#00d5ff', '#2f6bff', '#9b4dff', '#ff3fa4', '#ffffff'];
const percent = (brightness: number): string => `${Math.round((brightness / 255) * 100)} %`;

export function lightPage(config: Config): HTMLElement {
  const { light } = config;
  const preview = h(
    'div',
    { class: 'preview' },
    mouseArt(config, null, () => undefined),
  );
  const set = (part: Partial<Light>): void => edit((d) => Object.assign(d.light, part));
  /** While a slider or the colour picker moves, only the picture follows. */
  const slide = (part: Partial<Light>): void => {
    edit((d) => Object.assign(d.light, part), false);
    preview.replaceChildren(mouseArt(state.draft!, null, () => undefined));
  };
  const coloured = light.mode === 'steady' || light.mode === 'breathing';
  const moving = light.mode === 'breathing' || light.mode === 'neon';
  return h(
    'div',
    { class: 'page' },
    header(t('Lighting'), t('Logo, wheel and rear strips. The numbers on the thumb grid stay red.'), reloadButton()),
    h(
      'div',
      { class: 'split wide' },
      h(
        'section',
        { class: 'card' },
        h(
          'div',
          { class: 'cards two' },
          ...MODES.map(([mode, name, text]) =>
            choice(
              `light-${mode}`,
              light.mode === mode,
              () => set({ mode }),
              h('b', {}, t(name)),
              h('small', {}, t(text)),
            ),
          ),
        ),
        ...(coloured ? colourOptions(light, set, slide) : []),
        ...(light.mode === 'steady'
          ? sliderOption('Brightness', 1, 255, light.brightness, percent, (brightness) => slide({ brightness }))
          : []),
        ...(moving
          ? sliderOption(
              'Speed',
              1,
              5,
              light.speed,
              (v) => t('{n} of {max}', { n: v, max: 5 }),
              (speed) => slide({ speed }),
            )
          : []),
        h('p', { class: 'muted' }, t('No light? Check that eco mode, under the mouse, is off.')),
      ),
      preview,
    ),
  );
}

function sliderOption(
  name: Text,
  min: number,
  max: number,
  value: number,
  show: (v: number) => string,
  change: (v: number) => void,
): Node[] {
  const output = h('output', {}, show(value));
  const input = (v: number): void => {
    output.textContent = show(v);
    change(v);
  };
  return [h('h3', {}, t(name), output), slider({ key: name, label: t(name), min, max, value, show, input })];
}

function colourOptions(
  light: Light,
  set: (part: Partial<Light>) => void,
  slide: (part: Partial<Light>) => void,
): Node[] {
  const picker = h('input', {
    type: 'color',
    value: light.color,
    'data-key': 'colour',
    'aria-label': t('Custom colour'),
  });
  const code = h('input', {
    type: 'text',
    value: light.color,
    maxlength: 7,
    'data-key': 'colour-code',
    'aria-label': t('Colour code'),
  });
  picker.addEventListener('input', () => {
    code.value = picker.value;
    slide({ color: picker.value });
  });
  picker.addEventListener('change', render);
  code.addEventListener('change', () => {
    const color = `#${code.value.trim().replace('#', '').toLowerCase()}`;
    if (/^#[0-9a-f]{6}$/.test(color)) set({ color });
    else {
      toast(t('Write the colour like this: #ff8800'), 'error');
      render();
    }
  });
  const swatches = SWATCHES.map((color) =>
    h('button', {
      class: `swatch${light.color === color ? ' on' : ''}`,
      'data-key': `swatch-${color}`,
      style: { background: color },
      'aria-label': t('Colour {code}', { code: color }),
      'aria-pressed': String(light.color === color),
      onclick: () => set({ color }),
    }),
  );
  return [h('h3', {}, t('Colour')), h('div', { class: 'row swatches' }, ...swatches, picker, code)];
}
