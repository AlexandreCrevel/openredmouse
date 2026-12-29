import { api } from '../api.ts';
import { h } from '../dom.ts';
import { t } from '../i18n.ts';
import type { Preferences } from '../model.ts';
import { applyLanguage, errorText, fail, layout, render, state } from '../state.ts';
import { header, select } from '../ui.ts';

function save(change: Partial<Preferences>): void {
  Object.assign(state.preferences, change);
  applyLanguage();
  render();
  api.savePreferences(state.preferences).catch(fail);
}

function line(title: string, text: string, control: Node): HTMLElement {
  return h('label', { class: 'setting' }, h('div', {}, h('b', {}, title), text && h('small', {}, text)), control);
}

function toggle(key: 'tray' | 'autostart'): HTMLElement {
  const el = h('input', {
    type: 'checkbox',
    role: 'switch',
    class: 'switch',
    checked: state.preferences[key],
    'data-key': key,
  });
  el.addEventListener('change', () => save({ [key]: el.checked }));
  return el;
}

const options = (items: [string, string][]): Node[] => items.map(([value, name]) => h('option', { value }, name));

export function settingsPage(): HTMLElement {
  const { language, low_battery } = state.preferences;
  const levels: [string, string][] = [
    ['0', t('Never')],
    ['10', '10 %'],
    ['20', '20 %'],
    ['30', '30 %'],
  ];
  return h(
    'div',
    { class: 'page' },
    header(t('Preferences'), t('Settings of the program, with no effect on the mouse.')),
    h(
      'section',
      { class: 'card' },
      line(
        t('Language'),
        '',
        select(
          'language',
          t('Language'),
          language,
          options([
            ['auto', t('Same as the system')],
            ['en', 'English'],
            ['fr', 'Français'],
          ]),
          (value) => save({ language: value as Preferences['language'] }),
        ),
      ),
      line(
        t('Keyboard'),
        t('Only changes the names shown for the keys.'),
        select(
          'layout',
          t('Keyboard'),
          layout(),
          options([
            ['azerty', 'AZERTY'],
            ['qwerty', 'QWERTY'],
          ]),
          (value) => save({ layout: value as Preferences['layout'] }),
        ),
      ),
      line(
        t('Battery icon'),
        t('In the notification area. Closing the window then leaves the program running.'),
        toggle('tray'),
      ),
      line(t('Start with the session'), t('Only the icon, without opening the window.'), toggle('autostart')),
      line(
        t('Low battery alert'),
        t('A notification when the battery reaches this level.'),
        select('low-battery', t('Low battery alert'), String(low_battery), options(levels), (value) =>
          save({ low_battery: Number(value) }),
        ),
      ),
    ),
    h('section', { class: 'card' }, h('h2', {}, t('Mouse')), h('p', { class: 'muted' }, describeMouse())),
  );
}

function describeMouse(): string {
  const { status } = state;
  if (!status?.connected) return status?.error ? errorText(status.error) : t('Searching…');
  const values = { state: status.online ? t('awake') : t('asleep') };
  return status.wired
    ? t('Redragon M913, by cable, {state}.', values)
    : t('Redragon M913, by the 2.4 GHz receiver, {state}.', values);
}
