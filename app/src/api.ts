import type { AppError, Config, Entry, Preferences, Status } from './model.ts';
import { stable } from './model.ts';
import { sample } from './sample.ts';

interface Tauri {
  core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(name: string, f: (event: { payload: T }) => void): Promise<unknown> };
}
const tauri = (globalThis as { __TAURI__?: Tauri }).__TAURI__;
/** True in a plain browser, where a fake mouse answers. */
export const PREVIEW = !tauri;

// ---------------------------------------------------------------- the fake mouse

type Args = Record<string, unknown>;
const day = 86_400;
const now = (): number => Date.now() / 1000;
const error = (code: string, detail = ''): AppError => ({ code, detail });

const fake = {
  config: sample(),
  preferences: {
    language: 'auto',
    layout: '',
    low_battery: 20,
    tray: true,
    model_confirmed: false,
    autostart: false,
    system_language: globalThis.navigator?.language?.startsWith('fr') ? 'fr' : 'en',
  } as Preferences,
  profiles: [
    { id: 'raid', name: 'Raid', saved: now() - day, config: sample() },
    { id: 'office', name: 'Office', saved: now() - 9 * day, config: { ...sample(), polling: 125, macros: [] } },
  ] as Entry[],
  backups: [] as Entry[],
};
const answers: Record<string, (args: Args) => unknown> = {
  status: (): Status => ({ connected: true, wired: false, online: true, battery: 80, error: null }),
  read_config: () => fake.config,
  apply_config: ({ base, config }) => {
    if (stable(base) !== stable(fake.config)) throw error('changed');
    fake.backups.unshift({ id: String(fake.backups.length), name: 'Backup', saved: now(), config: fake.config });
    return (fake.config = config as Config);
  },
  default_config: () => sample(),
  profiles: () => fake.profiles,
  backups: () => fake.backups,
  save_profile: ({ name, config, overwrite }) => {
    const id = String(name).toLowerCase();
    if (fake.profiles.some((p) => p.id === id) && !overwrite) throw error('profile-exists', String(name));
    fake.profiles = [
      { id, name: String(name), saved: now(), config: config as Config },
      ...fake.profiles.filter((p) => p.id !== id),
    ];
  },
  delete_profile: ({ id }) => void (fake.profiles = fake.profiles.filter((p) => p.id !== id)),
  export_profile: () => true,
  import_profile: () => null,
  preferences: () => fake.preferences,
  save_preferences: ({ settings, autostart }) =>
    void (fake.preferences = { ...fake.preferences, ...(settings as Preferences), autostart: autostart as boolean }),
  set_unsaved: () => undefined,
  quit: () => undefined,
  log: () => undefined,
};

async function call<T>(command: string, args: Args = {}): Promise<T> {
  if (tauri) return tauri.core.invoke<T>(command, args);
  const sent = structuredClone(args);
  await new Promise((done) => setTimeout(done, 60));
  return structuredClone(answers[command]!(sent)) as T;
}

// ---------------------------------------------------------------- commands of src-tauri/src/main.rs

export const api = {
  status: () => call<Status>('status'),
  read: () => call<Config>('read_config'),
  /** `base` is what was last read from the mouse. Resolves to the settings read back. */
  apply: (base: Config, config: Config) => call<Config>('apply_config', { base, config }),
  defaults: () => call<Config>('default_config'),
  profiles: () => call<Entry[]>('profiles'),
  backups: () => call<Entry[]>('backups'),
  saveProfile: (name: string, config: Config, overwrite: boolean) =>
    call<void>('save_profile', { name, config, overwrite }),
  deleteProfile: (id: string) => call<void>('delete_profile', { id }),
  exportProfile: (name: string, config: Config) => call<boolean>('export_profile', { name, config }),
  importProfile: () => call<string | null>('import_profile'),
  preferences: () => call<Preferences>('preferences'),
  savePreferences: ({ autostart, system_language: _, ...settings }: Preferences) =>
    call<void>('save_preferences', { settings, autostart }),
  /** Whether quitting now would lose changes. */
  setUnsaved: (unsaved: boolean): void => void call<void>('set_unsaved', { unsaved }),
  quit: (): void => void call<void>('quit'),
  log: (message: string): void => void call<void>('log', { message }).catch(() => undefined),
  onStatus: (f: (status: Status) => void): void => {
    void tauri?.event.listen<Status>('status', (event) => f(event.payload));
  },
  /** The user wants to quit, and the draft holds unsaved changes. */
  onQuit: (f: () => void): void => {
    void tauri?.event.listen('quit', f);
  },
};
