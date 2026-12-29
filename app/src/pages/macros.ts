import { h, icon } from '../dom.ts';
import { t } from '../i18n.ts';
import { KEY_GROUPS, MOD_BITS, MOUSE, keyLabel, modLabel, repeatLabel, stepLabel } from '../keys.ts';
import {
  type Config,
  MACRO_SLOTS,
  MACRO_STEPS,
  type Macro,
  SIDE,
  type Step,
  TOP,
  buttonName,
  freeSlot,
  unreleased,
} from '../model.ts';
import { LONGEST_DELAY, SHORTEST_DELAY, isRecording, startRecording, stopRecording } from '../recorder.ts';
import { edit, layout, render, state } from '../state.ts';
import { ask, choice, header, iconButton, numberField, optionGroup, select, toast } from '../ui.ts';

let selected: number | null = null;
/** Milliseconds between recorded steps, or null for the real pauses. */
let fixedDelay: number | null = null;
const DEFAULT_DELAY = 30;

export function newMacro(): void {
  const slot = state.draft && freeSlot(state.draft.macros);
  if (slot === null) {
    toast(t('The mouse holds 15 macros at most.'), 'error');
    return;
  }
  edit((draft) => {
    let n = 1;
    while (draft.macros.some((m) => m.name === t('Macro {n}', { n }))) n++;
    draft.macros.push({ slot, name: t('Macro {n}', { n }), events: [] });
    draft.macros.sort((a, b) => a.slot - b.slot);
    selected = slot;
  });
}

export function macrosPage(config: Config): HTMLElement {
  const macro = config.macros.find((m) => m.slot === selected) ?? config.macros[0];
  const create = (): void => {
    stopRecording();
    newMacro();
  };
  const choose = (slot: number): void => {
    stopRecording();
    selected = slot;
    render();
  };
  return h(
    'div',
    { class: 'page' },
    header(
      t('Macros'),
      t('{n} of {max}. They are stored in the mouse.', { n: config.macros.length, max: MACRO_SLOTS }),
      h('button', { class: 'btn primary', 'data-key': 'new-macro', onclick: create }, icon('plus', 16), t('New macro')),
    ),
    macro
      ? h(
          'div',
          { class: 'split' },
          h(
            'div',
            { class: 'list macros' },
            ...config.macros.map((m) =>
              choice(
                `macro-${m.slot}`,
                m === macro,
                () => choose(m.slot),
                h('b', {}, m.name),
                h('small', {}, m.raw ? t('Unreadable') : t('{n} steps', { n: m.events.length })),
              ),
            ),
          ),
          editor(config, macro),
        )
      : h(
          'div',
          { class: 'empty' },
          icon('macro', 40),
          h('h2', {}, t('No macro')),
          h('p', { class: 'muted' }, t('Record keys and clicks, then give them to a button.')),
        ),
  );
}

function editor(config: Config, macro: Macro): HTMLElement {
  const users = [...SIDE, ...TOP].flatMap((id) => {
    const action = config.buttons[id]!;
    return action.type === 'macro' && action.slot === macro.slot
      ? [{ id, text: `${buttonName(id)} (${repeatLabel(action.repeat)})` }]
      : [];
  });
  const remove = async (): Promise<void> => {
    stopRecording();
    const text = users.length
      ? t('It will be removed from: {list}.', { list: users.map((u) => buttonName(u.id)).join(', ') })
      : t('No button uses it.');
    if ((await ask({ title: t('Delete “{name}”?', { name: macro.name }), text, confirm: t('Delete') })) === null)
      return;
    edit((draft) => {
      draft.macros = draft.macros.filter((m) => m.slot !== macro.slot);
      for (const { id } of users) draft.buttons[id] = { type: 'disable' };
      selected = null;
    });
  };
  return h(
    'section',
    { class: 'card' },
    h(
      'div',
      { class: 'row between' },
      macro.raw ? h('h2', {}, macro.name) : nameField(macro),
      iconButton('delete-macro', t('Delete the macro'), 'trash', () => void remove()),
    ),
    h(
      'p',
      { class: 'muted' },
      users.length
        ? t('Used by: {list}', { list: users.map((u) => u.text).join(', ') })
        : t('Not given to a button yet (Buttons page).'),
    ),
    ...(macro.raw
      ? [
          h(
            'p',
            { class: 'muted' },
            t(
              'OpenRedMouse cannot read this macro: it comes from another program, or a send was interrupted. It stays as it is until you delete it.',
            ),
          ),
        ]
      : [
          unreleased(macro.events).length > 0 &&
            h('p', { class: 'error' }, t('Macro “{name}”: a key is never released.', { name: macro.name })),
          recorder(macro),
          !isRecording() && stepsTable(macro),
        ]),
  );
}

function nameField(macro: Macro): HTMLElement {
  const name = h('input', {
    type: 'text',
    class: 'title-input',
    value: macro.name,
    maxlength: 14,
    'data-key': 'macro-name',
    'aria-label': t('Macro name'),
  });
  name.addEventListener('change', () =>
    edit(() => {
      macro.name = name.value.trim() || macro.name;
    }),
  );
  return name;
}

function recorder(macro: Macro): HTMLElement {
  if (isRecording()) {
    return h(
      'div',
      { class: 'recorder live' },
      h(
        'button',
        { class: 'btn danger', 'data-key': 'record', onclick: stopRecording },
        icon('stop', 16),
        t('Stop recording'),
      ),
      h(
        'div',
        { id: 'zone' },
        h('div', { id: 'live' }),
        h(
          'span',
          { class: 'muted' },
          t('Type your keys. Click in this frame to record a click. Stops by itself after 8 seconds without input.'),
        ),
      ),
    );
  }
  const start = (): void => {
    startRecording(
      '#zone',
      fixedDelay,
      (steps) => document.getElementById('live')?.replaceChildren(...steps.slice(-12).map(stepChip)),
      (steps) => {
        if (steps.length)
          edit(() => {
            macro.events = steps;
          });
        render();
      },
    );
    render();
  };
  const useFixed = h('input', { type: 'checkbox', checked: fixedDelay !== null, 'data-key': 'use-fixed' });
  useFixed.addEventListener('change', () => {
    fixedDelay = fixedDelay === null ? DEFAULT_DELAY : null;
    render();
  });
  const delay = numberField({
    key: 'fixed-delay',
    label: t('Delay in milliseconds'),
    min: SHORTEST_DELAY,
    max: 5000,
    value: fixedDelay ?? DEFAULT_DELAY,
    disabled: fixedDelay === null,
    change: (value) => {
      fixedDelay = value;
      render();
    },
  });
  return h(
    'div',
    { class: 'recorder' },
    h(
      'button',
      { class: 'btn primary', 'data-key': 'record', onclick: start },
      icon('record', 16),
      macro.events.length ? t('Record again') : t('Record'),
    ),
    h(
      'div',
      { class: 'row' },
      h('label', { class: 'check' }, useFixed, t('Same delay between steps')),
      delay,
      h('span', { class: 'muted' }, 'ms'),
    ),
  );
}

function stepChip(step: Step): HTMLElement {
  return h(
    'span',
    { class: `step ${step.down ? 'down' : 'up'}` },
    icon(step.down ? 'down' : 'up', 14),
    stepLabel(step, layout()),
  );
}

function stepsTable(macro: Macro): HTMLElement {
  const move = (from: number, to: number): void =>
    edit(() => {
      const [step] = macro.events.splice(from, 1);
      macro.events.splice(to, 0, step!);
    });
  const row = (step: Step, i: number): HTMLElement => {
    const delay = numberField({
      key: `delay-${i}`,
      label: t('Pause after step {n}, in milliseconds', { n: i + 1 }),
      min: 0,
      max: LONGEST_DELAY,
      value: step.delay,
      change: (value) =>
        edit(() => {
          step.delay = value;
        }),
    });
    return h(
      'div',
      { class: 'step-row' },
      h('span', { class: 'n' }, String(i + 1)),
      stepChip(step),
      h('span', { class: 'muted' }, step.down ? t('press') : t('release')),
      h('label', { class: 'wait' }, t('then'), delay, 'ms'),
      iconButton(`up-${i}`, t('Move up'), 'up', () => move(i, i - 1), i === 0),
      iconButton(`down-${i}`, t('Move down'), 'down', () => move(i, i + 1), i === macro.events.length - 1),
      iconButton(`remove-${i}`, t('Remove the step'), 'trash', () =>
        edit(() => {
          macro.events.splice(i, 1);
        }),
      ),
    );
  };
  return h(
    'div',
    { class: 'steps' },
    h(
      'div',
      { class: 'row between' },
      h('h3', {}, t('Steps')),
      h('span', { class: 'muted' }, t('{n} of {max}', { n: macro.events.length, max: MACRO_STEPS })),
    ),
    ...macro.events.map(row),
    addStep(macro),
  );
}

function addStep(macro: Macro): HTMLElement {
  const options = (kind: Step['kind'], items: [number, string][]): [string, string][] =>
    items.map(([code, label]) => [`${kind}:${code}`, label]);
  const content = [
    h('option', { value: '' }, t('Add a key or a click…')),
    optionGroup(
      t('Mouse'),
      options(
        'mouse',
        MOUSE.map(([code, label]) => [code, t(label)]),
      ),
    ),
    optionGroup(
      t('Modifiers'),
      options(
        'modifier',
        MOD_BITS.map((bit) => [bit, modLabel(bit)]),
      ),
    ),
    ...KEY_GROUPS.map(([group, keys]) =>
      optionGroup(
        t(group),
        options(
          'key',
          keys.map((k) => [k, keyLabel(k, layout())]),
        ),
      ),
    ),
  ];
  return select('add-step', t('Add a step'), '', content, (value) => {
    const [kind, code] = value.split(':') as [Step['kind'], string];
    if (macro.events.length + 2 > MACRO_STEPS) {
      toast(t('70 steps at most per macro.'), 'error');
      render();
      return;
    }
    const step = { kind, code: Number(code), delay: DEFAULT_DELAY };
    edit(() => macro.events.push({ down: true, ...step }, { down: false, ...step }));
  });
}
