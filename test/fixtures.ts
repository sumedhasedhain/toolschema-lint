/** For every rule, one tool list that must trigger it and one close neighbour that must not. */
import type { Json, JsonObject } from '../src/model.ts';

export const tool = (input_schema: Json, extra: JsonObject = {}): JsonObject => ({
  name: 'get_weather',
  description: 'Returns the weather for a city.',
  input_schema,
  ...extra,
});
/** A closed object with one required, described property `p`. */
export const obj = (p: JsonObject, extra: JsonObject = {}): JsonObject => ({
  type: 'object',
  properties: { p: { description: 'The p value.', ...p } },
  required: ['p'],
  additionalProperties: false,
  ...extra,
});
const str: JsonObject = { type: 'string' };
const many = (n: number, f: (i: number) => JsonObject) => Array.from({ length: n }, (_, i) => f(i));
const props = (n: number, name = 'k') =>
  Object.fromEntries(many(n, () => str).map((s, i) => [name + i, s]));
const bigObject = (n: number): JsonObject => ({
  type: 'object',
  properties: props(n),
  required: Object.keys(props(n)),
  additionalProperties: false,
});
const nest = (levels: number): JsonObject => (levels === 1 ? obj(str) : obj(nest(levels - 1)));
const p = (schema: JsonObject): JsonObject[] => [tool(obj(schema))];
const root = (schema: JsonObject): JsonObject[] => [tool(schema)];
const named = (name: string): JsonObject[] => [tool(obj(str), { name })];
const tools = (n: number, schema: JsonObject = obj(str)) =>
  many(n, (i) => tool(schema, { name: `tool_${i}` }));

const node: JsonObject = obj({ anyOf: [{ $ref: '#/$defs/node' }, { type: 'null' }] });

/** `notes` is optional and `name` is required, listed in the given order. */
const bookNotes = (order: string[]): JsonObject => ({
  type: 'object',
  properties: Object.fromEntries(order.map((k) => [k, str])),
  required: ['name'],
  additionalProperties: false,
});

export const FIXTURES: Record<string, { bad: Json; good: Json }> = {
  'openai/tool-name': { bad: named('a'.repeat(65)), good: named('a'.repeat(64)) },
  'openai/tool-count': { bad: tools(20), good: tools(19) },
  'openai/strict-omitted': {
    bad: [{ type: 'function', name: 'f', parameters: obj(str) }],
    good: [{ type: 'function', name: 'f', strict: false, parameters: obj(str) }],
  },
  'openai/invalid-schema': { bad: p({ type: 'strin' }), good: p(str) },
  'openai-strict/invalid-schema': {
    bad: p({ type: 'string', enum: 'a' }),
    good: p({ type: 'string', enum: ['a'] }),
  },
  'openai-strict/root-object': { bad: root({ anyOf: [obj(str)] }), good: root(obj(str)) },
  'openai-strict/additional-properties': {
    bad: root({ type: 'object', properties: { p: str }, required: ['p'] }),
    good: root(obj(str)),
  },
  'openai-strict/all-required': {
    bad: root(obj(str, { required: [] })),
    good: root(obj({ type: ['string', 'null'] })),
  },
  'openai-strict/unsupported-keyword': {
    bad: p({ type: 'string', not: { const: 'x' } }),
    good: root({
      type: 'object',
      properties: { not: str, allOf: str },
      required: ['not', 'allOf'],
      additionalProperties: false,
    }),
  },
  'openai-strict/one-of': {
    bad: p({ oneOf: [str, { type: 'null' }] }),
    good: p({ anyOf: [str, { type: 'null' }] }),
  },
  'openai-strict/format': {
    bad: p({ type: 'string', format: 'uri' }),
    good: p({ type: 'string', format: 'uuid' }),
  },
  'openai-strict/ref-siblings': {
    bad: root(obj({ $ref: '#/$defs/a' }, { $defs: { a: str } })),
    good: root({
      type: 'object',
      properties: { p: { $ref: '#/$defs/a' } },
      required: ['p'],
      additionalProperties: false,
      $defs: { a: str },
    }),
  },
  'openai-strict/missing-type': {
    bad: p({ type: 'array', items: {} }),
    good: p({ type: 'array', items: str }),
  },
  'openai-strict/unlisted-keyword': {
    bad: p({ type: 'array', items: str, uniqueItems: true }),
    good: p({ type: 'array', items: str, maxItems: 3 }),
  },
  'openai-strict/size-limits': { bad: root(bigObject(5001)), good: root(bigObject(5000)) },

  'anthropic/tool-name': { bad: named('files.read'), good: named('a'.repeat(128)) },
  'anthropic/root-object': { bad: root({ properties: { p: str } }), good: root(obj(str)) },
  'anthropic/invalid-schema': {
    bad: p({ type: 'array', items: str, minItems: '1' }),
    good: p({ type: 'array', items: str, minItems: 1 }),
  },
  'anthropic-strict/empty-object': {
    bad: p({ type: 'object', additionalProperties: false }),
    good: root({ type: 'object', additionalProperties: false }),
  },
  'anthropic-strict/property-order': {
    bad: root(bookNotes(['notes', 'name'])),
    good: root(bookNotes(['name', 'notes'])),
  },
  'anthropic-strict/additional-properties': {
    bad: p({ type: 'object', additionalProperties: str }),
    good: p(obj(str)),
  },
  'anthropic-strict/unsupported-keyword': {
    bad: p({ type: 'integer', minimum: 1 }),
    good: p({ type: 'integer', enum: [1, 2], description: '1 is low, 2 is high.' }),
  },
  'anthropic-strict/array-limits': {
    bad: p({ type: 'array', items: str, minItems: 2 }),
    good: p({ type: 'array', items: str, minItems: 1 }),
  },
  'anthropic-strict/any-of-siblings': {
    bad: p({ type: 'string', anyOf: [{ pattern: '^a' }, { pattern: '^b' }] }),
    good: p({ title: 'P', anyOf: [str, { type: 'null' }] }),
  },
  'anthropic-strict/all-of': {
    bad: p({ allOf: [str, { type: 'number' }] }),
    good: p({ allOf: [str, { pattern: '^a' }] }),
  },
  'anthropic-strict/enum-values': {
    bad: p({ enum: [{ a: 1 }, 'x'] }),
    good: p({ enum: ['x', 1, null, true] }),
  },
  'anthropic-strict/enum-case': {
    bad: p({ type: 'string', enum: ['Open', 'open'] }),
    good: p({ type: 'string', enum: ['open', 'open', 'closed'] }),
  },
  'anthropic-strict/recursive': {
    bad: root(obj({ $ref: '#/$defs/node' }, { $defs: { node } })),
    good: root(obj({ $ref: '#/$defs/a' }, { $defs: { a: obj({ $ref: '#/$defs/b' }), b: str } })),
  },
  'anthropic-strict/root-ref': {
    bad: root(obj({ type: 'array', items: { $ref: '#' } })),
    good: root(obj({ type: 'array', items: str })),
  },
  'anthropic-strict/external-ref': {
    bad: p({ $ref: 'https://example.com/a.json' }),
    good: root(obj({ $ref: '#/$defs/a' }, { $defs: { a: str } })),
  },
  'anthropic-strict/length-ignored': {
    bad: p({ type: 'string', maxLength: 5 }),
    good: p({ type: 'string', pattern: '^.{0,5}$' }),
  },
  'anthropic-strict/pattern': {
    bad: p({ type: 'string', pattern: '^(?!x)a\\b(.)\\1' }),
    good: p({ type: 'string', pattern: '^(?:a|b)[\\b(?=]\\\\b\\d{2,3}$' }),
  },
  'anthropic-strict/format': {
    bad: p({ type: 'string', format: 'iri' }),
    good: p({ type: 'string', format: 'uri' }),
  },
  'anthropic-strict/non-standard-keyword': {
    bad: p({ type: 'string', nullable: true }),
    good: p({ type: 'string', example: 'x' }),
  },
  'anthropic-strict/ignored-constraint': {
    bad: p({ type: 'integer', ge: 1 }),
    good: p({ type: 'integer', minimum: 1 }),
  },
  'anthropic-strict/unlisted-custom-keyword': {
    bad: p({ type: 'string', nullable: true }),
    good: p({ type: ['string', 'null'] }),
  },
  'anthropic-strict/unlisted-keyword': {
    bad: p(obj(str, { patternProperties: { '^x': str } })),
    good: p({ type: 'string', default: 'x' }),
  },
  'anthropic-strict/request-limits': { bad: tools(21), good: tools(20) },
  'anthropic-strict/request-limits-later': { bad: tools(257), good: tools(256) },

  'gemini/tool-name': { bad: named('get weather'), good: named('weather:get.now') },
  'gemini/invalid-schema': {
    bad: p({ type: 'String' }),
    good: root({
      type: 'OBJECT',
      properties: { p: { type: 'ARRAY', items: { type: 'STRING' }, minItems: '1' } },
    }),
  },
  'gemini/invalid-json-schema': { bad: p({ type: 'STRING' }), good: p(str) },
  'gemini/description-required': {
    bad: [{ functionDeclarations: [{ name: 'f', parameters: obj(str) }] }],
    good: [{ functionDeclarations: [{ name: 'f', description: 'Does f.' }] }],
  },
  'gemini/root-object': { bad: root({ anyOf: [obj(str)] }), good: root(obj(str)) },
  'gemini/union-beside-type': {
    bad: p({ type: 'string', anyOf: [{ enum: ['a'] }, { enum: ['b'] }] }),
    good: p({ anyOf: [str, { type: 'integer' }] }),
  },
  'gemini/tool-count': { bad: tools(21), good: tools(20) },
  'gemini/type-array': {
    bad: p({ type: ['string', 'null'] }),
    good: p({ type: 'string', nullable: true }),
  },
  'gemini/enum-strings': {
    bad: p({ type: 'integer', enum: [1, 2] }),
    good: p({ type: 'string', enum: ['1', '2'] }),
  },
  'gemini/unknown-field': {
    bad: p({ const: 'x' }),
    good: [tool({ type: 'object', properties: { const: { type: 'string', pattern: '^a' } } })],
  },
  'gemini/ignored-keyword': {
    bad: p({ type: 'string', minLength: 1 }),
    good: p({ type: 'array', items: str, minItems: 1 }),
  },
  'gemini/all-of-ignored': { bad: p({ allOf: [str] }), good: p({ anyOf: [str] }) },
  'gemini/one-of-as-any-of': { bad: p({ oneOf: [str] }), good: p({ anyOf: [str] }) },
  'gemini/unlisted-keyword': {
    bad: p({ type: 'number', multipleOf: 5 }),
    good: p({ type: 'number', minimum: 5 }),
  },

  'mcp/tool-name': { bad: named('get weather'), good: named('admin.tools.list') },
  'mcp/root-object': {
    bad: [{ name: 'f', inputSchema: { type: 'string' } }],
    good: [{ name: 'f', inputSchema: { type: 'object', oneOf: [{ required: ['a'] }] } }],
  },
  'mcp/invalid-schema': { bad: p({ required: 'a' }), good: p({ required: ['a'] }) },
  'mcp/composition-types': {
    bad: root(obj(str, { oneOf: [{ properties: { p: { const: 'x' } } }] })),
    good: root(obj(str, { oneOf: [{ required: ['p'] }] })),
  },
  'mcp/no-parameters': {
    bad: root({ type: 'object' }),
    good: root({ type: 'object', additionalProperties: false }),
  },
  'mcp/dialect': {
    bad: root(obj(str, { $schema: 'http://json-schema.org/draft-07/schema#' })),
    good: root(obj(str, { $schema: 'https://json-schema.org/draft/2020-12/schema' })),
  },
  'mcp/remote-ref': {
    bad: p({ $ref: 'https://example.com/a.json' }),
    good: root(obj({ $ref: '#/$defs/a' }, { $defs: { a: str } })),
  },
  'mcp/x-mcp-header': {
    bad: p({ type: 'number', 'x-mcp-header': 'Region' }),
    good: p(obj({ type: 'string', 'x-mcp-header': 'Region' })),
  },

  'quality/broken-schema': { bad: [tool(null)], good: root(obj(str)) },
  'quality/unresolved-ref': {
    bad: p({ $ref: '#/$defs/nope' }),
    good: root(obj({ $ref: '#/$defs/a~1b%20c' }, { $defs: { 'a/b c': str } })),
  },
  'quality/required-undefined': {
    bad: root(obj(str, { required: ['p', 'constructor'] })),
    good: root(obj(str)),
  },
  'quality/missing-description': {
    bad: [tool(obj(str), { description: '  ' })],
    good: root(obj(str)),
  },
  'quality/duplicate-description': {
    bad: tools(2),
    good: [tool(obj(str)), tool(obj(str), { name: 'x', description: 'Books a taxi.' })],
  },
  'quality/ambiguous-name': {
    bad: [...named('get_users'), ...named('getUser')],
    good: [...named('get_user'), ...named('delete_user')],
  },
  'quality/undescribed-parameter': {
    bad: root(obj({ ...str, description: '' })),
    good: root(
      obj(
        { $ref: '#/$defs/a', description: '' },
        { $defs: { a: { ...str, description: 'An a.' } } },
      ),
    ),
  },
  'quality/unexplained-enum': {
    bad: p({ type: 'integer', enum: [1, 2] }),
    good: p({ type: 'string', enum: ['celsius', 'fahrenheit'] }),
  },
  'quality/deep-nesting': { bad: root(nest(6)), good: root(nest(5)) },
};
