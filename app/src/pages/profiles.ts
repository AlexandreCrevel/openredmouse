import { api } from '../api.ts';
import { h, icon } from '../dom.ts';
import { getLanguage, t } from '../i18n.ts';
import type { Config, Entry } from '../model.ts';
import { edit, fail, isAppError, pending, render, state } from '../state.ts';
import { ask, header, iconButton, toast } from '../ui.ts';

const BACKUPS_SHOWN = 8;

export async function refreshProfiles(): Promise<void> {
  try {
    [state.profiles, state.backups] = await Promise.all([api.profiles(), api.backups()]);
    render();
  } catch (e) {
    fail(e);
  }
}

/** Runs an action, shows the message it returns, then refreshes the lists. */
async function run(action: () => Promise<string | null>): Promise<void> {
  try {
    const message = await action();
    if (message) toast(message, 'ok');
  } catch (e) {
    fail(e);
  }
  await refreshProfiles();
}

function use(config: Config): void {
  edit((draft) => Object.assign(draft, structuredClone(config)));
  toast(
    pending().length ? t('Profile loaded: send it to the mouse to use it') : t('The mouse already has these settings'),
    'ok',
  );
}

async function save(config: Config): Promise<string | null> {
  const name = await ask({
    title: t('Save a profile'),
    text: t('The settings on screen, macros included, will be kept on this computer.'),
    confirm: t('Save'),
    input: t('My profile'),
  });
  if (!name) return null;
  try {
    await api.saveProfile(name, config, false);
  } catch (e) {
    if (!isAppError(e) || e.code !== 'profile-exists') throw e;
    const question = {
      title: t('Replace the profile?'),
      text: t('“{name}” would take the place of an existing profile.', { name }),
      confirm: t('Replace'),
    };
    if ((await ask(question)) === null) return null;
    await api.saveProfile(name, config, true);
  }
  return t('Profile “{name}” saved', { name });
}

async function importProfile(): Promise<string | null> {
  const name = await api.importProfile();
  return name && t('Profile “{name}” imported', { name });
}

async function exportProfile(entry: Entry): Promise<string | null> {
  return (await api.exportProfile(entry.name, entry.config)) ? t('Profile exported') : null;
}

async function remove(entry: Entry): Promise<string | null> {
  const question = {
    title: t('Delete “{name}”?', { name: entry.name }),
    text: t('The profile will be erased from this computer.'),
    confirm: t('Delete'),
  };
  if ((await ask(question)) === null) return null;
  await api.deleteProfile(entry.id);
  return t('Profile deleted');
}

function summary(config: Config): string {
  const n = config.macros.length;
  return `${config.polling} Hz · ${config.dpi.levels.slice(0, config.dpi.count).join(', ')} DPI · ${n === 1 ? t('1 macro') : t('{n} macros', { n })}`;
}

export function profilesPage(config: Config): HTMLElement {
  const format = new Intl.DateTimeFormat(getLanguage(), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const date = (entry: Entry): string => format.format(entry.saved * 1000);
  const row = (key: string, title: string, text: string, load: () => void, ...actions: Node[]): HTMLElement =>
    h(
      'div',
      { class: 'profile' },
      h('div', {}, h('b', {}, title), h('small', {}, text)),
      h('button', { class: 'btn', 'data-key': `load-${key}`, onclick: load }, t('Load')),
      ...actions,
    );
  const profile = (p: Entry): HTMLElement =>
    row(
      p.id,
      p.name,
      `${summary(p.config)} · ${date(p)}`,
      () => use(p.config),
      iconButton(
        `export-${p.id}`,
        t('Export {name}', { name: p.name }),
        'upload',
        () => void run(() => exportProfile(p)),
      ),
      iconButton(`delete-${p.id}`, t('Delete {name}', { name: p.name }), 'trash', () => void run(() => remove(p))),
    );
  return h(
    'div',
    { class: 'page' },
    header(
      t('Profiles'),
      t('Keep several configurations on this computer and switch between them.'),
      h(
        'button',
        { class: 'btn', 'data-key': 'import', onclick: () => void run(importProfile) },
        icon('download', 16),
        t('Import'),
      ),
      h(
        'button',
        { class: 'btn primary', 'data-key': 'save-profile', onclick: () => void run(() => save(config)) },
        icon('plus', 16),
        t('Save the settings'),
      ),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, t('My profiles')),
      ...(state.profiles.length ? state.profiles.map(profile) : [h('p', { class: 'muted' }, t('No saved profile.'))]),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, t('Go back')),
      h('p', { class: 'muted' }, t('A copy is kept before every send. Here are the latest.')),
      ...state.backups.slice(0, BACKUPS_SHOWN).map((b) => row(b.id, date(b), summary(b.config), () => use(b.config))),
      row(
        'defaults',
        t('Original settings'),
        t('As the mouse came: digits on the thumb grid, 125 Hz, rainbow'),
        () => void api.defaults().then(use, fail),
      ),
    ),
  );
}
