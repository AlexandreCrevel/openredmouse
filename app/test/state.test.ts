import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { api } from '../src/api.ts';
import { sample } from '../src/sample.ts';
import {
  edit,
  load,
  pending,
  refusal,
  render,
  savePreferences,
  send,
  setPressed,
  startFrom,
  state,
  unsaved,
  view,
} from '../src/state.ts';

const toasts: string[] = [];
view.toast = (_text, kind) => void toasts.push(kind);
const original = { ...api };
const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  Object.assign(api, original);
  Object.assign(state, { device: sample(), draft: sample(), origin: sample(), busy: null, loadError: null });
  toasts.length = 0;
});

test('nothing can be edited while sending', async () => {
  edit((d) => (d.polling = 1000));
  const sending = send();
  edit((d) => (d.polling = 125));
  await sending;
  assert.equal(state.device!.polling, 1000);
  assert.deepEqual(pending(), []);
  assert.deepEqual(toasts, ['ok']);
});

test('after a failed send, the page shows what the mouse really holds and keeps the draft', async () => {
  const partly = { ...sample(), polling: 1000 };
  api.apply = () => Promise.reject({ code: 'unplugged', detail: '' });
  api.read = () => Promise.resolve(structuredClone(partly));
  edit((d) => {
    d.polling = 1000;
    d.dpi.count = 1;
  });
  await send();
  assert.deepEqual(state.device, partly);
  assert.equal(pending().length, 1);
  assert.deepEqual(toasts, ['error']);
});

test('if the mouse cannot be read again, its settings are unknown', async () => {
  api.apply = api.read = () => Promise.reject({ code: 'asleep', detail: '' });
  edit((d) => (d.polling = 1000));
  await send();
  assert.equal(state.device, null);
  assert.equal(state.draft!.polling, 1000);
  assert.match(state.loadError!, /does not answer/);
});

test('unsaved changes are those kept nowhere', () => {
  assert.equal(unsaved(), false);
  edit((d) => (d.polling = 1000));
  assert.equal(unsaved(), true);
  startFrom({ ...sample(), polling: 250 });
  assert.deepEqual([pending().length, unsaved()], [1, false], 'a profile that was just loaded');
  edit((d) => (d.dpi.count = 1));
  assert.equal(unsaved(), true);
  edit((d) => Object.assign(d, sample()));
  assert.equal(unsaved(), false, 'the settings of the mouse again');
});

test('a macro of the mouse or of a backup is not refused', () => {
  const held = sample();
  held.macros[0]!.events.pop();
  edit((d) => Object.assign(d, structuredClone(held)));
  assert.match(refusal()!, /never released/);
  startFrom(held);
  edit((d) => (d.polling = 1000));
  assert.equal(refusal(), null);
});

test('the list of backups follows each send', async () => {
  await load(false);
  const before = (await api.backups()).length;
  for (const [n, polling] of [1000, 250].entries()) {
    edit((d) => (d.polling = polling));
    await send();
    assert.equal(state.backups.length, before + n + 1);
  }
});

test('a preference that cannot be saved goes back to its value', async () => {
  const { low_battery } = await api.preferences();
  api.savePreferences = () => Promise.reject({ code: 'file', detail: 'disk full' });
  await savePreferences({ low_battery: low_battery + 1 });
  assert.equal(state.preferences.low_battery, low_battery);
  assert.deepEqual(toasts, ['error']);
});

test('never redraws in the middle of a click', async () => {
  let draws = 0;
  view.draw = () => void draws++;
  await tick();
  draws = 0;
  setPressed(true);
  render();
  await tick();
  assert.equal(draws, 0);
  setPressed(false);
  await tick();
  assert.equal(draws, 1);
});
