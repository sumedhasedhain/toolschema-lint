import { describe, expect, it } from 'vitest';
import { fix } from '../src/fix.ts';
import { extract, parseJson } from '../src/input.ts';
import { estimateTokens, lint } from '../src/lint.ts';
import { locate } from '../src/locate.ts';
import { ALL_TARGETS, type Json, LIMITS } from '../src/model.ts';
import { obj, tool } from './fixtures.ts';

const S = obj({ type: 'string' });

describe('format detection', () => {
  const cases: [string, Json, string, string][] = [
    [
      'Chat Completions',
      [{ type: 'function', function: { name: 'f', parameters: S } }],
      'openai-chat',
      '/0/function/parameters',
    ],
    [
      'Responses',
      [{ type: 'function', name: 'f', parameters: S }],
      'openai-responses',
      '/0/parameters',
    ],
    [
      'namespace',
      {
        tools: [
          {
            type: 'namespace',
            name: 'crm',
            tools: [{ type: 'function', name: 'f', parameters: S }],
          },
        ],
      },
      'openai-responses',
      '/tools/0/tools/0/parameters',
    ],
    [
      'Anthropic',
      { model: 'm', tools: [{ name: 'f', input_schema: S }] },
      'anthropic',
      '/tools/0/input_schema',
    ],
    [
      'Anthropic custom',
      [{ type: 'custom', name: 'f', input_schema: S }],
      'anthropic',
      '/0/input_schema',
    ],
    [
      'Gemini',
      { tools: [{ functionDeclarations: [{ name: 'f', parameters: S }] }] },
      'gemini',
      '/tools/0/functionDeclarations/0/parameters',
    ],
    [
      'Gemini snake case',
      { function_declarations: [{ name: 'f', parameters: S }] },
      'gemini',
      '/function_declarations/0/parameters',
    ],
    [
      'Gemini JSON Schema',
      [{ name: 'f', parametersJsonSchema: S }],
      'gemini',
      '/0/parametersJsonSchema',
    ],
    [
      'MCP response',
      { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'f', inputSchema: S }] } },
      'mcp',
      '/result/tools/0/inputSchema',
    ],
    ['single tool', { name: 'f', inputSchema: S }, 'mcp', '/inputSchema'],
    ['bare', { name: 'f', parameters: S }, 'bare', '/parameters'],
  ];
  it.each(cases)('%s', (_n, doc, format, pointer) => {
    const [t] = extract(doc).tools;
    expect(t).toMatchObject({ name: 'f', format, schemaPointer: pointer, schema: S });
  });

  it('says that the flat function shape is ambiguous, and obeys --from', () => {
    const doc: Json = [{ type: 'function', name: 'f', parameters: S }];
    expect(extract(doc).notes[0]).toMatch(/same tool shape/);
    const forced = extract(doc, 'gemini-interactions');
    expect(forced.notes).toEqual([]);
    expect(forced.tools[0]?.format).toBe('gemini-interactions');
  });

  it('skips built-in tools with a note', () => {
    const r = extract([{ type: 'web_search_20260318', name: 'web_search' }, tool(S), 7]);
    expect(r.tools).toHaveLength(1);
    expect(r.notes[0]).toMatch(/Skipped 2 entries.*web_search_20260318.*\/2 is not an object/);
  });

  it('reports a tool that lacks its schema', () => {
    const f = lint(extract([{ name: 'f', description: 'F.' }], 'mcp'), { targets: ['mcp'] });
    expect(f.map((x) => x.rule)).toEqual(['mcp/root-object']);
  });

  it.each([
    ['[', /Not valid JSON/],
    ['', /Not valid JSON/],
    ['{}', /No tool definitions found/],
    ['[]', /No tool definitions found/],
    ['null', /No tool definitions found/],
    ['[{"type":"web_search"}]', /Skipped: \/0 has type "web_search"/],
  ])('refuses %s', (text, message) => {
    expect(() => extract(parseJson(text))).toThrow(message);
  });
});

describe('hostile input', () => {
  it('refuses deep, large and oversized documents', () => {
    expect(() => parseJson('['.repeat(50_000) + ']'.repeat(50_000))).toThrow(/nested more than/);
    expect(() => parseJson(`[${'0,'.repeat(LIMITS.values)}0]`)).toThrow(/more than 200000 values/);
    expect(() => parseJson(`"${'x'.repeat(LIMITS.bytes)}"`)).toThrow(/larger than 5 MB/);
    expect(() => extract(Array.from({ length: 2001 }, () => tool(S)))).toThrow(
      /More than 2000 tools/,
    );
  });

  it('survives $ref cycles in lint and fix for every target', () => {
    const schemas = [
      obj({ $ref: '#' }),
      obj({ $ref: '#/properties/p' }),
      obj({ $ref: '#/$defs/a' }, { $defs: { a: { $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } } }),
      obj({ $ref: '#/$defs/a' }, { $defs: { a: { type: 'array', items: { $ref: '#/$defs/a' } } } }),
    ];
    for (const s of schemas)
      for (const target of ALL_TARGETS) {
        const r = fix([tool(s)], target, { allowChanges: true });
        expect(JSON.stringify(r.doc)).toContain('$ref');
        lint(extract(r.doc));
      }
  });

  it('stops inlining before definitions explode', () => {
    // Each definition uses the next one ten times: 10^8 copies if expanded.
    const $defs = Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [
        `d${i}`,
        {
          type: 'object',
          properties: Object.fromEntries(
            Array.from({ length: 10 }, (_, j) => [
              `p${j}`,
              i === 7 ? { type: 'string' } : { $ref: `#/$defs/d${i + 1}` },
            ]),
          ),
        },
      ]),
    ) as Json;
    const start = performance.now();
    const { doc, applied } = fix([tool(obj({ $ref: '#/$defs/d0' }, { $defs }))], 'gemini');
    const result = JSON.stringify(doc);
    expect(applied.length).toBeGreaterThan(10);
    expect(result).toMatch(/\$ref/);
    expect(result.length).toBeLessThan(LIMITS.bytes);
    expect(performance.now() - start).toBeLessThan(20_000);
  }, 30_000);

  it('leaves references that would nest too deeply', () => {
    const $defs = Object.fromEntries(
      Array.from({ length: 150 }, (_, i) => [
        `d${i}`,
        i === 149 ? { type: 'string' } : { type: 'array', items: { $ref: `#/$defs/d${i + 1}` } },
      ]),
    ) as Json;
    const { doc } = fix([tool(obj({ $ref: '#/$defs/d0' }, { $defs }))], 'gemini');
    expect(JSON.stringify(doc)).toContain('$ref');
  });

  it('does not pollute prototypes', () => {
    const text = `[{"name":"f","description":"d","input_schema":{"type":"object",
      "properties":{"__proto__":{"const":"x"},"constructor":{"type":"string"}},
      "__proto__":{"polluted":true},
      "allOf":[{"properties":{"__proto__":{"const":"x"},"toString":{"type":"string"}}}],
      "$defs":{"__proto__":{"type":"string"}}}}]`;
    for (const target of ALL_TARGETS) {
      const doc = parseJson(text);
      lint(extract(doc), { targets: [target] });
      const out = JSON.stringify(fix(doc, target, { allowChanges: true }).doc);
      expect(out).toContain('"__proto__"');
      expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
      expect(Object.keys(Object.prototype)).toEqual([]);
    }
  });

  it('never fetches a remote $ref', () => {
    const real = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error('network');
    };
    try {
      lint(extract([tool(obj({ $ref: 'http://127.0.0.1/x' }))]));
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('locate', () => {
  it('finds keys, elements and escaped names', () => {
    const text = '\uFEFF{\r\n  "a/b": [1,\n    {"c~d": "\\"}"}],\n  "e": {}, "f": [ ]\n}';
    const at = locate(text);
    expect(at.get('/a~1b')).toEqual({ line: 2, column: 3 });
    expect(at.get('/a~1b/1')).toEqual({ line: 3, column: 5 });
    expect(at.get('/a~1b/1/c~0d')).toEqual({ line: 3, column: 6 });
    expect(at.get('/f')).toEqual({ line: 4, column: 12 });
    expect(at.size).toBe(7);
  });
});

it('estimates tokens from the compact definition', () => {
  const [t] = extract([{ name: 'abcd', description: '', input_schema: {} }]).tools;
  // {"name":"abcd","description":"","schema":{}} is 44 characters.
  expect(t && estimateTokens(t)).toBe(11);
});
