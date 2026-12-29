import { h, icon } from './dom.ts';
import { t } from './i18n.ts';
import { clamp } from './model.ts';
import { load, render, state, unsaved } from './state.ts';

/** Pieces shared by the pages. A `key` lets the focus survive a redraw. */

export function toast(text: string, kind: 'ok' | 'error'): void {
  const el = h('div', { class: `toast ${kind}` }, icon(kind === 'ok' ? 'check' : 'warn'), h('span', {}, text));
  document.getElementById('toasts')!.append(el);
  setTimeout(() => el.remove(), kind === 'ok' ? 3500 : 9000);
}

interface Question {
  title: string;
  text: string;
  confirm: string;
  /** First value of a text field, if the question has one. */
  input?: string;
}
/** Null if the user gave up; otherwise the text, or an empty string without a field. */
export function ask({ title, text, confirm, input }: Question): Promise<string | null> {
  return new Promise((resolve) => {
    const field =
      input === undefined
        ? null
        : h('input', {
            type: 'text',
            value: input,
            maxlength: 40,
            required: true,
            pattern: '.*\\S.*',
            'aria-label': title,
          });
    const dialog = h(
      'dialog',
      { 'aria-labelledby': 'dialog-title', closedby: 'any' },
      h(
        'form',
        { method: 'dialog' },
        h('h2', { id: 'dialog-title' }, title),
        h('p', {}, text),
        field,
        h(
          'div',
          { class: 'row end' },
          h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, t('Cancel')),
          h('button', { type: 'submit', value: 'yes', class: 'btn primary' }, confirm),
        ),
      ),
    );
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'yes' ? (field?.value.trim() ?? '') : null);
    });
    document.body.append(dialog);
    dialog.showModal();
    field?.select();
  });
}

/** Asks before dropping changes that are kept nowhere else. True to go on. */
export async function mayDrop(title: string, confirm: string): Promise<boolean> {
  return !unsaved() || (await ask({ title, text: t('Your unsent changes will be lost.'), confirm })) !== null;
}

export function header(title: string, text: string, ...actions: Node[]): HTMLElement {
  return h(
    'header',
    {},
    h('div', {}, h('h1', {}, title), h('p', { class: 'muted' }, text)),
    h('div', { class: 'row' }, ...actions),
  );
}

/** An option that is on or off. */
export function choice(key: string, on: boolean, click: () => void, ...children: (Node | string)[]): HTMLElement {
  return h(
    'button',
    { class: `choice${on ? ' on' : ''}`, 'data-key': key, 'aria-pressed': String(on), onclick: click },
    ...children,
  );
}

export function iconButton(key: string, label: string, name: string, click: () => void, disabled = false): HTMLElement {
  return h(
    'button',
    { class: 'btn icon-only quiet', 'data-key': key, title: label, 'aria-label': label, disabled, onclick: click },
    icon(name, 16),
  );
}

interface NumberField {
  key: string;
  label: string;
  min: number;
  max: number;
  value: number;
  step?: number;
  disabled?: boolean;
  change: (value: number) => void;
}
/** A number typed by hand. Left empty, it goes back to its last value. */
export function numberField({ key, label, change, ...limits }: NumberField): HTMLInputElement {
  const el = h('input', { type: 'number', 'data-key': key, 'aria-label': label, ...limits });
  el.addEventListener('change', () => {
    if (Number.isNaN(el.valueAsNumber)) render();
    else change(clamp(el.valueAsNumber, limits.min, limits.max));
  });
  return el;
}

interface Slider {
  key: string;
  label: string;
  min: number;
  max: number;
  value: number;
  /** The value in words, for assistive technology. */
  show: (value: number) => string;
  input: (value: number) => void;
}
export function slider({ key, label, min, max, value, show, input }: Slider): HTMLElement {
  const el = h('input', { type: 'range', min, max, 'data-key': key, 'aria-label': label });
  const paint = (v: number): void => {
    el.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`);
    el.setAttribute('aria-valuetext', show(v));
  };
  el.value = String(value);
  paint(value);
  el.addEventListener('input', () => {
    paint(Number(el.value));
    input(Number(el.value));
  });
  return el;
}

export function select(
  key: string,
  label: string,
  value: string,
  content: Node[],
  change: (value: string) => void,
): HTMLSelectElement {
  const el = h('select', { 'data-key': key, 'aria-label': label }, ...content);
  el.value = value;
  el.addEventListener('change', () => change(el.value));
  return el;
}
export function optionGroup(label: string, options: [string, string][]): HTMLElement {
  return h('optgroup', { label }, ...options.map(([value, name]) => h('option', { value }, name)));
}

export function reloadButton(): HTMLElement {
  const reload = async (): Promise<void> => {
    if (await mayDrop(t('Read the mouse again?'), t('Read the mouse'))) await load(false);
  };
  return h(
    'button',
    { class: 'btn', 'data-key': 'reload', disabled: Boolean(state.busy), onclick: () => void reload() },
    icon('refresh', 16),
    t('Read the mouse'),
  );
}
