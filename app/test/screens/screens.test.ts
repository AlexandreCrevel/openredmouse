import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import type { Config } from '../../src/model.ts';
import { KEYS, type Page, at, openPage } from './page.ts';

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page?.close());
beforeEach(() => page.load());
afterEach(async () => assert.deepEqual(await page.js('return errors'), [], 'errors in the page'));

const YES = 'dialog .primary';
const draft = (): Promise<Config> => page.js('return state.draft');
const device = (): Promise<Config> => page.js('return state.device');
/** Waits for a question with these words in its title. */
const asked = (words: string): Promise<void> =>
  page.until(`document.querySelector('dialog h2')?.textContent.includes('${words}')`);
const cancel = async (): Promise<void> => {
  await page.type(KEYS.escape);
  await page.until(`!document.querySelector('dialog')`);
};
const open = (name: string): Promise<void> => page.click(at(`nav-${name}`));

test('every page draws, without overflow', async () => {
  for (const name of ['buttons', 'macros', 'performance', 'light', 'profiles', 'settings']) {
    await open(name);
    await page.until(`document.querySelector('${at(`nav-${name}`)}').getAttribute('aria-current') === 'page'`);
    assert.ok(
      await page.js(`const main = document.querySelector('main'); return main.scrollWidth <= main.clientWidth`),
    );
  }
});

test('one click on Send is enough, even from a field that was just filled', async () => {
  await page.js('state.preferences.model_confirmed = true');
  await open('performance');
  await page.click(at('rate-1000'));
  await page.fill(at('dpi-0'), '1500');
  await page.click(at('send'));
  await page.until('state.device.dpi.levels[0] === 1500');
  assert.equal((await device()).polling, 1000);
});

test('the first send asks whether the mouse is an M913, once', async () => {
  await open('performance');
  await page.click(at('rate-1000'));
  await page.click(at('send'));
  await asked('M913');
  await cancel();
  assert.equal((await device()).polling, 500, 'nothing was sent');

  await page.click(at('send'));
  await page.click(YES);
  await page.until('state.device.polling === 1000 && !state.busy');
  await page.click(at('rate-250'));
  await page.click(at('send'));
  await page.until('state.device.polling === 250');
});

test('a macro records several buttons at once, and Back and Forward', async () => {
  await open('macros');
  await page.click(at('record'));
  await page.click('#zone');
  // What the window gives, without any pointer event, for a second button pressed meanwhile and for Back
  // and Forward. The driver cannot do it.
  const events = [
    ['mousedown', 0],
    ['mousedown', 2],
    ['mouseup', 0],
    ['mouseup', 2],
    ['mousedown', 3],
    ['mouseup', 3],
    ['mousedown', 4],
    ['mouseup', 4],
  ];
  await page.js(`for (const [type, button] of ${JSON.stringify(events)})
    document.querySelector('#zone').dispatchEvent(new MouseEvent(type, { button, bubbles: true, cancelable: true }))`);
  await page.click(at('record'));
  const steps = (await draft()).macros[0]!.events.map((e) => `${e.down ? '+' : '-'}${e.code}`);
  assert.deepEqual(steps, ['+1', '-1', '+1', '+2', '-1', '-2', '+8', '-8', '+16', '-16']);
});

test('a number left empty goes back to its value', async () => {
  const before = await draft();
  const comesBack = async (key: string, value: string): Promise<void> => {
    await page.fill(at(key), '');
    await page.type(KEYS.tab);
    await page.until(`document.querySelector('${at(key)}').value === '${value}'`);
  };
  await page.click(at('button-11'));
  await comesBack('repeat', '1');
  await open('performance');
  await comesBack('dpi-0', '800');
  await open('macros');
  await comesBack('delay-0', '40');
  assert.deepEqual(await draft(), before);
});

test('unsent changes are not dropped without a question', async () => {
  await open('macros');
  await page.click(at('new-macro'));
  await open('profiles');
  for (const [key, words] of [
    ['load-office', 'Office'],
    ['discard', 'Discard'],
  ] as const) {
    await page.click(at(key));
    await asked(words);
    await cancel();
    assert.equal((await draft()).macros.length, 2);
  }
  await page.click(at('load-office'));
  await page.click(YES);
  await page.until('state.draft.polling === 125');
  // No question this time: the profile is still there, so nothing would be lost.
  await page.click(at('discard'));
  await page.until('state.draft.polling === 500');
});

test('a message does not get in the way of the buttons', async () => {
  await open('profiles');
  for (const key of ['load-raid', 'save-profile']) await page.click(at(key));
  await asked('Save a profile');
  assert.equal(await page.js(`return document.querySelectorAll('.toast').length`), 1);
});

test('a macro that cannot be read is shown, and can be deleted', async () => {
  await page.js(`for (const c of [state.device, state.draft])
    c.macros.push({ slot: 1, name: 'Macro 2', events: [], raw: [1, 2, 3] })`);
  await open('macros');
  await page.click(at('macro-1'));
  await page.until(`document.querySelector('main').textContent.includes('cannot read this macro')`);
  assert.equal(await page.js(`return document.querySelector('${at('record')}')`), null);
  await page.click(at('delete-macro'));
  await page.click(YES);
  await page.until('state.draft.macros.length === 1');
});

test('the copies are listed after each send, the older ones on demand', async () => {
  await page.js('state.preferences.model_confirmed = true');
  await open('performance');
  await page.click(at('rate-1000'));
  await open('profiles');
  const list = `document.querySelectorAll('[data-key^="load-"]').length`;
  await page.until(`${list} === 3`); // two profiles and the original settings
  await page.click(at('send'));
  await page.until(`${list} === 4`);
  await page.js(`state.backups = Array.from({ length: 12 }, (_, i) => ({ ...state.backups[0], id: String(i) }));
    render();`);
  await page.until(`${list} === 11`);
  await page.click(at('older'));
  await page.until(`${list} === 15`);
});

test('French names of the buttons', async () => {
  await open('settings');
  await page.js(`const e = document.querySelector('${at('language')}');
    e.value = 'fr';
    e.dispatchEvent(new Event('change'));`);
  await page.until(`document.documentElement.lang === 'fr'`);
  await open('profiles');
  await page.click(at('delete-raid'));
  await page.until(`document.querySelector('${YES}')?.textContent === 'Supprimer'`);
});

test('the keyboard keeps its place while the mouse is read', async () => {
  await page.js(`document.querySelector('${at('reload')}').focus()`);
  await page.type(KEYS.enter);
  await page.until('!state.busy');
  await page.until(`document.activeElement.dataset.key === 'reload'`);
});
