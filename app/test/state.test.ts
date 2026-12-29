import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { api } from '../src/api.ts';
import { sample } from '../src/sample.ts';
import { edit, pending, render, send, setPressed, state, view } from '../src/state.ts';

const toasts: string[] = [];
view.toast = (_text, kind) => void toasts.push(kind);
const { apply, read } = api;
const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  Object.assign(api, { apply, read });
  Object.assign(state, { device: sample(), draft: sample(), busy: null, loadError: null });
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
