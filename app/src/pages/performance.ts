import { h } from '../dom.ts';
import { type Text, t } from '../i18n.ts';
import { type Config, clamp, dpiFromSlider, sliderFromDpi } from '../model.ts';
import { edit } from '../state.ts';
import { choice, header, reloadButton, slider } from '../ui.ts';

const RATES: [number, Text][] = [
  [125, 'Saves battery'],
  [250, 'Office work'],
  [500, 'Balanced'],
  [1000, 'Most responsive'],
];
const PRESETS: [Text, number[]][] = [
  ['Gentle', [400, 800, 1200, 1600, 2400]],
  ['Gaming', [800, 1200, 1600, 2400, 3200]],
  ['Fast', [1600, 2400, 3200, 4800, 6400]],
];

export function performancePage(config: Config): HTMLElement {
  const { levels, count } = config.dpi;
  const preset = ([name, values]: [Text, number[]]): HTMLElement =>
    h(
      'button',
      {
        class: 'btn',
        'data-key': `preset-${name}`,
        title: values.join(', '),
        onclick: () =>
          edit((d) => {
            d.dpi.levels = [...values];
          }),
      },
      t(name),
    );
  return h(
    'div',
    { class: 'page' },
    header(t('Performance'), t('Sensor sensitivity and responsiveness.'), reloadButton()),
    h(
      'section',
      { class: 'card' },
      h(
        'div',
        { class: 'row between' },
        h('h2', {}, t('DPI levels')),
        h(
          'div',
          { class: 'row' },
          h('span', { class: 'muted' }, t('Levels in use')),
          h(
            'div',
            { class: 'segments' },
            ...[1, 2, 3, 4, 5].map((n) =>
              choice(
                `count-${n}`,
                count === n,
                () =>
                  edit((d) => {
                    d.dpi.count = n;
                  }),
                String(n),
              ),
            ),
          ),
        ),
      ),
      h('p', { class: 'muted' }, t('The DPI buttons of the mouse step through these levels.')),
      ...levels.map((dpi, i) => level(dpi, i, i < count)),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, t('Presets')), ...PRESETS.map(preset)),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, t('Polling rate')),
      h('p', { class: 'muted' }, t('Positions sent per second. Higher rates use more battery.')),
      h(
        'div',
        { class: 'cards four' },
        ...RATES.map(([hz, text]) =>
          choice(
            `rate-${hz}`,
            config.polling === hz,
            () =>
              edit((d) => {
                d.polling = hz;
              }),
            h('b', {}, `${hz} Hz`),
            h('small', {}, t(text)),
          ),
        ),
      ),
    ),
  );
}

function level(dpi: number, i: number, used: boolean): HTMLElement {
  const label = t('Level {n}', { n: i + 1 });
  const set = (value: number, redraw: boolean): void =>
    edit((d) => {
      d.dpi.levels[i] = value;
    }, redraw);
  const field = h('input', {
    type: 'number',
    min: 100,
    max: 16000,
    step: 100,
    value: dpi,
    'data-key': `dpi-${i}`,
    'aria-label': `${label}, DPI`,
  });
  field.addEventListener('change', () => set(clamp(Number(field.value) / 100, 1, 160) * 100, true));
  return h(
    'div',
    { class: `level${used ? '' : ' dim'}` },
    h('b', {}, String(i + 1)),
    slider({
      key: `dpi-slider-${i}`,
      label,
      min: 0,
      max: 1000,
      value: sliderFromDpi(dpi),
      show: (p) => `${dpiFromSlider(p)} DPI`,
      input: (p) => {
        field.value = String(dpiFromSlider(p));
        set(dpiFromSlider(p), false);
      },
    }),
    field,
  );
}
