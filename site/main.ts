import { fix } from '../src/fix.ts';
import { FORMATS, type Parsed, checkNumbers, extract, parseJson } from '../src/input.ts';
import { estimateTokens, lint } from '../src/lint.ts';
import { type Position, locate } from '../src/locate.ts';
import {
  ALL_TARGETS,
  type Finding,
  type Format,
  InputError,
  TARGETS,
  type Target,
} from '../src/model.ts';
import { type Verdict, matrix, nearest, printable } from '../src/report.ts';
import { SAMPLES } from './samples.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const source = $<HTMLTextAreaElement>('source');
const gutter = $('gutter');
const status = $('status');
const results = $('results');
const sample = $<HTMLSelectElement>('sample');
const from = $<HTMLSelectElement>('from');

type Child = Node | string | null | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | boolean | EventListener> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props))
    if (typeof v === 'function') el.addEventListener(k, v);
    else if (v !== false) el.setAttribute(k, v === true ? '' : v);
  // Text nodes only: nothing from the input is ever parsed as HTML.
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return el;
}

const SHORT: Record<Target, [string, string]> = {
  openai: ['OpenAI', 'strict off'],
  'openai-strict': ['OpenAI', 'strict'],
  anthropic: ['Anthropic', 'strict off'],
  'anthropic-strict': ['Anthropic', 'strict, to 5.5'],
  'anthropic-strict-later': ['Anthropic', 'strict, after 5.5'],
  gemini: ['Gemini', 'Schema object'],
  'gemini-json': ['Gemini', 'JSON Schema'],
  mcp: ['MCP', '2026-07-28'],
};
const WORD: Record<Verdict, string> = {
  rejected: 'rejected',
  ignored: 'ignored',
  undocumented: 'unlisted',
  advice: 'advice',
  heuristic: 'style',
  ok: 'ok',
};
const ORDER: Verdict[] = ['rejected', 'ignored', 'undocumented', 'advice', 'heuristic'];

let parsed: Parsed | null = null;
let findings: Finding[] = [];
let positions = new Map<string, Position>();
let filter: { tool: number | null; target: Target } | null = null;
let fixTarget: Target = 'openai-strict';
let allowChanges = false;

function check() {
  parsed = null;
  findings = [];
  const text = source.value;
  let error = '';
  if (text.trim())
    try {
      const p = extract(parseJson(text), (from.value || undefined) as Format | undefined);
      findings = lint(p);
      positions = locate(text);
      parsed = p;
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      error = e.message;
    }
  status.className = error ? 'error' : '';
  status.textContent = error
    ? error
    : parsed
      ? [
          `${parsed.detected}, ${parsed.tools.length} tool${parsed.tools.length === 1 ? '' : 's'}, about ${parsed.tools.reduce((a, t) => a + estimateTokens(t), 0)} tokens (estimate).`,
          ...parsed.notes.map((n) =>
            n.replace('Pass --from gemini-interactions', 'Change "Read as"'),
          ),
        ].join(' ')
      : 'Paste tool definitions, or choose a sample.';
  drawGutter();
  drawResults(error);
}

function drawGutter() {
  const worst = new Map<number, Verdict>();
  for (const f of findings) {
    const { line } = nearest(positions, f.pointer);
    const have = worst.get(line);
    if (!have || ORDER.indexOf(f.effect) < ORDER.indexOf(have)) worst.set(line, f.effect);
  }
  const lines = source.value.split('\n').length;
  gutter.replaceChildren(
    ...Array.from({ length: lines }, (_, i) => {
      const v = worst.get(i + 1);
      return h('div', v ? { class: v } : {}, String(i + 1));
    }),
  );
  gutter.scrollTop = source.scrollTop;
}

function goTo(line: number) {
  const lines = source.value.split('\n');
  const start = lines.slice(0, line - 1).reduce((a, l) => a + l.length + 1, 0);
  source.focus();
  source.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
  const height = parseFloat(getComputedStyle(source).lineHeight);
  source.scrollTop = Math.max(0, (line - 4) * height);
  source.scrollLeft = 0;
}

const shown = () =>
  findings.filter(
    (f) =>
      !filter ||
      (f.targets.includes(filter.target) && (filter.tool === null || f.toolIndex === filter.tool)),
  );

function drawResults(error = '') {
  if (!parsed) {
    results.replaceChildren(
      h(
        'p',
        { class: 'empty' },
        error
          ? 'Results appear here once the text on the left can be read.'
          : 'No tools yet. Results appear here as you type.',
      ),
    );
    return;
  }
  results.replaceChildren(drawTable(parsed), drawFindings(), drawFix());
}

function drawTable(p: Parsed) {
  const pick = (tool: number | null, target: Target) => () => {
    filter = filter?.tool === tool && filter.target === target ? null : { tool, target };
    drawResults();
    results.querySelector<HTMLElement>(`[data-cell="${tool}:${target}"]`)?.focus();
  };
  const button = (tool: number | null, target: Target, label: string, ...inner: Child[]) =>
    h(
      'button',
      {
        type: 'button',
        'data-cell': `${tool}:${target}`,
        'aria-pressed': String(filter?.tool === tool && filter.target === target),
        ...(label ? { 'aria-label': label } : {}),
        click: pick(tool, target),
      },
      ...inner,
    );
  return h(
    'div',
    {
      class: 'scroll',
      tabindex: '0',
      role: 'region',
      'aria-label': 'Result per tool and provider',
    },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, 'Tool'),
          ...ALL_TARGETS.map((t) =>
            h(
              'th',
              { scope: 'col', title: TARGETS[t] },
              button(null, t, '', h('b', {}, SHORT[t][0]), ' ', h('span', {}, SHORT[t][1])),
            ),
          ),
        ),
      ),
      h(
        'tbody',
        {},
        ...matrix(p, findings).map((row) => {
          const name = row.tool ? printable(row.tool.name) || '(no name)' : 'All tools together';
          return h(
            'tr',
            {},
            h('th', { scope: 'row' }, name),
            ...row.cells.map((c) =>
              h(
                'td',
                { class: c.verdict },
                c.verdict === 'ok'
                  ? 'ok'
                  : button(
                      row.tool?.index ?? -1,
                      c.target,
                      `${name}, ${SHORT[c.target].join(', ')}: ${WORD[c.verdict]}, ${c.count} finding${c.count === 1 ? '' : 's'}`,
                      h('span', { class: 'word' }, WORD[c.verdict]),
                    ),
              ),
            ),
          );
        }),
      ),
    ),
  );
}

function drawFindings() {
  const list = shown();
  const what = filter
    ? `${list.length} for ${SHORT[filter.target].join(', ')}`
    : `${list.length} finding${list.length === 1 ? '' : 's'}`;
  // A large file can have thousands; the page stays responsive and says what it left out.
  const cap = 200;
  return h(
    'section',
    { 'aria-labelledby': 'findings-title' },
    h(
      'div',
      { class: 'bar' },
      h('h2', { id: 'findings-title' }, what),
      filter
        ? h(
            'button',
            {
              type: 'button',
              click: () => {
                filter = null;
                drawResults();
              },
            },
            'Show all',
          )
        : null,
    ),
    list.length
      ? h('ol', { class: 'findings' }, ...list.slice(0, cap).map(drawFinding))
      : h(
          'p',
          { class: 'empty' },
          'Nothing to report. The rules cover only what the cited pages say.',
        ),
    list.length > cap
      ? h('p', {}, `Showing the first ${cap}. Use the command line for the rest.`)
      : null,
  );
}

function drawFinding(f: Finding) {
  const { line } = nearest(positions, f.pointer);
  return h(
    'li',
    { class: f.effect },
    h('button', { type: 'button', class: 'line', click: () => goTo(line) }, `Line ${line}`),
    h(
      'div',
      {},
      h(
        'p',
        {},
        h('span', { class: 'word' }, WORD[f.effect]),
        f.tool === null ? ' ' : h('b', {}, ` ${printable(f.tool) || '(no name)'} `),
        printable(f.message),
      ),
      h(
        'p',
        { class: 'meta' },
        f.targets.length ? f.targets.map((t) => SHORT[t].join(' ')).join('; ') + '. ' : '',
        f.source
          ? h(
              'a',
              {
                href: f.source.url,
                target: '_blank',
                rel: 'noreferrer noopener',
              },
              `${new URL(f.source.url).hostname}, read ${f.source.checked}`,
            )
          : 'Judgement of this tool, not a provider rule.',
        ' ',
        h('code', {}, f.rule),
      ),
      f.source &&
        h(
          'details',
          { class: 'meta' },
          h('summary', {}, 'What the page says'),
          h('q', {}, f.source.quote),
        ),
    ),
  );
}

function drawFix() {
  const doc = (parsed as Parsed).doc;
  const select = h(
    'select',
    {
      id: 'fix-target',
      change: (e) => {
        fixTarget = (e.target as HTMLSelectElement).value as Target;
        redraw('fix-target');
      },
    },
    ...ALL_TARGETS.map((t) =>
      h('option', { value: t, selected: t === fixTarget }, SHORT[t].join(', ')),
    ),
  );
  const box = h('input', {
    type: 'checkbox',
    id: 'fix-changes',
    checked: allowChanges,
    change: (e) => {
      allowChanges = (e.target as HTMLInputElement).checked;
      redraw('fix-changes');
    },
  });
  const redraw = (focus: string) => {
    section.replaceWith(drawFix());
    document.getElementById(focus)?.focus();
  };
  const body: Child[] = [];
  try {
    const r = fix(doc, fixTarget, {
      allowChanges,
      ...(from.value ? { from: from.value as Format } : {}),
    });
    if (r.applied.length) checkNumbers(source.value);
    const left = lint(extract(r.doc, (from.value || undefined) as Format | undefined), {
      targets: [fixTarget],
      quality: false,
    }).filter((f) => f.severity !== 'info').length;
    body.push(
      h(
        'p',
        { id: 'fix-summary' },
        r.applied.length
          ? `${r.applied.length} rewrite${r.applied.length === 1 ? '' : 's'}. `
          : 'No rewrites to apply. ',
        r.held ? `${r.held} held back because they change what the schema accepts. ` : '',
        left
          ? `${left} finding${left === 1 ? '' : 's'} left afterwards.`
          : 'No errors or warnings left for this target.',
      ),
    );
    if (r.applied.length)
      body.push(
        h(
          'ul',
          { class: 'rewrites' },
          ...r.applied
            .slice(0, 200)
            .map((a) =>
              h(
                'li',
                { class: a.kind },
                h('b', {}, a.kind === 'safe' ? 'Same meaning. ' : 'Meaning changes. '),
                `${printable(a.note)} `,
                h('code', {}, printable(a.pointer)),
              ),
            ),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'primary',
            click: () => {
              source.value = JSON.stringify(r.doc, null, 2);
              source.scrollTop = 0;
              filter = null;
              check();
              source.focus();
            },
          },
          'Put the rewritten definitions in the editor',
        ),
      );
    if (r.withheld.length)
      body.push(
        h('p', {}, 'Not rewritten, because it could not be shown to be right:'),
        h(
          'ul',
          { class: 'rewrites' },
          ...r.withheld
            .slice(0, 200)
            .map((w) =>
              h('li', {}, `${printable(w.reason)} `, h('code', {}, printable(w.pointer))),
            ),
        ),
      );
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    body.push(h('p', { class: 'error' }, `Not rewritten: ${e.message}`));
  }
  const section: HTMLElement = h(
    'section',
    { class: 'fix', 'aria-labelledby': 'fix-title' },
    h('h2', { id: 'fix-title' }, 'Rewrite'),
    h(
      'div',
      { class: 'controls' },
      h('label', {}, 'For ', select),
      h('label', {}, box, ' Also apply rewrites that change what the schema accepts'),
    ),
    ...body,
  );
  return section;
}

for (const [i, [name]] of SAMPLES.entries()) sample.append(h('option', { value: String(i) }, name));
sample.append(h('option', { value: '' }, 'Empty'));
for (const [value, name] of Object.entries(FORMATS)) from.append(h('option', { value }, name));

const load = () => {
  const chosen = SAMPLES[Number(sample.value)];
  source.value = sample.value && chosen ? JSON.stringify(chosen[1], null, 2) : '';
  source.scrollTop = 0;
  filter = null;
  check();
};
let timer = 0;
source.addEventListener('input', () => {
  drawGutter();
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    filter = null;
    check();
  }, 200);
});
source.addEventListener('scroll', () => {
  gutter.scrollTop = source.scrollTop;
});
sample.addEventListener('change', load);
from.addEventListener('change', check);
sample.value = '0';
load();
