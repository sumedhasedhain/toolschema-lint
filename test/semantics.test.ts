/**
 * Checks the claim behind --fix against an independent validator (Ajv, JSON Schema 2020-12):
 * a rewrite marked safe accepts and rejects the same values, and one marked "changes" really
 * does differ on some value.
 */
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { fix } from '../src/fix.ts';
import { extract } from '../src/input.ts';
import { lint } from '../src/lint.ts';
import { ALL_TARGETS, type Json, type JsonObject, type Target } from '../src/model.ts';
import { RULES } from '../src/rules.ts';
import { FIXTURES, obj, tool } from './fixtures.ts';

const newAjv = () => new Ajv2020({ strict: false, validateFormats: false, logger: false });
// A new instance compiles the meta-schemas again, which is most of the time these tests take.
const shared = newAjv();
const accepts = (schema: Json) => {
  const named = /"\$(id|anchor|dynamicAnchor)"/.test(JSON.stringify(schema));
  return (named ? newAjv() : shared).compile(schema as object) as (v: unknown) => boolean;
};
/** The schema as plain JSON Schema reads it, where nullable is an unknown keyword. Ajv knows it. */
const withoutNullable = (v: Json): Json =>
  Array.isArray(v)
    ? v.map(withoutNullable)
    : typeof v === 'object' && v !== null
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => k !== 'nullable')
            .map(([k, x]) => [k, withoutNullable(x)]),
        )
      : v;
const schemaOf = (doc: Json) => (doc as JsonObject[])[0]?.input_schema as Json;

/** Runs the rewrites on `schema` as the type of parameter p, and returns both versions. */
function rewrite(
  schema: JsonObject,
  target: Target,
  allowChanges = false,
  defs?: JsonObject,
  extra: JsonObject = {},
) {
  const before = [tool(obj(schema, { ...(defs ? { $defs: defs } : {}), ...extra }))];
  const result = fix(before, target, { allowChanges });
  return { before: schemaOf(before), after: schemaOf(result.doc), ...result };
}

const VALUES: Json[] = [
  ...[null, true, false, 0, 1, 2, 3, 4, 5, 6, 10, -1, 1.5, 2.5],
  ...['', 'a', 'b', 'ab', 'abc', 'x', '1', 'aaaaaaaa'],
  ...[[], [1], [1, 1], ['a'], ['a', 'b'], ['a', 'a'], [null], [[]]],
  ...[{}, { a: 1 }, { a: 'a' }, { b: 'b' }, { a: 'a', b: 'b' }, { k: 'x' }, { k: 'y', n: 1 }],
  ...[{ k: 'x', n: 1 }, { k: 'y' }, { a: null }, { z: 1 }, { a: { a: 'a' } }],
  ...[
    { a: 'a', k: 'x' },
    { a: 1, k: 1 },
    { a: null, k: null },
    { a: 'a', b: 1 },
  ],
];
const verdicts = (schema: Json) => {
  const ok = accepts(schema);
  return VALUES.map((v) => ok({ p: v }));
};
/** Both readings of nullable, except where the target itself defines nullable. */
const readings = (schema: Json, target: Target) =>
  target === 'gemini'
    ? verdicts(schema)
    : [...verdicts(schema), ...verdicts(withoutNullable(schema))];

describe('safe rewrites accept and reject the same values', () => {
  const branch = (k: string, extra: JsonObject = {}): JsonObject => ({
    type: 'object',
    properties: { k: { const: k }, ...extra },
    required: ['k'],
  });
  const cases: [string, Target, JsonObject, JsonObject?][] = [
    ['const to enum', 'gemini', { const: 'x' }],
    ['nullable type array', 'gemini', { type: ['string', 'null'] }],
    ['null inside an enum', 'gemini', { type: ['string', 'null'], enum: ['a', null] }],
    ['several types', 'gemini', { type: ['string', 'integer', 'null'] }],
    ['one-item type array', 'gemini', { type: ['string'] }],
    ['exclusive bounds', 'gemini', { type: 'integer', exclusiveMinimum: 1, exclusiveMaximum: 4.5 }],
    ['exclusive and inclusive', 'gemini', { type: 'integer', exclusiveMinimum: 1, minimum: 3 }],
    ['inlined $ref', 'gemini', { $ref: '#/$defs/a' }, { a: { type: 'string', minLength: 2 } }],
    [
      'chained $ref',
      'gemini',
      { type: 'array', items: { $ref: '#/$defs/a' } },
      { a: { anyOf: [{ $ref: '#/$defs/b' }, { type: 'null' }] }, b: { type: 'string' } },
    ],
    ['oneOf by type', 'openai-strict', { oneOf: [{ type: 'string' }, { type: 'integer' }] }],
    ['oneOf by const', 'openai-strict', { oneOf: [{ const: 'a' }, { enum: ['b', 1] }] }],
    ['oneOf by discriminator', 'gemini-json', { oneOf: [branch('x'), branch('y')] }],
    ['single allOf', 'openai-strict', { allOf: [{ type: 'string', maxLength: 2 }] }],
    [
      'disjoint allOf',
      'openai-strict',
      { allOf: [{ type: 'string' }, { minLength: 1 }, { maxLength: 2 }] },
    ],
    [
      'allOf of objects',
      'gemini-json',
      {
        allOf: [
          { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
          { type: 'object', properties: { b: { type: 'string' } }, required: ['b'] },
        ],
      },
    ],
    [
      'type beside anyOf',
      'anthropic-strict',
      { type: 'string', anyOf: [{ enum: ['a'] }, { pattern: 'b' }] },
    ],
    ['null type that the enum refuses', 'gemini', { type: ['string', 'null'], enum: ['a', 'b'] }],
    ['null type that the const refuses', 'gemini', { type: ['string', 'null'], const: 'a' }],
    [
      'optional property moved last',
      'anthropic-strict',
      {
        type: 'object',
        properties: { b: { type: 'string' }, a: { type: 'string' } },
        required: ['a'],
        additionalProperties: false,
      },
    ],
    ['annotations', 'gemini', { type: 'string', examples: ['a'], $comment: 'c', 'x-order': 1 }],
    ['type of const', 'openai-strict', { const: 'x' }],
    ['type of enum', 'openai-strict', { enum: ['a', 1, 1.5, null] }],
    ['open object', 'gemini', { type: 'object', additionalProperties: true }],
  ];
  it.each(cases)('%s (%s)', (_name, target, schema, defs) => {
    const r = rewrite(schema, target, false, defs);
    expect(r.applied.length).toBeGreaterThan(0);
    expect(r.applied.every((a) => a.kind === 'safe')).toBe(true);
    expect(readings(r.after, target)).toEqual(readings(r.before, target));
    // At least one value each way, or the comparison would prove nothing.
    expect(new Set(verdicts(r.before)).size).toBe(2);
  });
});

describe('look-alikes are not called safe', () => {
  const cases: [string, Target, JsonObject][] = [
    ['overlapping oneOf', 'openai-strict', { oneOf: [{ type: 'integer' }, { type: 'number' }] }],
    [
      'oneOf with an optional discriminator',
      'openai-strict',
      {
        oneOf: [
          { type: 'object', properties: { k: { type: 'string', const: 'x' } } },
          { type: 'object', properties: { k: { type: 'string', const: 'y' } } },
        ],
      },
    ],
    ['exclusiveMinimum on number', 'gemini', { type: 'number', exclusiveMinimum: 1 }],
    ['maximum', 'anthropic-strict', { type: 'integer', maximum: 4 }],
    ['maxItems', 'anthropic-strict', { type: 'array', maxItems: 1 }],
    ['minItems', 'anthropic-strict', { type: 'array', minItems: 2 }],
    ['pattern', 'anthropic-strict', { type: 'string', pattern: '^(?!a)' }],
    [
      'optional property',
      'openai-strict',
      { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false },
    ],
    [
      'open object with properties',
      'openai-strict',
      { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
    ],
  ];
  it.each(cases)('%s (%s)', (_name, target, schema) => {
    const held = rewrite(schema, target);
    expect(held.held).toBeGreaterThan(0);
    expect(held.after).toEqual(held.before);
    const r = rewrite(schema, target, true);
    expect(r.applied.some((a) => a.kind === 'changes' && a.note.length > 20)).toBe(true);
    expect(verdicts(r.after)).not.toEqual(verdicts(r.before));
  });

  it('leaves an allOf alone when the parts would read each other', () => {
    const closed = (k: string): JsonObject => ({
      properties: { [k]: { type: 'string' } },
      additionalProperties: false,
    });
    expect(rewrite({ allOf: [closed('a'), closed('b')] }, 'openai-strict').applied).toEqual([]);
    const clash = { allOf: [{ minLength: 1 }, { minLength: 2 }] };
    expect(rewrite(clash, 'openai-strict').applied).toEqual([]);
  });
});

describe('schemas where a rewrite cannot be shown to be safe', () => {
  const str: JsonObject = { type: 'string' };
  const cases: [string, Target, JsonObject, JsonObject | undefined, JsonObject?][] = [
    [
      'a $ref under dependencies',
      'gemini',
      { type: 'object', dependencies: { a: { $ref: '#/$defs/x' } } },
      { x: { required: ['b'] } },
    ],
    [
      'a $ref under contentSchema',
      'gemini',
      { type: 'string', contentSchema: { $ref: '#/$defs/x' } },
      { x: str },
    ],
    [
      'a $ref behind a keyword nobody knows',
      'gemini',
      { type: 'object', properties: { a: { $ref: '#/x-types/t' } } },
      { x: str },
      { 'x-types': { t: { type: 'array', items: { $ref: '#/$defs/x' } } } },
    ],
    ['a $ref to an $id', 'gemini', { $ref: 'a.json' }, { a: { $id: 'a.json', ...str } }],
    ['a $ref to an $anchor', 'gemini', { $ref: '#here' }, { a: { $anchor: 'here', ...str } }],
    [
      'a definition with an $anchor, used twice',
      'gemini',
      { type: 'object', properties: { a: { $ref: '#/$defs/a' }, b: { $ref: '#/$defs/a' } } },
      { a: { $anchor: 'here', ...str } },
    ],
    [
      'a definition with its own $id and $defs',
      'gemini',
      { $ref: '#/$defs/a' },
      {
        a: {
          $id: 'a.json',
          type: 'object',
          properties: { a: { $ref: '#/$defs/z' } },
          $defs: { z: { type: 'integer' } },
        },
        z: str,
      },
    ],
    [
      'additionalProperties: true under unevaluatedProperties',
      'gemini',
      {
        type: 'object',
        unevaluatedProperties: false,
        anyOf: [{ type: 'object', additionalProperties: true }],
      },
      undefined,
    ],
    [
      'the same through a definition',
      'gemini',
      { $ref: '#/$defs/open', unevaluatedProperties: false },
      { open: { type: 'object', additionalProperties: true } },
    ],
    [
      'an allOf that an $id is resolved through',
      'openai-strict',
      { type: 'object', properties: { a: { allOf: [str] }, b: { $ref: 'r.json#/allOf/0' } } },
      undefined,
      { $id: 'r.json', allOf: [{ type: 'object' }] },
    ],
  ];
  it.each(cases)('%s (%s)', (_name, target, schema, defs, extra) => {
    const r = rewrite(schema, target, false, defs, extra);
    expect(verdicts(r.after)).toEqual(verdicts(r.before));
    // Either the reference could be inlined first, or something was held back with a reason.
    if (r.withheld.length === 0) expect(JSON.stringify(r.after)).not.toContain('$ref');
    for (const w of r.withheld) expect(w.reason.length).toBeGreaterThan(20);
    // With --allow-changes the meaning may change, but every reference must still resolve.
    accepts(rewrite(schema, target, true, defs, extra).after);
  });

  it('does not rewrite a schema that a validator would refuse to read', () => {
    const r = rewrite({ const: 'x', required: 'x' }, 'gemini');
    expect(r.applied).toEqual([]);
    expect(r.withheld[0]?.reason).toMatch(/not valid JSON Schema/);
  });

  it('keeps null out of a union it cannot rewrite', () => {
    const r = rewrite({ type: ['string', 'null'], anyOf: [{ enum: ['a'] }] }, 'gemini');
    expect(verdicts(r.after)).toEqual(verdicts(r.before));
    expect(JSON.stringify(r.after)).not.toContain('nullable');
  });

  it('keeps an old dialect that the schema depends on', () => {
    const old: JsonObject = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      properties: { a: { type: 'array', items: [str] } },
    };
    const kept = fix([tool(old)], 'gemini');
    expect((schemaOf(kept.doc) as JsonObject).$schema).toBeDefined();
    const plain = fix([tool({ ...old, properties: { a: str } })], 'gemini');
    expect((schemaOf(plain.doc) as JsonObject).$schema).toBeUndefined();
  });
});

describe('closing objects never makes a schema impossible to satisfy', () => {
  const str: JsonObject = { type: 'string' };
  const part = (k: string, type = 'string'): JsonObject => ({
    type: 'object',
    properties: { [k]: { type } },
    required: [k],
  });
  const both = { a: 'x', b: 1 };
  const cases: [string, JsonObject, Json, boolean, JsonObject?][] = [
    ['allOf', { allOf: [part('a'), part('b', 'integer')] }, both, true],
    ['allOf beside properties', { ...part('a'), allOf: [part('b', 'integer')] }, both, true],
    [
      'allOf that cannot be merged',
      {
        allOf: [
          part('a'),
          { ...part('b', 'integer'), properties: { a: { type: 'string', pattern: 'x' }, b: {} } },
        ],
      },
      both,
      false,
    ],
    [
      'anyOf branches that add keys',
      { ...part('a'), anyOf: [part('b', 'integer'), part('c')] },
      both,
      false,
    ],
    [
      'then that adds keys',
      { ...part('a'), if: { required: ['a'] }, then: part('b', 'integer') },
      both,
      false,
    ],
    [
      'dependentSchemas',
      { ...part('a'), dependentSchemas: { a: part('b', 'integer') } },
      both,
      false,
    ],
    ['dependencies', { ...part('a'), dependencies: { a: part('b', 'integer') } }, both, false],
    ['not', { ...part('a'), not: part('z') }, { a: 'x' }, false],
    [
      'definitions combined by allOf',
      { allOf: [{ $ref: '#/$defs/base' }, part('b', 'integer')] },
      both,
      false,
      { base: part('a') },
    ],
    [
      'a definition used beside properties',
      { $ref: '#/$defs/base', ...part('b', 'integer') },
      both,
      false,
      { base: part('a') },
    ],
    [
      'a union in a definition used by allOf',
      { allOf: [{ $ref: '#/$defs/u' }, part('b', 'integer')] },
      both,
      false,
      { u: { anyOf: [part('a'), part('c')] } },
    ],
    ['a required key that is not listed', { ...part('a'), required: ['a', 'b'] }, both, false],
    [
      'an optional property that two parts share',
      {
        allOf: [
          { type: 'object', properties: { a: str } },
          { type: 'object', properties: { a: str, b: { type: 'integer' } }, required: ['b'] },
        ],
      },
      both,
      true,
    ],
    [
      'an optional property that a union beside it defines differently',
      {
        type: 'object',
        properties: { a: { type: 'integer' }, b: { type: 'integer' } },
        required: ['b'],
        anyOf: [{ properties: { a: str, b: {} }, required: ['b'] }],
      },
      { b: 1 },
      false,
    ],
    ['a plain union', { anyOf: [part('a'), part('b', 'integer')] }, { a: 'x' }, true],
  ];
  for (const target of ['openai-strict', 'anthropic-strict', 'anthropic-strict-later'] as const)
    it.each(cases)(`%s (${target})`, (_name, schema, value, clean, defs) => {
      const r = rewrite(schema, target, true, defs);
      expect(accepts(r.before)({ p: value })).toBe(true);
      const dropsNot = JSON.stringify(schema).includes('"not"');
      expect(accepts(r.after)({ p: value }), JSON.stringify(r.after)).toBe(true);
      const left = lint(extract(r.doc), { targets: [target], quality: false });
      if (clean) expect(left).toEqual([]);
      // What could not be closed must still be reported.
      else if (!dropsNot) expect(left.map((f) => f.severity)).toContain('error');
    });

  it('reports parts that already exclude each other', () => {
    const closed = (k: string) => ({ ...part(k), additionalProperties: false });
    const doc = [tool(obj({ allOf: [closed('a'), closed('b')] }))];
    const rules = lint(extract(doc), { targets: ['anthropic-strict'], quality: false });
    expect(rules.map((f) => f.rule)).toContain('anthropic-strict/all-of');
  });
});

describe('references into a part that a rewrite would move', () => {
  const str: JsonObject = { type: 'string' };
  const two = (a: JsonObject, ref: string): JsonObject => ({
    type: 'object',
    properties: { a, b: { $ref: ref } },
    required: ['b'],
    additionalProperties: false,
  });
  const cases: [string, Target, JsonObject][] = [
    [
      'oneOf',
      'anthropic-strict',
      two({ oneOf: [str, { type: 'integer' }] }, '#/properties/a/oneOf/0'),
    ],
    ['allOf', 'openai-strict', two({ allOf: [str] }, '#/properties/a/allOf/0')],
    [
      'anyOf that gains a type',
      'gemini-json',
      two({ type: 'string', anyOf: [{ enum: ['x', 1] }] }, '#/properties/a/anyOf/0'),
    ],
    ['nested $defs', 'gemini', two({ type: 'array', $defs: { n: str } }, '#/properties/a/$defs/n')],
    [
      'removed not',
      'anthropic-strict',
      two({ type: 'integer', not: { type: 'string' } }, '#/properties/a/not'),
    ],
    [
      'property that gets wrapped',
      'openai-strict',
      two({ $defs: { n: str }, anyOf: [str], minLength: 1 }, '#/properties/a/$defs/n'),
    ],
    [
      'nullable that gets wrapped',
      'anthropic-strict-later',
      two(
        { type: 'string', nullable: true, enum: ['x'], $defs: { n: str } },
        '#/properties/a/$defs/n',
      ),
    ],
  ];
  it.each(cases)('%s (%s)', (_name, target, schema) => {
    for (const allowChanges of [false, true]) {
      const { doc } = fix([tool(schema)], target, { allowChanges });
      // Ajv throws if a reference points to nothing.
      const [before, after] = [accepts(schema), accepts(schemaOf(doc))];
      // With --allow-changes, `a` may have become required and nullable.
      const sent = after({ a: null, b: 0 }) || after({ a: null, b: 'x' }) ? { a: null } : {};
      for (const v of VALUES) expect(after({ ...sent, b: v })).toBe(before({ b: v }));
    }
  });
});

describe('nullable', () => {
  it('is not called safe to replace, because plain JSON Schema ignores it', () => {
    const schema: JsonObject = { type: 'string', nullable: true };
    expect(rewrite(schema, 'anthropic-strict-later')).toMatchObject({ applied: [], held: 1 });
    const r = rewrite(schema, 'anthropic-strict-later', true);
    expect(r.applied[0]?.note).toMatch(/JSON Schema/);
    expect(verdicts(r.after)).toEqual(verdicts(r.before));
    expect(verdicts(r.after)).not.toEqual(verdicts(withoutNullable(r.before)));
  });

  it('uses the form the provider documents when an enum would still refuse null', () => {
    const schema: JsonObject = { type: 'string', nullable: true, enum: ['a'] };
    expect(rewrite(schema, 'anthropic-strict-later').held).toBe(1);
    const r = rewrite(schema, 'anthropic-strict-later', true);
    expect(r.after).toEqual(obj({ anyOf: [{ type: 'string', enum: ['a'] }, { type: 'null' }] }));
  });
});

describe('random schemas', () => {
  // mulberry32: small, seeded, good enough to pick schema shapes.
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  function make(r: () => number, depth: number): JsonObject {
    const pick = <T>(list: T[]): T => list[Math.floor(r() * list.length)] as T;
    const sub = () => make(r, depth - 1);
    const leaf: (() => JsonObject)[] = [
      () => ({ type: 'string', ...(r() < 0.5 ? { minLength: 1 } : { maxLength: 2 }) }),
      () => ({ type: 'integer', exclusiveMinimum: pick([0, 1, 1.5]) }),
      () => ({ type: 'integer', minimum: 2, exclusiveMaximum: 5 }),
      () => ({ type: 'number', multipleOf: 0.5 }),
      () => ({ const: pick<Json>(['a', 1, null, 'x']) }),
      () => ({
        enum: pick<Json[]>([
          ['a', 'b'],
          [1, 'a'],
          ['a', null],
        ]),
      }),
      () => ({ type: ['string', 'null'] }),
      () => ({ type: ['string', 'null'], enum: ['a', null] }),
      () => ({ type: ['integer', 'string'] }),
      () => ({ type: 'string', nullable: true }),
      () => ({ $ref: pick(['#/$defs/s', '#/$defs/o']) }),
      () => ({ $ref: '#/$defs/s', description: 'A ref.' }),
      () => ({ $ref: pick(['#/$defs/m/oneOf/0', '#/$defs/m/oneOf/1/allOf/0']) }),
    ];
    const nested: (() => JsonObject)[] = [
      () => ({ oneOf: [sub(), sub()] }),
      () => ({ anyOf: [sub(), sub()] }),
      () => ({ allOf: [sub()] }),
      () => ({ allOf: [sub(), sub()] }),
      () => ({ type: pick(['string', 'integer']), anyOf: [{ enum: ['a', 1] }, { minimum: 3 }] }),
      () => ({ description: 'Both.', allOf: [{ type: 'string' }, { minLength: 1 }] }),
      () => ({ type: 'array', items: sub(), ...(r() < 0.5 ? { minItems: 1 } : {}) }),
      () => ({
        type: 'object',
        properties: { a: sub(), k: sub() },
        ...(r() < 0.5 ? { required: ['a'] } : {}),
        ...(r() < 0.5 ? { additionalProperties: pick([true, false]) } : {}),
      }),
      () => ({
        type: 'object',
        dependencies: pick<JsonObject>([{ a: ['b'] }, { a: { $ref: '#/$defs/o' } }, { a: sub() }]),
      }),
      () => ({
        type: 'object',
        unevaluatedProperties: false,
        anyOf: [{ type: 'object', additionalProperties: true, required: ['a'] }, sub()],
      }),
    ];
    return pick(depth > 0 ? [...nested, ...leaf.slice(0, 6)] : leaf)();
  }
  const defs: JsonObject = {
    s: { type: 'string', maxLength: 1 },
    o: { type: 'object', properties: { a: { $ref: '#/$defs/s' } }, required: ['a'] },
    m: { oneOf: [{ type: 'string' }, { allOf: [{ type: 'integer' }] }] },
  };
  // The same names, with one definition that opens its own scope.
  const scoped: JsonObject = {
    ...defs,
    o: {
      $id: 'o.json',
      type: 'object',
      properties: { a: { $ref: '#/$defs/s' } },
      required: ['a'],
      $defs: { s: { type: 'integer' } },
    },
  };
  const defsFor = (seed: number) => (seed % 5 ? defs : scoped);

  it.each(ALL_TARGETS)(
    'safe rewrites for %s never change a verdict',
    (target) => {
      let rewritten = 0;
      for (let seed = 0; seed < 300; seed++) {
        const r = rewrite(make(random(seed), 3), target, false, defsFor(seed));
        if (!r.applied.length) continue;
        rewritten++;
        expect(readings(r.after, target), `seed ${seed}`).toEqual(readings(r.before, target));
      }
      // The other targets have next to nothing to rewrite.
      if (target.includes('-') || target === 'gemini') expect(rewritten).toBeGreaterThan(50);
    },
    60_000,
  );

  it.each(['openai-strict', 'anthropic-strict'] as const)(
    'composed objects for %s can still be filled after all rewrites',
    (target) => {
      const r = random(8);
      const pick = <T>(list: T[]): T => list[Math.floor(r() * list.length)] as T;
      const object = (): JsonObject => {
        const keys = pick([['a'], ['b'], ['a', 'b'], ['c'], []]);
        return {
          type: 'object',
          properties: Object.fromEntries(
            keys.map((k) => [k, { type: pick(['string', 'integer']) }]),
          ),
          required: keys.filter(() => r() < 0.5),
          ...(r() < 0.15 ? { additionalProperties: false } : {}),
        };
      };
      const compose = (depth: number): JsonObject => {
        if (!depth || r() < 0.3)
          return r() < 0.15 ? { $ref: pick(['#/$defs/x', '#/$defs/y']) } : object();
        return {
          [pick(['allOf', 'allOf', 'anyOf', 'oneOf'])]: [compose(depth - 1), compose(depth - 1)],
          ...(r() < 0.4 ? object() : {}),
          ...(r() < 0.1 ? { if: { required: ['a'] }, then: object() } : {}),
        };
      };
      const some: (Json | undefined)[] = [undefined, null, 'x', 1];
      const values = some
        .flatMap((a) => some.flatMap((b) => some.map((c) => ({ a, b, c }))))
        .map((v) => ({ p: JSON.parse(JSON.stringify(v)) as Json }));
      let compared = 0;
      for (let i = 0; i < 1500; i++) {
        const defs = { x: object(), y: { anyOf: [object(), object()] } };
        const run = rewrite(compose(2), target, true, defs);
        if (!values.some(accepts(run.before))) continue;
        compared++;
        expect(values.some(accepts(run.after)), JSON.stringify(run.before)).toBe(true);
      }
      expect(compared).toBeGreaterThan(500);
    },
    60_000,
  );

  it.each(ALL_TARGETS)(
    'all rewrites for %s settle and are idempotent',
    (target) => {
      for (let seed = 0; seed < 150; seed++) {
        const doc = [tool(obj(make(random(seed), 3), { $defs: defsFor(seed) }))];
        for (const allowChanges of [false, true]) {
          const once = fix(doc, target, { allowChanges });
          const twice = fix(once.doc, target, { allowChanges });
          expect(twice.applied, `seed ${seed}`).toEqual([]);
          expect(twice.doc).toEqual(once.doc);
          accepts(schemaOf(once.doc));
        }
      }
    },
    60_000,
  );
});

describe('fixed fixtures', () => {
  // Rules whose finding only a person can resolve, so no rewrite is offered.
  const MANUAL = new Set([
    'openai/tool-name',
    'openai/tool-count',
    'openai/strict-omitted',
    'openai/invalid-schema',
    'openai-strict/invalid-schema',
    'openai-strict/root-object',
    'openai-strict/missing-type',
    'openai-strict/size-limits',
    'anthropic/tool-name',
    'anthropic/invalid-schema',
    'anthropic-strict/empty-object',
    'anthropic-strict/additional-properties',
    'anthropic-strict/all-of',
    'anthropic-strict/enum-values',
    'anthropic-strict/enum-case',
    'anthropic-strict/recursive',
    'anthropic-strict/root-ref',
    'anthropic-strict/external-ref',
    'anthropic-strict/request-limits',
    'anthropic-strict/request-limits-later',
    'gemini/tool-name',
    'gemini/description-required',
    'gemini/root-object',
    'gemini/tool-count',
    'mcp/tool-name',
    'mcp/invalid-schema',
    'mcp/composition-types',
    'mcp/root-object',
    'mcp/dialect',
    'mcp/remote-ref',
    'mcp/x-mcp-header',
  ]);
  const provider = RULES.filter((r) => r.targets.length);

  it.each(provider.filter((r) => !MANUAL.has(r.id)).map((r) => [r.id, r] as const))(
    '%s: the fixed schema passes its target',
    (id, rule) => {
      const target = rule.targets[0] as Target;
      const r = fix((FIXTURES[id] as { bad: Json }).bad, target, { allowChanges: true });
      expect(r.applied.length).toBeGreaterThan(0);
      expect(lint(extract(r.doc), { targets: [target], quality: false })).toEqual([]);
    },
  );

  it('still reports what it cannot fix', () => {
    for (const r of provider.filter((x) => MANUAL.has(x.id))) {
      const target = r.targets[0] as Target;
      const { doc } = fix((FIXTURES[r.id] as { bad: Json }).bad, target, { allowChanges: true });
      const left = lint(extract(doc), { targets: [target], quality: false });
      expect(
        left.map((f) => f.rule),
        r.id,
      ).toContain(r.id);
    }
  });

  it('does not touch the original document', () => {
    const doc = [tool({ properties: { a: { const: 'x' } } })];
    const before = structuredClone(doc);
    fix(doc, 'gemini', { allowChanges: true });
    expect(doc).toEqual(before);
  });
});
