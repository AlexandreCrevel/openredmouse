import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { FRENCH, setLanguage, t } from '../src/i18n.ts';
import { CODES, KEY_GROUPS, actionLabel, comboLabel, keyLabel, stepFromCode } from '../src/keys.ts';
import {
  type Config,
  clamp,
  differences,
  dpiFromSlider,
  freeSlot,
  problem,
  sliderFromDpi,
  stable,
  unreleased,
} from '../src/model.ts';
import { sample } from '../src/sample.ts';

const changed = (change: (config: Config) => void): Config => {
  const config = structuredClone(sample());
  change(config);
  return config;
};

beforeEach(() => setLanguage('en'));

test('keys follow their physical position, not their letter', () => {
  assert.equal(CODES['KeyQ'], 0x14);
  assert.equal(keyLabel(0x14, 'azerty'), 'A');
  assert.equal(keyLabel(0x14, 'qwerty'), 'Q');
  assert.equal(keyLabel(0x33, 'azerty'), 'M');
  assert.equal(keyLabel(0x1e, 'azerty'), '1 &');
  assert.deepEqual([CODES['F1'], CODES['F12'], CODES['F13'], CODES['F24']], [0x3a, 0x45, 0x68, 0x73]);
  assert.deepEqual([CODES['Numpad1'], CODES['Numpad9'], CODES['Digit9']], [0x59, 0x61, 0x26]);
});

test('every key has a name of its own, in each language and layout', () => {
  for (const language of ['en', 'fr'] as const) {
    setLanguage(language);
    for (const layout of ['azerty', 'qwerty'] as const) {
      const names = KEY_GROUPS.flatMap(([, keys]) => keys).map((code) => keyLabel(code, layout));
      assert.ok(!names.some((name) => name.includes('0x')), names.join(' '));
      assert.equal(new Set(names).size, names.length);
    }
  }
});

test('labels', () => {
  assert.equal(comboLabel(0x41, 0x04, 'azerty'), 'Ctrl + AltGr + Q');
  assert.equal(comboLabel(0, 0, 'azerty'), 'Not set');
  assert.equal(actionLabel({ type: 'macro', slot: 3, repeat: 1 }, [], 'azerty'), 'Missing macro');
  assert.deepEqual(stepFromCode('AltRight', true), { down: true, kind: 'modifier', code: 64, delay: 0 });
  assert.equal(stepFromCode('Fn', true), null);
});

test('translations keep their placeholders', () => {
  const placeholders = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [english, french] of Object.entries(FRENCH)) {
    assert.deepEqual(placeholders(french), placeholders(english), english);
  }
  setLanguage('fr');
  assert.equal(t('Delete “{name}”?', { name: '$&' }), 'Supprimer « $& » ?');
  assert.deepEqual([t('Delete'), keyLabel(0x4c, 'azerty')], ['Supprimer', 'Suppr']);
});

test('differences ignore the order of keys', () => {
  assert.equal(stable({ a: 1, b: [2] }), stable({ b: [2], a: 1 }));
  assert.deepEqual(differences(sample(), sample()), []);
  const other = changed((c) => {
    c.polling = 125;
    c.buttons['3'] = { type: 'disable' };
    c.macros.pop();
  });
  assert.deepEqual(differences(sample(), other), ['Button 3', 'Polling rate', 'Macro “Combo”']);
});

test('the DPI slider reaches every value', () => {
  for (let dpi = 100; dpi <= 16000; dpi += 100) {
    assert.ok(Math.abs(dpiFromSlider(sliderFromDpi(dpi)) - dpi) <= 100);
  }
  assert.deepEqual([dpiFromSlider(0), dpiFromSlider(1000)], [100, 16000]);
  assert.deepEqual([clamp(Number('x'), 1, 5), clamp(9, 1, 5), clamp(2.6, 1, 5)], [1, 5, 3]);
});

test('refused settings', () => {
  const refused = (change: (config: Config) => void): string => problem(changed(change)) ?? '';
  assert.equal(problem(sample()), null);
  assert.match(
    refused((c) => (c.buttons['left'] = { type: 'disable' })),
    /Left click/,
  );
  assert.match(
    refused((c) => (c.buttons['1'] = { type: 'key', mods: 7, key: 4 })),
    /3 keys/,
  );
  assert.match(
    refused((c) => (c.buttons['1'] = { type: 'key', mods: 0, key: 0 })),
    /choose a key/,
  );
  assert.match(
    refused((c) => c.macros[0]!.events.pop()),
    /never released/,
  );
  assert.equal(unreleased(sample().macros[0]!.events).length, 0);
  assert.equal(freeSlot(sample().macros), 1);
});

test('macros made elsewhere do not block the other changes', () => {
  const held = changed((c) => c.macros[0]!.events.pop());
  assert.equal(problem(held, held), null, 'already in the mouse');
  assert.equal(problem(held, sample(), held), null, 'from a backup');
  const renamed = structuredClone(held);
  renamed.macros[0]!.name = 'Other';
  assert.match(problem(renamed, held, null) ?? '', /never released/);

  const unreadable = changed((c) => c.macros.push({ slot: 1, name: 'Macro 2', events: [], raw: [1, 2, 3] }));
  assert.equal(problem(unreadable), null);
  assert.equal(freeSlot(unreadable.macros), 2, 'its slot is taken');
  assert.deepEqual(differences(sample(), unreadable), ['Macro “Macro 2”']);
});
