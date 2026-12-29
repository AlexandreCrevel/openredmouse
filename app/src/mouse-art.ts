import { s } from './dom.ts';
import type { Config } from './model.ts';

/** The mouse from above. Its four programmable zones take clicks; its light follows the settings. */
export function mouseArt(config: Config, selected: string | null, pick: (id: string) => void): SVGElement {
  const { light } = config;
  const zone = (id: string, d: string): SVGElement =>
    s('path', { d, class: `zone${selected === id ? ' on' : ''}`, 'data-zone': id, onclick: () => pick(id) });
  const lit = (el: string, props: Record<string, unknown>): SVGElement => s(el, { ...props, class: 'lit' });
  const svg = s(
    'svg',
    { viewBox: '-6 -4 306 410', class: `mouse light-${light.mode}`, 'aria-hidden': 'true' },
    s(
      'defs',
      {},
      s(
        'linearGradient',
        { id: 'shell', x1: '0', y1: '0', x2: '0.35', y2: '1' },
        s('stop', { offset: '0', 'stop-color': '#30333c' }),
        s('stop', { offset: '.55', 'stop-color': '#1d1f25' }),
        s('stop', { offset: '1', 'stop-color': '#131419' }),
      ),
      s(
        'linearGradient',
        { id: 'wing', x1: '0', y1: '0', x2: '0', y2: '1' },
        s('stop', { offset: '0', 'stop-color': '#23252c' }),
        s('stop', { offset: '1', 'stop-color': '#0e0f12' }),
      ),
    ),
    // Wings
    s('path', { d: 'M42 112C20 122 2 134 1 150c4 62 14 104 36 146 14 28 30 52 48 66L60 130z', class: 'wing' }),
    s('path', {
      d: 'M252 84c12 10 22 18 26 28 4 40 10 90 16 142-6 34-20 62-36 88-12 18-28 30-44 38l22-150z',
      class: 'wing',
    }),
    // Shell
    s('path', {
      d: 'M42 46C70 38 102 18 128 2h36c26 16 56 34 86 44l2 60c-6 34-4 62 0 96 6 58-10 116-44 158-16 20-36 34-60 38-26-4-46-18-62-40C54 316 38 258 42 200c2-34 2-60 0-90z',
      class: 'shell',
    }),
    zone('left', 'M70 40C92 30 112 14 127 6v96l-9 26 2 74-48 26C64 170 72 104 70 40z'),
    zone('right', 'M165 6c15 8 34 24 80 40l1 60c-5 34-4 62-1 96l-3 26-62-26 2-74-17-26z'),
    zone('fire', 'M47 52h16a4 4 0 0 1 4 4v46a7 7 0 0 1-7 7H49a4 4 0 0 1-4-4V56a4 4 0 0 1 2-4z'),
    // Centre island
    s('path', { d: 'M128 34h36v66l8 22-3 78-23 38-24-38-3-78 9-22z', class: 'island' }),
    lit('rect', { x: 130, y: 40, width: 4, height: 58, rx: 2 }),
    lit('rect', { x: 158, y: 40, width: 4, height: 58, rx: 2 }),
    s('rect', {
      x: 135,
      y: 34,
      width: 22,
      height: 70,
      rx: 9,
      class: `zone wheel${selected === 'middle' ? ' on' : ''}`,
      'data-zone': 'middle',
      onclick: () => pick('middle'),
    }),
    ...[44, 54, 64, 74, 84, 94].map((y) => s('path', { d: `M139 ${y}l7 4 7-4`, class: 'tread' })),
    s('path', { d: 'M136 128l10-8 11 8v26h-21z', class: 'dpi' }),
    s('path', { d: 'M136 160h21v18l-10 13-11-13z', class: 'dpi' }),
    s('text', { x: 146.5, y: 146, class: 'glyph' }, '+'),
    s('text', { x: 146.5, y: 176, class: 'glyph' }, '−'),
    // Rear lights
    lit('path', { d: 'M66 282l7 4 5 26 12 46-6 3-14-42z' }),
    lit('path', { d: 'M226 282l-7 4-5 26-12 46 6 3 14-42z' }),
    lit('path', { d: 'M146 306c10 0 18 8 18 19 0 12-9 22-18 28-9-6-18-16-18-28 0-11 8-19 18-19zm0 9-8 12 8 14 8-14z' }),
  );
  svg.style.setProperty('--light', light.color);
  svg.style.setProperty('--level', String(light.mode === 'steady' ? 0.25 + (light.brightness / 255) * 0.75 : 1));
  svg.style.setProperty('--period', `${7 - light.speed}s`);
  return svg;
}
