import { api } from '../api.ts';
import { h, icon } from '../dom.ts';
import { getLanguage, t } from '../i18n.ts';
import type { Config, Entry } from '../model.ts';
import { fail, isAppError, loadProfiles, pending, refusal, render, startFrom, state } from '../state.ts';
import { ask, header, iconButton, mayDrop, toast } from '../ui.ts';

/** Backups listed until the user asks for the older ones. */
const LATEST = 8;
let allBackups = false;

/** Runs an action, shows the message it returns, then refreshes the lists. */
async function run(action: () => Promise<string | null>): Promise<void> {
  try {
    const message = await action();
    if (message) toast(message, 'ok');
  } catch (e) {
    fail(e);
  }
  await loadProfiles();
}

async function use(name: string, config: Config): Promise<void> {
  if (!(await mayDrop(t('Load “{name}”?', { name }), t('Load'))) || state.busy) return;
  startFrom(config);
  render();
  toast(
    pending().length ? t('Profile loaded: send it to the mouse to use it') : t('The mouse already has these settings'),
    'ok',
  );
}

async function save(draft: Config): Promise<string | null> {
  const error = refusal();
  if (error) throw new Error(error);
  const config = structuredClone(draft);
  const name = await ask({
    title: t('Save a profile'),
    text: t('The settings on screen, macros included, will be kept on this computer.'),
    confirm: t('Save'),
    input: t('My profile'),
  });
  if (name === null) return null;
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
  state.origin = config;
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
      () => void use(p.name, p.config),
      iconButton(
        `export-${p.id}`,
        t('Export {name}', { name: p.name }),
        'upload',
        () => void run(() => exportProfile(p)),
      ),
      iconButton(`delete-${p.id}`, t('Delete {name}', { name: p.name }), 'trash', () => void run(() => remove(p))),
    );
  const shown = allBackups ? state.backups : state.backups.slice(0, LATEST);
  const older = state.backups.length - shown.length;
  const showAll = (): void => {
    allBackups = true;
    render();
  };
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
      h('p', { class: 'muted' }, t('A copy is kept before every send. The very first one is never erased.')),
      ...shown.map((b) => row(b.id, date(b), summary(b.config), () => void use(date(b), b.config))),
      older > 0 &&
        h('button', { class: 'btn', 'data-key': 'older', onclick: showAll }, t('Older copies ({n})', { n: older })),
      row(
        'defaults',
        t('Original settings'),
        t('As the mouse came: digits on the thumb grid, 125 Hz, rainbow'),
        () => void api.defaults().then((config) => use(t('Original settings'), config), fail),
      ),
    ),
  );
}
