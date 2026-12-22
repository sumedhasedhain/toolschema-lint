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

const accepts = (schema: Json) => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false, logger: false });
  return ajv.compile(schema as object) as (v: unknown) => boolean;
};
const schemaOf = (doc: Json) => (doc as JsonObject[])[0]?.input_schema as Json;

/** Runs the rewrites on `schema` as the type of parameter p, and returns both versions. */
function rewrite(schema: JsonObject, target: Target, allowChanges = false, defs?: JsonObject) {
  const before = [tool(obj(schema, defs ? { $defs: defs } : {}))];
  const result = fix(before, target, { allowChanges });
  return { before: schemaOf(before), after: schemaOf(result.doc), ...result };
}

const VALUES: Json[] = [
  ...[null, true, false, 0, 1, 2, 3, 4, 5, 6, 10, -1, 1.5, 2.5],
  ...['', 'a', 'b', 'ab', 'abc', 'x', '1', 'aaaaaaaa'],
  ...[[], [1], [1, 1], ['a'], ['a', 'b'], ['a', 'a'], [null], [[]]],
  ...[{}, { a: 1 }, { a: 'a' }, { b: 'b' }, { a: 'a', b: 'b' }, { k: 'x' }, { k: 'y', n: 1 }],
  ...[{ k: 'x', n: 1 }, { k: 'y' }, { a: null }, { z: 1 }, { a: { a: 'a' } }],
];
const verdicts = (schema: Json) => {
  const ok = accepts(schema);
  return VALUES.map((v) => ok({ p: v }));
};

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
    ['nullable to type', 'anthropic-strict-later', { type: 'string', nullable: true }],
    ['annotations', 'gemini', { type: 'string', examples: ['a'], $comment: 'c', 'x-order': 1 }],
    ['type of const', 'openai-strict', { const: 'x' }],
    ['type of enum', 'openai-strict', { enum: ['a', 1, 1.5, null] }],
    ['open object', 'gemini', { type: 'object', additionalProperties: true }],
  ];
  it.each(cases)('%s (%s)', (_name, target, schema, defs) => {
    const r = rewrite(schema, target, false, defs);
    expect(r.applied.length).toBeGreaterThan(0);
    expect(r.applied.every((a) => a.kind === 'safe')).toBe(true);
    expect(verdicts(r.after)).toEqual(verdicts(r.before));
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
    ];
    return pick(depth > 0 ? [...nested, ...leaf.slice(0, 6)] : leaf)();
  }
  const defs: JsonObject = {
    s: { type: 'string', maxLength: 1 },
    o: { type: 'object', properties: { a: { $ref: '#/$defs/s' } }, required: ['a'] },
    m: { oneOf: [{ type: 'string' }, { allOf: [{ type: 'integer' }] }] },
  };

  it.each(ALL_TARGETS)('safe rewrites for %s never change a verdict', (target) => {
    let rewritten = 0;
    for (let seed = 0; seed < 300; seed++) {
      const r = rewrite(make(random(seed), 3), target, false, defs);
      if (!r.applied.length) continue;
      rewritten++;
      expect(verdicts(r.after), `seed ${seed}`).toEqual(verdicts(r.before));
    }
    // The other targets have next to nothing to rewrite.
    if (target.includes('-') || target === 'gemini') expect(rewritten).toBeGreaterThan(50);
  });

  it.each(ALL_TARGETS)('all rewrites for %s settle and are idempotent', (target) => {
    for (let seed = 0; seed < 150; seed++) {
      const doc = [tool(obj(make(random(seed), 3), { $defs: defs }))];
      for (const allowChanges of [false, true]) {
        const once = fix(doc, target, { allowChanges });
        const twice = fix(once.doc, target, { allowChanges });
        expect(twice.applied, `seed ${seed}`).toEqual([]);
        expect(twice.doc).toEqual(once.doc);
      }
    }
  });
});

describe('fixed fixtures', () => {
  // Rules whose finding only a person can resolve, so no rewrite is offered.
  const MANUAL = new Set([
    'openai/tool-name',
    'openai/tool-count',
    'openai/strict-omitted',
    'openai-strict/root-object',
    'openai-strict/missing-type',
    'openai-strict/size-limits',
    'anthropic/tool-name',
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
