import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MACRO_STEPS, type Step, unreleased } from '../src/model.ts';
import { Recording } from '../src/recorder.ts';

const key = (code: number, down: boolean): Step => ({ down, kind: 'key', code, delay: 0 });

test('records the pauses between keys', () => {
  const recording = new Recording(null);
  recording.add(key(4, true), 1000);
  recording.add(key(4, false), 1080);
  recording.add(key(5, true), 1300);
  recording.add(key(5, false), 1300);
  assert.deepEqual(
    recording.finish().map((s) => s.delay),
    [80, 220, 3, 3],
  );
});

test('ignores strays and releases what is still held', () => {
  const recording = new Recording(30);
  recording.add(key(4, false), 0); // pressed before the recording
  recording.add(key(4, true), 10);
  recording.add(key(4, true), 20); // keyboard repeat
  const steps = recording.finish();
  assert.deepEqual(steps, [
    { ...key(4, true), delay: 30 },
    { ...key(4, false), delay: 30 },
  ]);
});

test('a full macro still releases every key', () => {
  const recording = new Recording(null);
  let time = 0;
  recording.add(key(100, true), time++);
  let code = 4;
  while (recording.add(key(code, true), time++)) recording.add(key(code++, false), time++);
  const steps = recording.finish();
  assert.ok(steps.length <= MACRO_STEPS && steps.length > MACRO_STEPS - 3);
  assert.equal(unreleased(steps).length, 0);
});
