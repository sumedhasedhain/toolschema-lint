import { describe, expect, it } from 'vitest';
import { fix } from '../src/fix.ts';
import { extract } from '../src/input.ts';
import { lint } from '../src/lint.ts';
import type { Json, Target } from '../src/model.ts';
import { RULES, regexFeatures } from '../src/rules.ts';
import { CHECKED } from '../src/sources.ts';
import { FIXTURES, obj, tool } from './fixtures.ts';

const ids = (doc: Json, targets?: Target[]) =>
  lint(extract(doc), targets ? { targets } : {}).map((f) => f.rule);

describe('registry', () => {
  it('has a failing and a passing fixture for every rule, and no strays', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual(RULES.map((r) => r.id).sort());
  });

  it.each(RULES.map((r) => [r.id, r] as const))('%s fires, and stays quiet', (id, rule) => {
    const { bad, good } = FIXTURES[id] as { bad: Json; good: Json };
    const targets = rule.targets.length ? rule.targets : undefined;
    expect(ids(bad, targets)).toContain(id);
    expect(ids(good, targets)).not.toContain(id);
  });

  it('gives every provider rule an official, dated source, and quality rules none', () => {
    const official =
      /^https:\/\/(developers\.openai\.com|github\.com\/openai|platform\.claude\.com|aistudio\.google\.com|modelcontextprotocol\.io|github\.com\/modelcontextprotocol)\//;
    for (const r of RULES) {
      if (!r.targets.length) {
        expect(r.source, r.id).toBeNull();
        continue;
      }
      expect(r.source?.url, r.id).toMatch(official);
      expect(r.source?.checked).toBe(CHECKED);
      expect(r.source?.quote.length).toBeGreaterThan(10);
    }
  });

  it('uses error only where a page says the request or tool is refused', () => {
    for (const r of RULES.filter((x) => x.targets.length))
      expect(r.severity === 'error', r.id).toBe(r.effect === 'rejected');
  });
});

describe('documented examples pass', () => {
  // Copied from the pages cited in src/sources.ts.
  it('OpenAI strict get_weather', () => {
    const doc: Json = [
      {
        type: 'function',
        name: 'get_weather',
        description: 'Fetches the weather in the given location',
        strict: true,
        parameters: {
          type: 'object',
          properties: {
            location: { type: 'string', description: 'The location to get the weather for' },
            unit: {
              type: ['string', 'null'],
              enum: ['F', 'C', null],
              description: 'The unit to return the temperature in',
            },
          },
          additionalProperties: false,
          required: ['location', 'unit'],
        },
      },
    ];
    expect(ids(doc, ['openai', 'openai-strict']).filter((x) => x.startsWith('openai'))).toEqual([]);
  });

  it('OpenAI strict recursion through $defs, which Anthropic strict refuses', () => {
    const schema: Json = {
      type: 'object',
      properties: { linked_list: { $ref: '#/$defs/linked_list_node' } },
      $defs: {
        linked_list_node: {
          type: 'object',
          properties: {
            value: { type: 'number' },
            next: { anyOf: [{ $ref: '#/$defs/linked_list_node' }, { type: 'null' }] },
          },
          additionalProperties: false,
          required: ['next', 'value'],
        },
      },
      additionalProperties: false,
      required: ['linked_list'],
    };
    const provider = (t: Target) =>
      ids([tool(schema)], [t]).filter((x) => !x.startsWith('quality'));
    expect(provider('openai-strict')).toEqual([]);
    expect(new Set(provider('anthropic-strict'))).toEqual(new Set(['anthropic-strict/recursive']));
  });

  it('Anthropic strict search_flights', () => {
    const doc = [
      tool({
        type: 'object',
        properties: {
          destination: { type: 'string' },
          departure_date: { type: 'string', format: 'date' },
          passengers: { type: 'integer', enum: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
        },
        required: ['destination', 'departure_date'],
        additionalProperties: false,
      }),
    ];
    expect(
      ids(doc, ['anthropic', 'anthropic-strict', 'anthropic-strict-later']).filter((x) =>
        x.startsWith('anthropic'),
      ),
    ).toEqual([]);
  });

  // From "Preferred workaround" on Google's function calling page: types in upper case.
  const update: Json = {
    name: 'update',
    description: 'Update working notes (previous step analysis, plan, next step, external note).',
    parameters: {
      type: 'OBJECT',
      properties: {
        previous_step: {
          type: 'STRING',
          description: 'Key findings and outcomes since the previous step.',
        },
        plan: { type: 'STRING', description: 'The current status of the plan.' },
      },
      required: ['previous_step', 'plan'],
    },
  };
  it('Gemini update, with types in upper case', () => {
    const doc: Json = [{ functionDeclarations: [update] }];
    expect(ids(doc, ['gemini'])).toEqual([]);
    expect(ids(doc, ['gemini-json'])).not.toContain('gemini/root-object');
  });

  it('the same declaration for others: object rules still see it, and a rewrite is offered', () => {
    const doc: Json = [{ functionDeclarations: [update] }];
    for (const t of ['openai-strict', 'anthropic-strict'] as const) {
      const found = lint(extract(doc), { targets: [t], quality: false });
      expect(found.map((f) => f.rule)).toContain(`${t}/additional-properties`);
      expect(found.find((f) => f.rule.endsWith('/root-object'))?.rewrite?.kind).toBe('changes');
      const { doc: fixed } = fix(doc, t, { allowChanges: true });
      expect(lint(extract(fixed), { targets: [t], quality: false })).toEqual([]);
      expect(JSON.stringify(fixed)).not.toMatch(/OBJECT|STRING/);
    }
  });

  it('MCP execute_sql with x-mcp-header', () => {
    const doc: Json = {
      tools: [
        {
          name: 'execute_sql',
          description: 'Execute SQL on Google Cloud Spanner',
          inputSchema: {
            type: 'object',
            properties: {
              region: {
                type: 'string',
                description: 'The region to execute the query in',
                'x-mcp-header': 'Region',
              },
              query: { type: 'string', description: 'The SQL query to execute' },
            },
            required: ['region', 'query'],
          },
        },
      ],
    };
    expect(ids(doc, ['mcp'])).toEqual([]);
  });
});

describe('details', () => {
  const only = (schema: Json, target: Target, prefix: string) =>
    lint(extract([tool(schema)]), { targets: [target], quality: false }).filter((f) =>
      f.rule.startsWith(prefix),
    );

  it('does not read data or property names as schema keywords', () => {
    const s = obj({
      type: 'string',
      enum: ['oneOf'],
      default: { oneOf: [{ not: {} }] } as Json,
    });
    (s.properties as Record<string, Json>).oneOf = { type: 'string' };
    s.required = ['p', 'oneOf'];
    expect(only(s, 'anthropic-strict', '')).toEqual([]);
  });

  it('counts the other OpenAI limits', () => {
    const msgs = (s: Json) => only(s, 'openai-strict', 'openai-strict/size').map((f) => f.message);
    const e = (n: number, w = 1) => Array.from({ length: n }, (_, i) => String(i).padEnd(w, '_'));
    expect(msgs(obj({ type: 'string', enum: e(1001, 4) }))).toEqual([
      '1001 enum values in one schema; the limit is 1,000.',
    ]);
    expect(msgs(obj({ type: 'string', enum: e(251, 60) }))[0]).toMatch(/holds 15060 characters/);
    expect(msgs(obj({ type: 'string', enum: e(250, 60) }))).toEqual([]);
    expect(msgs(obj({ type: 'string', const: 'x'.repeat(120_000) }))[0]).toMatch(/120001/);
    let deep: Json = obj({ type: 'string' });
    for (let i = 0; i < 9; i++) deep = obj(deep as { [k: string]: Json });
    expect(msgs(deep)).toEqual([]);
    expect(msgs(obj(deep as { [k: string]: Json }))).toEqual([
      'Objects are nested more than 10 levels deep here.',
    ]);
  });

  it('counts optional and union parameters over the whole request', () => {
    const wide = (n: number, p: Json): Json => ({
      type: 'object',
      properties: Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, p])),
      additionalProperties: false,
    });
    const run = (a: Json, b: Json) =>
      lint(extract([tool(a), tool(b, { name: 'other' })]), {
        targets: ['anthropic-strict'],
        quality: false,
      }).map((f) => f.message);
    expect(run(wide(12, { type: 'string' }), wide(12, { type: 'string' }))).toEqual([]);
    expect(run(wide(12, { type: 'string' }), wide(13, { type: 'string' }))).toEqual([
      '25 optional parameters across all tools; the limit is 24.',
    ]);
    expect(
      run(wide(8, { type: ['string', 'null'] }), wide(9, { anyOf: [{ type: 'string' }] })),
    ).toEqual(['17 parameters with union types across all tools; the limit is 16.']);
  });

  it('checks each x-mcp-header constraint', () => {
    const why = (s: Json) => only(s, 'mcp', 'mcp/x-mcp-header').map((f) => f.message);
    const h = (v: Json, type = 'string') => ({ type, 'x-mcp-header': v });
    expect(why(obj(h('')))[0]).toMatch(/not a valid HTTP header name/);
    expect(why(obj(h('a\nb')))[0]).toMatch(/not a valid HTTP header name/);
    expect(why({ type: 'object', properties: { a: h('X'), b: h('x') } })[0]).toMatch(/used twice/);
    expect(why(obj({ type: 'array', items: h('X') }))[0]).toMatch(/not reachable/);
    expect(why(obj({ anyOf: [obj(h('X'))] }))[0]).toMatch(/not reachable/);
  });

  it('refuses a root anyOf for OpenAI strict even beside type: object', () => {
    const f = only(obj({ type: 'string' }, { anyOf: [] }), 'openai-strict', 'openai-strict/root');
    expect(f.map((x) => x.pointer)).toEqual(['/0/input_schema/anyOf']);
  });

  it('reads regex features as text', () => {
    expect(regexFeatures('(?<n>a)\\k<n>')).toEqual(['a backreference']);
    expect(regexFeatures('(?<=a)b')).toEqual(['lookaround']);
    expect(regexFeatures('\\Bx')).toEqual(['a word boundary']);
    expect(regexFeatures('\\bx')).toEqual(['a word boundary']);
    expect(regexFeatures('[\\b\\1(?=]\\\\1')).toEqual([]);
    expect(regexFeatures('\\')).toEqual([]);
  });

  it('reports a remote $ref with what the page says about it', () => {
    const [f] = only(obj({ $ref: 'https://example.com/a.json' }), 'mcp', 'mcp/remote-ref');
    expect(f?.effect).toBe('advice');
    expect(f?.source?.quote).toMatch(/SHOULD be rejected rather than silently treated/);
  });

  it('does not call a $ref missing when an $id changes where it points', () => {
    const s = obj({ $id: 'p.json', $ref: '#/$defs/x', $defs: { x: { type: 'string' } } });
    expect(ids([tool(s)])).not.toContain('quality/unresolved-ref');
  });

  it('leaves $ref siblings under anyOf alone, as the page says', () => {
    const defs: Json = { a: { type: 'string' } };
    const ref: Json = { $ref: '#/$defs/a', description: 'x' };
    const r = 'openai-strict/ref-siblings';
    expect(
      only(obj({ anyOf: [ref, { type: 'null' }] }, { $defs: defs }), 'openai-strict', r),
    ).toEqual([]);
  });

  it('warns about an open object without keys, and names the way out', () => {
    for (const t of ['openai-strict', 'anthropic-strict'] as const) {
      const [f] = only(obj({ type: 'object' }), t, `${t}/additional-properties`);
      expect(f?.message).toMatch(/key, value/);
    }
    // Parts of an allOf are not values of their own.
    expect(
      only(obj({ allOf: [{ type: 'object' }] }), 'anthropic-strict', 'anthropic-strict/empty'),
    ).toEqual([]);
  });

  it('reports non-standard keywords beside anyOf or on objects only, as the page says', () => {
    const r = 'anthropic-strict/non-standard-keyword';
    expect(only(obj({ type: 'integer', ge: 1 }), 'anthropic-strict-later', r)).toEqual([]);
    expect(only(obj({ anyOf: [], ge: 1 }), 'anthropic-strict-later', r)).toHaveLength(1);
    expect(only(obj({ type: 'string', 'x-order': 1 }), 'anthropic-strict', r)).toEqual([]);
  });
});
