/** Work must stay close to linear up to the documented limits. The time limits leave room for CI. */
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { fix } from '../src/fix.ts';
import { extract } from '../src/input.ts';
import { lint } from '../src/lint.ts';
import type { Json, JsonObject } from '../src/model.ts';
import { toText } from '../src/report.ts';
import { obj, tool } from './fixtures.ts';

const timed = (f: () => unknown) => {
  const start = performance.now();
  f();
  return performance.now() - start;
};
const times = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const props = (n: number, f: (i: number) => Json) =>
  Object.fromEntries(times(n, (i) => [`k${i}`, f(i)]));

describe('large input within the limits', () => {
  const inputs: [string, JsonObject][] = [
    [
      '8,000 discriminated branches',
      obj({
        oneOf: times(8000, (i) => ({
          type: 'object',
          properties: { k: { const: `v${i}` } },
          required: ['k'],
          additionalProperties: false,
        })),
      }),
    ],
    [
      '40 branches with 4,000 values each',
      obj({ oneOf: times(40, (i) => ({ enum: times(4000, (j) => `${i}-${j}`) })) }),
    ],
    ['8,000 branches that overlap', obj({ oneOf: times(8000, () => ({ minLength: 1 })) })],
    ['15,000 optional properties', { type: 'object', properties: props(15_000, () => ({})) }],
    [
      '30,000 required, 30,000 defined',
      {
        type: 'object',
        properties: props(30_000, () => ({ const: 1 })),
        required: times(30_000, (i) => `k${29_999 - i}`),
      },
    ],
    [
      '5,000 parts in an allOf',
      obj({
        allOf: times(5000, (i) => ({
          type: 'object',
          properties: { [`k${i}`]: { type: 'string' } },
          required: [`k${i}`],
        })),
      }),
    ],
    [
      '2,000 references and 30,000 constants',
      {
        type: 'object',
        properties: { ...props(2000, () => ({ $ref: '#/$defs/a' })), c: obj({ enum: [1] }) },
        $defs: { a: { type: 'object', properties: props(20_000, () => ({ const: 1 })) } },
      },
    ],
  ];
  it.each(inputs)(
    '%s',
    (_name, schema) => {
      const parsed = extract([tool(schema)]);
      expect(timed(() => lint(parsed))).toBeLessThan(10_000);
      for (const target of ['openai-strict', 'anthropic-strict', 'gemini'] as const)
        expect(timed(() => fix(parsed.doc, target, { allowChanges: true }))).toBeLessThan(20_000);
    },
    120_000,
  );

  it('2,000 tools with findings, as text', () => {
    const parsed = extract(
      times(2000, (i) =>
        tool({ type: 'object', properties: props(10, () => ({ const: i })) }, { name: `t${i}` }),
      ),
    );
    const findings = lint(parsed);
    const report = { file: 'a', parsed, findings, positions: new Map() };
    expect(timed(() => toText([report], ['openai', 'gemini', 'mcp']))).toBeLessThan(10_000);
  }, 120_000);
});

describe('malformed keywords', () => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false, logger: false });
  const list: JsonObject[] = [
    ...['strin', 'String', '', 1, null, [], ['string', 'string'], ['strin'], {}].map(
      (type) => ({ type }) as JsonObject,
    ),
    ...['a', null, {}].map((x) => ({ enum: x }) as JsonObject),
    ...['a', [1], ['a', 'a'], true].map((x) => ({ required: x }) as JsonObject),
    ...[[], 'a', { a: 'string' }, { a: 1 }].map((x) => ({ properties: x }) as JsonObject),
    ...[[], 'a', { a: null }].map((x) => ({ $defs: x }) as JsonObject),
    ...['a', [], [{ type: 'string' }]].map((x) => ({ items: x }) as JsonObject),
    ...['anyOf', 'allOf', 'oneOf', 'prefixItems'].flatMap((k) => [
      { [k]: [] },
      { [k]: {} },
      { [k]: ['a'] },
    ]),
    ...['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'].flatMap((k) => [
      { [k]: '1' },
      { [k]: true },
    ]),
    ...[0, -1, '2'].map((x) => ({ multipleOf: x })),
    ...[
      'minLength',
      'maxLength',
      'minItems',
      'maxItems',
      'minProperties',
      'maxProperties',
      'minContains',
      'maxContains',
    ].flatMap((k) => [{ [k]: -1 }, { [k]: 1.5 }, { [k]: '1' }]),
    ...['pattern', 'format', 'title', 'description', '$ref', '$comment'].map((k) => ({ [k]: 1 })),
    ...['uniqueItems', 'deprecated', 'readOnly', 'writeOnly'].map((k) => ({ [k]: 'true' })),
    ...[
      'not',
      'if',
      'then',
      'else',
      'contains',
      'additionalProperties',
      'propertyNames',
      'unevaluatedItems',
      'unevaluatedProperties',
      'contentSchema',
    ].map((k) => ({ [k]: 'a' })),
    { dependentRequired: { a: 'b' } },
    { dependentRequired: ['a'] },
    { dependentSchemas: { a: ['b'] } },
    { patternProperties: { a: 1 } },
    { examples: 'a' },
    // Fine:
    ...['string', 'null', ['string', 'null']].map((type) => ({ type }) as JsonObject),
    { enum: ['a'] },
    { enum: [] },
    { required: [] },
    { properties: { a: true, b: {} } },
    { items: false },
    { additionalProperties: true },
    { minItems: 0, maxItems: 2, multipleOf: 0.5, minimum: -1.5 },
    { dependentRequired: { a: ['b'] } },
    { const: null, default: 1, examples: [] },
    { 'x-own': 1, unknown: 'a' },
  ];
  it.each(list.map((s) => [JSON.stringify(s), s] as const))('%s', (_text, s) => {
    const found = lint(extract([tool(obj(s))]), { targets: ['mcp'], quality: false });
    const reported = found.some((f) => f.rule === 'mcp/invalid-schema');
    expect(reported).toBe(!ajv.validateSchema(obj(s)));
  });

  it('reads the forms an older dialect allows', () => {
    const s = (extra: JsonObject) =>
      lint(extract([tool({ ...obj({ type: 'array', items: [{ type: 'string' }] }), ...extra })]), {
        targets: ['mcp'],
        quality: false,
      }).filter((f) => f.rule === 'mcp/invalid-schema');
    expect(s({})).toHaveLength(1);
    expect(s({ $schema: 'http://json-schema.org/draft-07/schema#' })).toEqual([]);
  });
});
