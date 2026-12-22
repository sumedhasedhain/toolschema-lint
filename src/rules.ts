/**
 * The rule registry. Every provider rule cites the official page it was read from (sources.ts).
 * A behaviour that no page states is left out, or marked "undocumented".
 */
import {
  type Effect,
  type Json,
  type JsonObject,
  type Offer,
  type Severity,
  type Source,
  type Target,
  type Tool,
  isObject,
  own,
  ptr,
} from './model.ts';
import { quality } from './quality.ts';
import * as fix from './rewrites.ts';
import { cite } from './sources.ts';
import { type Reading, problems } from './valid.ts';
import { type Facts, type Node, isObjectSchema, resolve, typesOf } from './walk.ts';

export interface Report {
  /** `at`: pointer of the schema that the rewrite changes, if it is not the one being checked. */
  (f: { pointer: string; message: string; rewrite?: Offer; at?: string }): void;
}
/** One tool, with everything the rules need already computed. */
export interface Context {
  tool: Tool;
  root: JsonObject;
  nodes: Node[];
  recursive: Set<string>;
  facts: Facts;
  /** An older $schema than 2020-12 is declared, and whether the schema reads differently under it. */
  old: boolean;
  oldMatters: boolean;
  /** True if another schema describes the same value as this one. */
  together: (n: Node) => boolean;
  merged: Map<Node, Offer>;
  /** Pointers into the document that some $ref points to, and everything above them. */
  around: Set<string>;
  /** Why it is not certain where every $ref points, or null. */
  lost: string | null;
  /** Why no rewrite can be shown to keep the meaning, or null. */
  unreadable: string | null;
  room: fix.Room;
}
export interface Rule {
  id: string;
  title: string;
  /** Empty for quality rules, which do not depend on a provider. */
  targets: Target[];
  effect: Effect;
  severity: Severity;
  source: Source | null;
  /** How the check reads the page, where that needed a decision. */
  note?: string;
  /** Runs per schema node. */
  node?: (n: Node, c: Context, report: Report) => void;
  /** Runs per tool, also when the schema is missing (then `c` is null). */
  tool?: (t: Tool, c: Context | null, report: Report) => void;
  /** Runs once over the whole list. */
  list?: (tools: Tool[], contexts: Context[], report: Report) => void;
}

const has = (s: JsonObject, k: string) => Object.hasOwn(s, k);
const q = (v: Json | undefined) => {
  const s = JSON.stringify(v) ?? 'nothing';
  return s.length > 80 ? s.slice(0, 77) + '...' : s;
};
const set = (words: string) => new Set(words.split(' '));
const at = (n: Node, k: string) => ptr(n.pointer, k);
const refTarget = (n: Node, c: Context) => {
  const ref = own(n.schema, '$ref');
  return typeof ref === 'string' ? resolve(c.root, ref) : null;
};
const properties = (s: JsonObject) => {
  const p = own(s, 'properties');
  return isObject(p) ? p : null;
};
const optional = (s: JsonObject) => {
  const p = properties(s);
  const list = own(s, 'required');
  const required = new Set(Array.isArray(list) ? list : []);
  return p ? Object.keys(p).filter((k) => !required.has(k)) : [];
};
/** A $ref that leads out of the schema, and not to an $id inside it. */
const leaves = (n: Node, c: Context) => {
  if (refTarget(n, c)?.kind !== 'external') return false;
  const base = String(n.schema.$ref).split('#')[0] as string;
  return !c.facts.ids.some((id) => id === base || id.endsWith('/' + base));
};

const STANDARD = set(
  '$schema $id $ref $anchor $dynamicRef $dynamicAnchor $vocabulary $comment $defs definitions ' +
    'type enum const title description default examples deprecated readOnly writeOnly ' +
    'properties required additionalProperties patternProperties propertyNames minProperties maxProperties ' +
    'dependentRequired dependentSchemas dependencies unevaluatedProperties ' +
    'items prefixItems additionalItems unevaluatedItems contains minContains maxContains minItems maxItems uniqueItems ' +
    'minLength maxLength pattern format contentEncoding contentMediaType contentSchema ' +
    'minimum maximum exclusiveMinimum exclusiveMaximum multipleOf allOf anyOf oneOf not if then else',
);

/** The best available rewrite for a keyword the target has no place for. */
function remove(n: Node, c: Context, key: string): Offer {
  const s = n.schema;
  switch (key) {
    case '$ref':
      return fix.inlineRef(s, c.root, c.recursive, c.room);
    case '$defs':
    case 'definitions':
      return fix.dropDefs(s, key);
    case 'const':
      return fix.constToEnum(s);
    case 'allOf':
      return fix.mergeAllOf(s);
    case 'oneOf':
      return fix.oneOfToAnyOf(s);
    case 'nullable':
      return fix.nullableToType(s);
    case 'exclusiveMinimum':
    case 'exclusiveMaximum':
      return fix.inclusiveBound(s, key);
    case '$id':
    case '$anchor':
    case '$dynamicRef':
    case '$dynamicAnchor':
    case '$vocabulary':
      return undefined;
    case '$schema':
      return c.oldMatters
        ? 'the schema uses keywords that the dialect it declares reads differently from 2020-12.'
        : fix.demote(s, key);
    default:
      return fix.demote(s, key, c.facts.keys.has('unevaluatedProperties'));
  }
}

function name(
  id: string,
  targets: Target[],
  pattern: RegExp,
  says: string,
  source: Source,
  extra: Partial<Rule> = {},
): Rule {
  return {
    id,
    title: `Tool name must be ${says}`,
    targets,
    effect: 'rejected',
    severity: 'error',
    source,
    ...extra,
    tool: (t, _c, report) => {
      if (!pattern.test(t.name))
        report({
          pointer: ptr(t.pointer, 'name'),
          message: `Tool name ${q(t.name)} is not ${says}${id === 'openai/tool-name' ? ', the form the Chat Completions reference requires' : ''}.`,
        });
    },
  };
}

/** One rule per provider for values that no reader of JSON Schema can make sense of. */
function valid(
  id: string,
  targets: Target[],
  effect: 'rejected' | 'undocumented',
  source: Source,
  reading: Reading = {},
  note?: string,
): Rule {
  return {
    id,
    title: 'Every keyword needs a value of the right kind',
    targets,
    effect,
    severity: effect === 'rejected' ? 'error' : 'warning',
    source,
    ...(note ? { note } : {}),
    node: (n, c, report) => {
      for (const p of problems(n.schema, { ...reading, old: c.old }))
        // Anthropic's reference types the root's properties and required as "or null".
        if (!(id.startsWith('anthropic') && n.via === '' && n.schema[p.key] === null))
          report({
            pointer: at(n, p.key),
            message: p.message,
            rewrite: p.key === 'type' ? fix.lowerType(n.schema) : undefined,
          });
    },
  };
}

function rootObject(id: string, targets: Target[], source: Source): Rule {
  return {
    id,
    title: 'The root schema must have type "object"',
    targets,
    effect: 'rejected',
    severity: 'error',
    source,
    tool: (t, c, report) => {
      if (!c) {
        if (t.schema === undefined && !id.startsWith('openai') && !id.startsWith('gemini'))
          report({
            pointer: t.pointer,
            message: 'The tool has no input schema. Use {"type": "object"} for no parameters.',
          });
        return;
      }
      const type = own(c.root, 'type');
      // Google's own pages write both "object" and "OBJECT".
      if (type !== 'object' && !(id.startsWith('gemini') && type === 'OBJECT'))
        report({
          pointer: t.schemaPointer,
          message: has(c.root, 'type')
            ? `The root type is ${q(type)}, not "object".`
            : 'The root schema has no type. It must say "type": "object".',
          rewrite:
            typeof type === 'string' && type.toLowerCase() === 'object'
              ? fix.lowerType(c.root)
              : fix.setRootType(c.root),
        });
      else if (id === 'openai-strict/root-object' && has(c.root, 'anyOf'))
        report({
          pointer: ptr(t.schemaPointer, 'anyOf'),
          message: 'The root has an anyOf, which strict mode refuses. Move it into a property.',
        });
    },
  };
}

function unlisted(
  id: string,
  targets: Target[],
  title: string,
  listed: Set<string>,
  source: Source,
  note: string,
  extra: (key: string) => boolean = () => true,
): Rule {
  return {
    id,
    title,
    targets,
    effect: 'undocumented',
    severity: 'warning',
    source,
    note,
    node: (n, c, report) => {
      for (const k of Object.keys(n.schema))
        if (!listed.has(k) && extra(k))
          report({
            pointer: at(n, k),
            message: `${k} is not on the provider's list of supported schema keywords.`,
            rewrite: remove(n, c, k),
          });
    },
  };
}

const OPENAI: Target[] = ['openai', 'openai-strict'];
const CLAUDE: Target[] = ['anthropic', 'anthropic-strict', 'anthropic-strict-later'];
const CLAUDE_STRICT: Target[] = ['anthropic-strict', 'anthropic-strict-later'];
const GEMINI: Target[] = ['gemini', 'gemini-json'];

const OPENAI_FORMATS = set('date-time time date duration email hostname ipv4 ipv6 uuid');
const CLAUDE_FORMATS = set('date-time time date duration email hostname uri ipv4 ipv6 uuid');
const OPENAI_UNSUPPORTED = set('allOf not dependentRequired dependentSchemas if then else');
const CLAUDE_ARRAY = set('maxItems uniqueItems contains minContains maxContains');
const CLAUDE_NUMBER = set('minimum maximum exclusiveMinimum exclusiveMaximum multipleOf');
const CLAUDE_BESIDE_OBJECT = set('example ge gt le lt multiple_of max_digits decimal_places');
const GEMINI_IGNORED = set(
  'minLength maxLength minProperties maxProperties uniqueItems contains minContains maxContains',
);

const openai: Rule[] = [
  name(
    'openai/tool-name',
    OPENAI,
    /^[a-zA-Z0-9_-]{1,64}$/,
    '1 to 64 letters, digits, underscores or dashes',
    cite(
      'openaiChatReference',
      'Must be a-z, A-Z, 0-9, or contain underscores and dashes, with a maximum length of 64.',
    ),
    { note: 'Stated in the Chat Completions reference. The Responses reference gives no pattern.' },
  ),
  {
    id: 'openai/tool-count',
    title: 'Fewer than 20 functions at the start of a turn',
    targets: OPENAI,
    effect: 'advice',
    severity: 'info',
    source: cite(
      'openaiFunctions',
      'Aim for fewer than 20 functions available at the start of a turn at any one time, though this is just a soft suggestion.',
    ),
    list: (tools, _c, report) => {
      if (tools.length >= 20)
        report({
          pointer: '',
          message: `${tools.length} tools. OpenAI suggests fewer than 20 at the start of a turn.`,
        });
    },
  },
  {
    id: 'openai/strict-omitted',
    title: 'Responses may silently turn strict mode off when strict is omitted',
    targets: ['openai'],
    effect: 'advice',
    severity: 'info',
    source: cite(
      'openaiFunctions',
      'Responses requests will attempt to normalize your schema into strict mode when possible, and will fall back to non-strict, best-effort function calling if the schema cannot be made compatible with strict mode.',
    ),
    note: 'Only for definitions in the Responses shape.',
    tool: (t, _c, report) => {
      if (t.format === 'openai-responses' && t.strict === null)
        report({
          pointer: t.pointer,
          message:
            'strict is not set. Responses tries strict mode and silently falls back to best effort. Set it to true or false.',
        });
    },
  },
  valid(
    'openai/invalid-schema',
    ['openai'],
    'undocumented',
    cite(
      'openaiChatReference',
      'The parameters the functions accepts, described as a JSON Schema object.',
    ),
  ),
  valid(
    'openai-strict/invalid-schema',
    ['openai-strict'],
    'rejected',
    cite(
      'openaiSchemas',
      'Structured Outputs supports these JSON Schema types and keywords. [...] If you turn on Structured Outputs by supplying strict: true and call the API with an unsupported JSON Schema, you will receive an error.',
    ),
    {},
    'null is accepted as a type: it is not in the list, but the pages use it in examples.',
  ),
  rootObject(
    'openai-strict/root-object',
    ['openai-strict'],
    cite('openaiSchemas', 'Root objects must not be anyOf and must be an object'),
  ),
  {
    id: 'openai-strict/additional-properties',
    title: 'Every object needs additionalProperties: false',
    targets: ['openai-strict'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'openaiFunctions',
      'additionalProperties must be set to false for each object in the parameters.',
    ),
    node: (n, c, report) => closed(n, c, report),
  },
  {
    id: 'openai-strict/all-required',
    title: 'Every property must be listed in required',
    targets: ['openai-strict'],
    effect: 'rejected',
    severity: 'error',
    source: cite('openaiFunctions', 'All fields in properties must be marked as required.'),
    node: (n, c, report) => {
      const missing = optional(n.schema);
      if (missing.length)
        report({
          pointer: at(n, 'properties'),
          message: `${missing.slice(0, 5).map(q).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''} ${missing.length > 1 ? 'are' : 'is'} not in required. Require ${missing.length > 1 ? 'them' : 'it'} and allow null instead.`,
          rewrite: fix.requireAll(n.schema, missing, c.together(n)),
        });
    },
  },
  {
    id: 'openai-strict/unsupported-keyword',
    title: 'Composition and conditional keywords that strict mode refuses',
    targets: ['openai-strict'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'openaiSchemas',
      'Composition: allOf, not, dependentRequired, dependentSchemas, if, then, else',
    ),
    note: 'The page adds that an unsupported schema with strict: true gets an error.',
    node: (n, c, report) => {
      for (const k of Object.keys(n.schema))
        if (OPENAI_UNSUPPORTED.has(k))
          report({
            pointer: at(n, k),
            message: `${k} is not supported in strict mode; the request fails.`,
            rewrite: remove(n, c, k),
          });
    },
  },
  {
    id: 'openai-strict/one-of',
    title: 'oneOf is not on the supported list',
    targets: ['openai-strict'],
    effect: 'undocumented',
    severity: 'warning',
    source: cite('openaiLintExample', 'schema_composition flags oneOf or not.'),
    note: "The guide's lists name neither support nor rejection. OpenAI's own example linter flags it.",
    node: (n, _c, report) => {
      if (has(n.schema, 'oneOf'))
        report({
          pointer: at(n, 'oneOf'),
          message:
            "oneOf is not listed as supported, and OpenAI's example linter flags it. Use anyOf.",
          rewrite: fix.oneOfToAnyOf(n.schema),
        });
    },
  },
  {
    id: 'openai-strict/format',
    title: 'Only nine string formats are accepted',
    targets: ['openai-strict'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'openaiSchemas',
      'format accepts the following string formats. [...] date-time [...] time [...] date [...] duration [...] email [...] hostname [...] ipv4 [...] ipv6 [...] uuid',
    ),
    node: (n, _c, report) => format(n, OPENAI_FORMATS, report),
  },
  {
    id: 'openai-strict/ref-siblings',
    title: 'A $ref should stand alone',
    targets: ['openai-strict'],
    effect: 'advice',
    severity: 'info',
    source: cite(
      'openaiLintExample',
      'If you get schema_ref_siblings, use the local $ref on its own or replace it with the full schema. The check skips this warning under anyOf.',
    ),
    note: 'Anything below an anyOf is skipped, as in the example linter.',
    node: (n, c, report) => {
      for (let up: Node | null = n; up; up = up.parent) if (up.via === 'anyOf') return;
      const extra = Object.keys(n.schema).filter(
        (k) => k !== '$ref' && k !== '$defs' && k !== 'definitions',
      );
      if (has(n.schema, '$ref') && extra.length)
        report({
          pointer: at(n, '$ref'),
          message: `$ref has siblings (${extra.slice(0, 4).join(', ')}). OpenAI's example linter says to use $ref on its own or write the schema out.`,
          rewrite: fix.inlineRef(n.schema, c.root, c.recursive, c.room),
        });
    },
  },
  {
    id: 'openai-strict/missing-type',
    title: 'Arrays need items, and schemas need a type',
    targets: ['openai-strict'],
    effect: 'advice',
    severity: 'warning',
    source: cite(
      'openaiLintExample',
      'If you supply an empty item schema, schema_missing_type points to /schema/properties/@0/items/type.',
    ),
    note: 'const and enum without a type are reported too, following the same page: "For a fixed string, include its type".',
    node: (n, _c, report) => {
      const s = n.schema;
      if (typesOf(s).includes('array') && !isObject(own(s, 'items')))
        report({ pointer: n.pointer, message: 'This array does not say what its items are.' });
      if (n.via && !['type', 'anyOf', 'oneOf', 'allOf', '$ref', 'not', 'if'].some((k) => has(s, k)))
        report({
          pointer: n.pointer,
          message: 'This schema has no type.',
          rewrite: fix.typeFromLiterals(s),
        });
    },
  },
  unlisted(
    'openai-strict/unlisted-keyword',
    ['openai-strict'],
    'Keyword is not on the strict mode list',
    set(
      'type enum const anyOf $ref $defs definitions properties required additionalProperties items description title $schema $comment ' +
        'minLength maxLength pattern format multipleOf minimum maximum exclusiveMinimum exclusiveMaximum minItems maxItems ' +
        'patternProperties oneOf allOf not dependentRequired dependentSchemas if then else',
    ),
    cite(
      'openaiSchemas',
      'Structured Outputs supports a subset of the JSON Schema language. [...] Structured Outputs supports these JSON Schema types and keywords.',
    ),
    'title, $schema and $comment are let through although the page does not list them. patternProperties is let through because the page names it only as unsupported for fine-tuned models.',
  ),
  {
    id: 'openai-strict/size-limits',
    title: 'Limits on nesting, properties, enum values and total string size',
    targets: ['openai-strict'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'openaiSchemas',
      'The root schema and each definition have separate limits of 5,000 object properties. [...] Schemas support up to 10 levels of nesting. [...] up to 120,000 Unicode code points. [...] the limit of 1,000 values per schema. [...] more than 250 values, its string values can total up to 15,000 Unicode code points.',
    ),
    note: 'The page does not define a nesting level. This counts object schemas only, starting again at each definition, so it can miss a violation but should not invent one.',
    tool: (t, c, report) => c && openaiSize(t, c, report),
  },
];

const KEY_VALUE = 'use an array of {key, value} objects';

function closed(n: Node, c: Context, report: Report) {
  const s = n.schema;
  if (!isObjectSchema(s) || own(s, 'additionalProperties') === false) return;
  const together = c.together(n);
  const close = fix.closeObject(s, n.via === '', together);
  // The parts of an allOf share one value, so they are merged first and closed after that.
  const holder = has(s, 'allOf') ? n : n.via === 'allOf' ? n.parent : null;
  let merge: Offer;
  if (typeof close !== 'object' && holder) {
    // Every part asks for the same merge, and it costs as much as all of the parts.
    if (!c.merged.has(holder)) c.merged.set(holder, fix.mergeAllOf(holder.schema));
    merge = c.merged.get(holder);
  }
  report({
    pointer: has(s, 'additionalProperties') ? at(n, 'additionalProperties') : n.pointer,
    message: isObject(own(s, 'additionalProperties'))
      ? `This is a map with arbitrary keys, which strict mode cannot express. To send one, ${KEY_VALUE}.`
      : typeof close === 'string'
        ? 'This object must set additionalProperties to false, but its keys are spread over several schemas. List all of them in one object.'
        : empty(n)
          ? `This object lists no keys. Strict mode needs additionalProperties: false, and then only {} fits. List the keys, or ${KEY_VALUE}.`
          : 'This object must set additionalProperties to false.',
    ...(typeof merge === 'object' && holder
      ? { rewrite: merge, at: holder.pointer }
      : { rewrite: close }),
  });
}

/** An object below the root that names no keys, here or in a schema it is combined with. */
const empty = (n: Node) =>
  n.via !== '' &&
  isObjectSchema(n.schema) &&
  !Object.keys(properties(n.schema) ?? {}).length &&
  !['allOf', 'anyOf', 'oneOf', '$ref'].some((k) => has(n.schema, k));

function format(n: Node, allowed: Set<string>, report: Report) {
  const f = own(n.schema, 'format');
  if (typeof f === 'string' && !allowed.has(f))
    report({
      pointer: at(n, 'format'),
      message: `format ${q(f)} is not one of ${[...allowed].join(', ')}.`,
      rewrite: fix.demote(n.schema, 'format'),
    });
}

const codePoints = (s: string) => [...s].length;

function openaiSize(t: Tool, c: Context, report: Report) {
  const counts = new Map<string, number>();
  let strings = 0;
  let values = 0;
  let deep: Node | null = null;
  for (const n of c.nodes) {
    let unit: Node | null = n;
    while (unit?.parent && unit.via !== '$defs' && unit.via !== 'definitions') unit = unit.parent;
    const key = unit?.pointer ?? '';
    const names = Object.keys(properties(n.schema) ?? {});
    counts.set(key, (counts.get(key) ?? 0) + names.length);
    for (const k of ['$defs', 'definitions']) {
      const d = own(n.schema, k);
      if (isObject(d)) names.push(...Object.keys(d));
    }
    for (const x of names) strings += codePoints(x);
    const e = own(n.schema, 'enum');
    if (Array.isArray(e)) {
      values += e.length;
      const size = e.reduce<number>((a, v) => a + (typeof v === 'string' ? codePoints(v) : 0), 0);
      strings += size;
      if (e.length > 250 && size > 15_000)
        report({
          pointer: at(n, 'enum'),
          message: `An enum with ${e.length} values holds ${size} characters; over 250 values the limit is 15,000.`,
        });
    }
    const k = own(n.schema, 'const');
    if (typeof k === 'string') strings += codePoints(k);
    if (n.objects > 10 && !deep) deep = n;
  }
  const limit = (pointer: string, message: string) => report({ pointer, message });
  if (deep) limit(deep.pointer, 'Objects are nested more than 10 levels deep here.');
  for (const [pointer, count] of counts)
    if (count > 5000) limit(pointer, `${count} object properties; the limit is 5,000.`);
  if (values > 1000)
    limit(t.schemaPointer, `${values} enum values in one schema; the limit is 1,000.`);
  if (strings > 120_000)
    limit(
      t.schemaPointer,
      `Names, enum and const values total ${strings} characters; the limit is 120,000.`,
    );
}

const anthropic: Rule[] = [
  name(
    'anthropic/tool-name',
    CLAUDE,
    /^[a-zA-Z0-9_-]{1,128}$/,
    '1 to 128 letters, digits, underscores or dashes',
    cite('anthropicDefine', 'Must match the regex ^[a-zA-Z0-9_-]{1,128}$.'),
  ),
  valid(
    'anthropic/invalid-schema',
    CLAUDE,
    'undocumented',
    cite('anthropicDefine', 'A JSON Schema object defining the expected parameters for the tool.'),
  ),
  rootObject(
    'anthropic/root-object',
    CLAUDE,
    cite('anthropicReference', 'input_schema: object [...] type: "object"'),
  ),
  {
    id: 'anthropic-strict/additional-properties',
    title: 'Every object needs additionalProperties: false',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'required and additionalProperties (must be set to false for objects) [...] These features return a 400 error with details: [...] additionalProperties set to anything other than false',
    ),
    node: (n, c, report) => closed(n, c, report),
  },
  {
    id: 'anthropic-strict/empty-object',
    title: 'An object that lists no properties can only be {}',
    targets: CLAUDE_STRICT,
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'anthropicRules',
      "The API accepts an object with empty or missing properties, but Claude can only return {} for it. [...] If you don't know the keys in advance, use an array instead. Give each item a key and a value, as in this schema",
    ),
    note: 'The root is not reported, because that is how a tool without parameters looks.',
    node: (n, c, report) => {
      if (empty(n) && !isObject(own(n.schema, 'additionalProperties')) && !c.together(n))
        report({
          pointer: n.pointer,
          message: `This object lists no properties, so Claude can only return {} for it. List the keys, or ${KEY_VALUE}.`,
        });
    },
  },
  {
    id: 'anthropic-strict/property-order',
    title: 'Optional properties belong after the required ones',
    targets: ['anthropic-strict'],
    effect: 'advice',
    severity: 'warning',
    source: cite(
      'anthropicRules',
      "It can skip an optional property, and it can't go back to that property after it writes a later one. [...] If Claude starts with name, the output can't include notes, even when your input has a value for it. [...] If you keep optional properties, list them after the required ones.",
    ),
    note: 'The page limits this to Claude 5.5 and earlier models.',
    node: (n, _c, report) => {
      const names = Object.keys(properties(n.schema) ?? {});
      const skippable = new Set(optional(n.schema));
      const last = names.findLastIndex((k) => !skippable.has(k));
      const early = names.slice(0, Math.max(last, 0)).filter((k) => skippable.has(k));
      if (early.length)
        report({
          pointer: ptr(n.pointer, 'properties', early[0] as string),
          message: `${early.slice(0, 5).map(q).join(', ')}${early.length > 5 ? ` and ${early.length - 5} more` : ''}: optional, but listed before the required ${q(names[last])}. If Claude writes that first, the optional value is lost without an error.`,
          rewrite: fix.requiredFirst(n.schema),
        });
    },
  },
  {
    id: 'anthropic-strict/unsupported-keyword',
    title: 'oneOf, not and numeric constraints return a 400 error',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'These features return a 400 error with details: [...] oneOf (use anyOf instead) [...] not [...] Numerical constraints (such as minimum, maximum, multipleOf)',
    ),
    note: 'exclusiveMinimum and exclusiveMaximum are read as covered by "such as".',
    node: (n, c, report) => {
      for (const k of Object.keys(n.schema))
        if (k === 'oneOf' || k === 'not' || CLAUDE_NUMBER.has(k))
          report({
            pointer: at(n, k),
            message: `${k} returns a 400 error in strict mode.${k === 'oneOf' ? ' Use anyOf.' : ''}`,
            rewrite: k === 'oneOf' ? remove(n, c, k) : fix.demote(n.schema, k),
          });
    },
  },
  {
    id: 'anthropic-strict/array-limits',
    title: 'Only minItems 0 or 1 is supported on arrays',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'These features return a 400 error with details: [...] Array constraints beyond minItems of 0 or 1',
    ),
    note: 'uniqueItems, contains, minContains and maxContains are read as array constraints.',
    node: (n, _c, report) => {
      const s = n.schema;
      for (const k of Object.keys(s))
        if (CLAUDE_ARRAY.has(k))
          report({
            pointer: at(n, k),
            message: `${k} returns a 400 error in strict mode.`,
            rewrite: fix.demote(s, k),
          });
      const min = own(s, 'minItems');
      if (min !== undefined && min !== 0 && min !== 1)
        report({
          pointer: at(n, 'minItems'),
          message: `minItems is ${q(min)}; only 0 and 1 are supported.`,
          rewrite: fix.lowerMinItems(s),
        });
    },
  },
  {
    id: 'anthropic-strict/any-of-siblings',
    title: 'anyOf cannot sit beside type or properties',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'These features return a 400 error with details: [...] anyOf in the same schema object as keywords such as type or properties (annotations such as title and description are fine)',
    ),
    node: (n, _c, report) => {
      if (!has(n.schema, 'anyOf')) return;
      const beside = Object.keys(n.schema).filter(
        (k) =>
          k !== 'anyOf' &&
          STANDARD.has(k) &&
          !fix.ANNOTATIONS.has(k) &&
          !k.startsWith('$') &&
          k !== 'definitions',
      );
      if (beside.length)
        report({
          pointer: at(n, 'anyOf'),
          message: `anyOf is in the same schema object as ${beside.slice(0, 4).join(', ')}, which returns a 400 error.`,
          rewrite: fix.pushTypeIntoUnion(n.schema, 'anyOf'),
        });
    },
  },
  {
    id: 'anthropic-strict/all-of',
    title: 'allOf with conflicting or nested parts',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'These features return a 400 error with details: [...] allOf with schemas that conflict (for example, different type values) [...] allOf with two or more schemas when one of them directly contains $ref, anyOf, or allOf',
    ),
    note: 'Two conflicts are checked: different type values, and a part that is closed although another part requires a key it does not list.',
    node: (n, _c, report) => {
      const parts = own(n.schema, 'allOf');
      if (!Array.isArray(parts)) return;
      const list = parts.filter(isObject);
      const types = new Set(list.map((p) => typesOf(p).sort().join()).filter(Boolean));
      const nested = list.some((p) => has(p, '$ref') || has(p, 'anyOf') || has(p, 'allOf'));
      const required = new Set(
        [n.schema, ...list].flatMap((p) => (Array.isArray(p.required) ? p.required : [])),
      );
      const shut = list.some((p) => {
        if (own(p, 'additionalProperties') !== false || has(p, 'patternProperties')) return false;
        const known = properties(p) ?? {};
        for (const k of required) if (!has(known, String(k))) return true;
        return false;
      });
      const why =
        types.size > 1
          ? 'The allOf parts have different types.'
          : shut
            ? 'One allOf part refuses a key that another one requires, so no value fits.'
            : parts.length > 1 && nested
              ? 'An allOf with several parts has a part that contains $ref, anyOf or allOf.'
              : null;
      if (why)
        report({
          pointer: at(n, 'allOf'),
          message: `${why} That returns a 400 error.`,
          rewrite: fix.mergeAllOf(n.schema),
        });
    },
  },
  {
    id: 'anthropic-strict/enum-values',
    title: 'enum and const take simple values only',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'enum and const (strings, numbers, booleans, or nulls only) [...] These features return a 400 error with details: [...] Complex types within enums',
    ),
    node: (n, _c, report) => {
      const values = own(n.schema, 'enum');
      const complex = (v: Json | undefined) => typeof v === 'object' && v !== null;
      if (Array.isArray(values) && values.some(complex))
        report({ pointer: at(n, 'enum'), message: 'enum contains an object or an array.' });
      if (complex(own(n.schema, 'const')))
        report({ pointer: at(n, 'const'), message: 'const is an object or an array.' });
    },
  },
  {
    id: 'anthropic-strict/enum-case',
    title: 'Enum values that differ only in capitalization',
    targets: ['anthropic-strict'],
    effect: 'advice',
    severity: 'warning',
    source: cite(
      'anthropicTroubleshooting',
      'Compare enum values case-insensitively, and avoid enum values that differ only in capitalization.',
    ),
    note: 'The page limits this to Claude 5.5 and earlier models.',
    node: (n, _c, report) => {
      const e = own(n.schema, 'enum');
      if (!Array.isArray(e)) return;
      const strings = [...new Set(e.filter((v) => typeof v === 'string'))];
      if (new Set(strings.map((v) => v.toLowerCase())).size < strings.length)
        report({
          pointer: at(n, 'enum'),
          message:
            'Some values differ only in capitalization, and the model may return the wrong one.',
        });
    },
  },
  {
    id: 'anthropic-strict/recursive',
    title: 'Recursive definitions return a 400 error',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'These features return a 400 error with details: Recursive schemas that use $defs or definitions',
    ),
    node: (n, c, report) => {
      const r = refTarget(n, c);
      if (r?.kind !== 'local' || !c.recursive.has(r.pointer)) return;
      const inside = n.pointer.slice(c.tool.schemaPointer.length);
      const def = /^\/(\$defs|definitions)\//;
      if (def.test(r.pointer) || def.test(inside))
        report({
          pointer: at(n, '$ref'),
          message: 'This $ref is recursive. Use a flat array in which each item names its parent.',
        });
    },
  },
  {
    id: 'anthropic-strict/root-ref',
    title: 'A reference to the root schema is accepted but cannot be filled',
    targets: ['anthropic-strict'],
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'anthropicRules',
      'The API also accepts a reference to the root schema ("$ref": "#") outside $defs and definitions. On Claude 5.5 and earlier models, Claude can\'t nest a value there, so the output has an empty or invalid value, with no error.',
    ),
    node: (n, c, report) => {
      const inside = n.pointer.slice(c.tool.schemaPointer.length);
      if (own(n.schema, '$ref') === '#' && !/^\/(\$defs|definitions)\//.test(inside))
        report({
          pointer: at(n, '$ref'),
          message:
            'A $ref to the root is accepted, but the value comes back empty or invalid. Use a flat array in which each item names its parent.',
        });
    },
  },
  {
    id: 'anthropic-strict/external-ref',
    title: 'External $ref returns a 400 error',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite('anthropicRules', "External $ref (for example, '$ref': 'http://...')"),
    node: (n, c, report) => {
      if (leaves(n, c))
        report({
          pointer: at(n, '$ref'),
          message: `${q(own(n.schema, '$ref'))} is outside this schema. Copy the definition into $defs.`,
        });
    },
  },
  {
    id: 'anthropic-strict/length-ignored',
    title: 'minLength and maxLength are accepted but not enforced',
    targets: CLAUDE_STRICT,
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'anthropicRules',
      "The API accepts minLength and maxLength but doesn't enforce them, so check string lengths in your own code.",
    ),
    node: (n, _c, report) => ignored(n, set('minLength maxLength'), report),
  },
  {
    id: 'anthropic-strict/pattern',
    title: 'Regex features that pattern does not support',
    targets: CLAUDE_STRICT,
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      "It doesn't support these features: [...] Backreferences to groups [...] Lookahead/lookbehind assertions [...] Word boundaries: \\b, \\B",
    ),
    note: 'The fourth item, "complex {n,m} quantifiers with large ranges", has no stated threshold and is not checked. The pattern is only read as text, never run.',
    node: (n, _c, report) => {
      const p = own(n.schema, 'pattern');
      if (typeof p !== 'string') return;
      const found = regexFeatures(p);
      if (found.length)
        report({
          pointer: at(n, 'pattern'),
          message: `The pattern uses ${found.join(' and ')}, which strict mode does not support.`,
          rewrite: fix.demote(n.schema, 'pattern'),
        });
    },
  },
  {
    id: 'anthropic-strict/format',
    title: 'String format is not on the strict mode list',
    targets: CLAUDE_STRICT,
    effect: 'undocumented',
    severity: 'warning',
    source: cite(
      'anthropicRules',
      'String formats: date-time, time, date, duration, email, hostname, uri, ipv4, ipv6, uuid',
    ),
    node: (n, _c, report) => format(n, CLAUDE_FORMATS, report),
  },
  {
    id: 'anthropic-strict/non-standard-keyword',
    title: 'Keywords outside JSON Schema return a 400 error on later models',
    targets: ['anthropic-strict-later'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicLater',
      "On later models, most keywords that aren't part of JSON Schema also return a 400 error that names the keyword: [...] OpenAPI's nullable and a custom x-order.",
    ),
    note: 'The page says "most", so an unusual keyword may still pass. example, ge, gt, le, lt, multiple_of, max_digits and decimal_places are reported only where the page says they fail: on an object, or next to anyOf or $ref.',
    node: (n, _c, report) => {
      const s = n.schema;
      const strictPlace = isObjectSchema(s) || has(s, 'anyOf') || has(s, '$ref');
      for (const k of Object.keys(s))
        if (!STANDARD.has(k) && (!CLAUDE_BESIDE_OBJECT.has(k) || strictPlace))
          report({
            pointer: at(n, k),
            message: `${k} is not a JSON Schema keyword and returns a 400 error on models later than Claude 5.5.`,
            rewrite: k === 'nullable' ? fix.nullableToType(s) : fix.demote(s, k),
          });
    },
  },
  {
    id: 'anthropic-strict/ignored-constraint',
    title: 'Pydantic-style constraints are accepted but not enforced',
    targets: ['anthropic-strict-later'],
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'anthropicLater',
      "The following keywords return a 400 error only on an object or next to anyOf or $ref. Elsewhere, the API accepts them but doesn't enforce them: [...] ge, gt, le, and lt [...] multiple_of, max_digits, and decimal_places",
    ),
    note: 'example is on the same list, but it is not a constraint, so it is not reported here.',
    node: (n, _c, report) => {
      const s = n.schema;
      if (!isObjectSchema(s) && !has(s, 'anyOf') && !has(s, '$ref'))
        ignored(n, set('ge gt le lt multiple_of max_digits decimal_places'), report);
    },
  },
  unlisted(
    'anthropic-strict/unlisted-custom-keyword',
    ['anthropic-strict'],
    'Keyword outside JSON Schema is not on the strict mode list',
    STANDARD,
    cite('anthropicRules', 'You can use these features in a schema: [...]'),
    'Models later than Claude 5.5 refuse these; see non-standard-keyword.',
  ),
  unlisted(
    'anthropic-strict/unlisted-keyword',
    CLAUDE_STRICT,
    'Keyword is on neither the supported nor the unsupported list',
    set(
      'type enum const anyOf allOf $ref $defs definitions default required additionalProperties properties items format pattern minItems ' +
        'title description $schema $comment oneOf not minLength maxLength ' +
        [...CLAUDE_NUMBER, ...CLAUDE_ARRAY].join(' '),
    ),
    cite('anthropicRules', 'You can use these features in a schema: [...]'),
    'title, description, $schema and $comment are let through. Keywords outside JSON Schema have their own rules.',
    (k) => STANDARD.has(k),
  ),
  {
    id: 'anthropic-strict/request-limits',
    title: 'At most 20 strict tools, 24 optional and 16 union parameters per request',
    targets: ['anthropic-strict'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'Strict tools per request [...] 20 [...] Optional parameters [...] 24 [...] Parameters with union types [...] 16 [...] These limits apply to the combined total across all strict schemas in a single request.',
    ),
    note: 'Assumes every tool in the file is sent as strict in one request. Definitions are counted once, however often they are referenced.',
    list: (tools, contexts, report) => {
      if (tools.length > 20)
        report({ pointer: '', message: `${tools.length} strict tools; the limit is 20.` });
      let opt = 0;
      let unions = 0;
      for (const n of contexts.flatMap((c) => c.nodes)) {
        opt += optional(n.schema).length;
        if (n.prop !== null && (has(n.schema, 'anyOf') || Array.isArray(own(n.schema, 'type'))))
          unions++;
      }
      if (opt > 24)
        report({
          pointer: '',
          message: `${opt} optional parameters across all tools; the limit is 24.`,
        });
      if (unions > 16)
        report({
          pointer: '',
          message: `${unions} parameters with union types across all tools; the limit is 16.`,
        });
    },
  },
  {
    id: 'anthropic-strict/request-limits-later',
    title: 'At most 256 strict tools per request on later models',
    targets: ['anthropic-strict-later'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'anthropicRules',
      'On later models, the only complexity limits are 256 strict tools per request and the additional internal limits.',
    ),
    note: 'The internal limits are not published, so they are not checked.',
    list: (tools, _c, report) => {
      if (tools.length > 256)
        report({ pointer: '', message: `${tools.length} strict tools; the limit is 256.` });
    },
  },
];

/** Finds unsupported constructs in a regex source without running it. */
export function regexFeatures(p: string): string[] {
  const found = new Set<string>();
  let inClass = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\') {
      const next = p[++i] ?? '';
      if (inClass) continue;
      if (/[1-9]/.test(next) || (next === 'k' && p[i + 1] === '<')) found.add('a backreference');
      if (next === 'b' || next === 'B') found.add('a word boundary');
    } else if (inClass) inClass = c !== ']';
    else if (c === '[') inClass = true;
    else if (c === '(' && /^\(\?(=|!|<=|<!)/.test(p.slice(i, i + 4))) found.add('lookaround');
  }
  return [...found];
}

function ignored(n: Node, keys: Set<string>, report: Report) {
  for (const k of Object.keys(n.schema))
    if (keys.has(k))
      report({
        pointer: at(n, k),
        message: `${k} is accepted but not enforced. Check it in your own code.`,
        rewrite: fix.demote(n.schema, k),
      });
}

const gemini: Rule[] = [
  name(
    'gemini/tool-name',
    ['gemini'],
    /^[a-zA-Z0-9_:.-]{1,128}$/,
    '1 to 128 letters, digits, underscores, colons, dots or dashes',
    cite(
      'geminiReference',
      'Must be a-z, A-Z, 0-9, or contain underscores, colons, dots, and dashes, with a maximum length of 128.',
    ),
    { note: 'Stated for generateContent. The Interactions reference gives no pattern.' },
  ),
  {
    id: 'gemini/description-required',
    title: 'A function declaration needs a description',
    targets: ['gemini'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'geminiReference',
      'description: required string [...] A brief description of the function.',
    ),
    note: 'The page marks the field as required. It does not name an error.',
    tool: (t, _c, report) => {
      if (!t.description?.trim())
        report({
          pointer: t.pointer,
          message: 'description is a required field of a function declaration.',
        });
    },
  },
  valid(
    'gemini/invalid-schema',
    ['gemini'],
    'undocumented',
    cite(
      'geminiReference',
      'STRING: String type. [...] NUMBER: Number type. [...] INTEGER: Integer type. [...] BOOLEAN: Boolean type. [...] ARRAY: Array type. [...] OBJECT: Object type. [...] NULL: Null type. [...] maxItems: string',
    ),
    { upper: true, counts: true },
    "Types are accepted all in upper case, as in this reference, and all in lower case, as in most of Google's examples. Counts such as minItems may be strings of digits, because the reference types them as strings.",
  ),
  valid(
    'gemini/invalid-json-schema',
    ['gemini-json'],
    'undocumented',
    cite(
      'geminiSubset',
      'The following values of type are supported: [...] string [...] number [...] integer [...] boolean [...] object [...] array [...] null',
    ),
    {},
    'Stated for structured output. One example on the function calling page has types in upper case, so a root "OBJECT" is not reported as refused.',
  ),
  rootObject(
    'gemini/root-object',
    GEMINI,
    cite(
      'geminiFunctions',
      'Top-level function parameters must use "type": "object" and cannot be a top-level anyOf union.',
    ),
  ),
  {
    id: 'gemini/union-beside-type',
    title: 'anyOf or oneOf beside type is ignored',
    targets: GEMINI,
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'geminiStructured',
      'The API ignores anyOf and oneOf on any node that also sets a sibling type (such as "type": "object" with properties).',
    ),
    node: (n, _c, report) => {
      for (const k of ['anyOf', 'oneOf'] as const)
        if (has(n.schema, k) && has(n.schema, 'type'))
          report({
            pointer: at(n, k),
            message: `${k} next to type is ignored: the branches are not enforced.`,
            rewrite: n.via ? fix.pushTypeIntoUnion(n.schema, k) : undefined,
          });
    },
  },
  {
    id: 'gemini/tool-count',
    title: 'Keep the active set to 10-20 tools',
    targets: GEMINI,
    effect: 'advice',
    severity: 'info',
    source: cite('geminiFunctions', 'Tool Selection: Keep active set to 10-20 tools maximum.'),
    list: (tools, _c, report) => {
      if (tools.length > 20)
        report({
          pointer: '',
          message: `${tools.length} tools. Google suggests an active set of 10 to 20 at most.`,
        });
    },
  },
  {
    id: 'gemini/type-array',
    title: 'type is a single value in the Schema object',
    targets: ['gemini'],
    effect: 'undocumented',
    severity: 'warning',
    source: cite(
      'geminiReference',
      'type: required Type [...] STRING: String type. [...] NULL: Null type. [...] nullable: boolean [...] Indicates if the value may be null.',
    ),
    node: (n, _c, report) => {
      if (Array.isArray(own(n.schema, 'type')))
        report({
          pointer: at(n, 'type'),
          message: 'type is an array. The Schema object takes one type, plus nullable: true.',
          rewrite: fix.splitTypeArray(n.schema),
        });
    },
  },
  {
    id: 'gemini/enum-strings',
    title: 'enum holds strings in the Schema object',
    targets: ['gemini'],
    effect: 'undocumented',
    severity: 'warning',
    source: cite(
      'geminiReference',
      'enum: string array [...] Possible values of the element of Type.STRING with enum format.',
    ),
    node: (n, _c, report) => {
      const e = own(n.schema, 'enum');
      if (Array.isArray(e) && e.some((v) => typeof v !== 'string') && !Array.isArray(n.schema.type))
        report({
          pointer: at(n, 'enum'),
          message: 'enum has values that are not strings. The Schema object defines it as strings.',
          rewrite: fix.demote(n.schema, 'enum'),
        });
    },
  },
  {
    id: 'gemini/unknown-field',
    title: 'Not a field of the Schema object',
    targets: ['gemini'],
    effect: 'undocumented',
    severity: 'warning',
    source: cite(
      'geminiReference',
      "Represents a select subset of an OpenAPI 3.0 schema object. [...] default: [...] included here and ignored so that developers who send schemas with a default field don't get unknown-field errors.",
    ),
    note: 'The page implies that a field it does not list gets an unknown-field error, but does not say so outright, so this stays a warning.',
    node: (n, c, report) => {
      const listed = set(
        'type format title description nullable enum items maxItems minItems properties required minProperties maxProperties ' +
          'minimum maximum minLength maxLength pattern example anyOf propertyOrdering default',
      );
      for (const k of Object.keys(n.schema))
        if (!listed.has(k))
          report({
            pointer: at(n, k),
            message: `${k} is not a field of the Gemini Schema object. ${k === '$ref' || k === '$defs' ? 'Write the schema out, or send it' : 'Remove it, or send the schema'} as parametersJsonSchema.`,
            rewrite: remove(n, c, k),
          });
    },
  },
  {
    id: 'gemini/ignored-keyword',
    title: 'Length, count and uniqueness keywords are ignored',
    targets: ['gemini-json'],
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'geminiInteractions',
      'minLength, maxLength, minProperties, maxProperties, uniqueItems, contains, minContains, and maxContains are ignored and not enforced.',
    ),
    note: 'Stated for the parameters field of the Interactions API. The generateContent reference lists some of these as Schema fields, so the rule is not applied there.',
    node: (n, _c, report) => ignored(n, GEMINI_IGNORED, report),
  },
  {
    id: 'gemini/all-of-ignored',
    title: 'allOf is ignored',
    targets: ['gemini-json'],
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'geminiStructured',
      'allOf (not enforced): The API ignores allOf during schema compilation and does not enforce it during generation.',
    ),
    note: 'Stated for structured output; the function calling page refers to this section.',
    node: (n, _c, report) => {
      if (has(n.schema, 'allOf'))
        report({
          pointer: at(n, 'allOf'),
          message: 'allOf is ignored, so nothing inside it reaches the model as a constraint.',
          rewrite: fix.mergeAllOf(n.schema),
        });
    },
  },
  {
    id: 'gemini/one-of-as-any-of',
    title: 'oneOf behaves like anyOf',
    targets: ['gemini-json'],
    effect: 'ignored',
    severity: 'warning',
    source: cite(
      'geminiStructured',
      'oneOf: Behaves like anyOf. The API does not enforce mutual exclusivity between branches.',
    ),
    note: 'Stated for structured output; the function calling page refers to this section.',
    node: (n, _c, report) => {
      if (has(n.schema, 'oneOf') && !has(n.schema, 'type'))
        report({
          pointer: at(n, 'oneOf'),
          message: 'oneOf is treated as anyOf: a value matching several branches is not refused.',
          rewrite: fix.oneOfToAnyOf(n.schema),
        });
    },
  },
  unlisted(
    'gemini/unlisted-keyword',
    ['gemini-json'],
    'Keyword is not on the supported subset list',
    new Set([
      ...set(
        'type title description properties required additionalProperties enum format minimum maximum items prefixItems minItems maxItems ' +
          'anyOf oneOf allOf $ref $defs propertyOrdering $schema $comment',
      ),
      ...GEMINI_IGNORED,
    ]),
    cite(
      'geminiSubset',
      "Gemini's structured output mode supports a subset of the JSON Schema specification.",
    ),
    '$ref and $defs are let through because the function calling page discusses them, and $schema and $comment because they carry no constraint. The list is stated for structured output.',
  ),
];

const TCHAR = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const mcp: Rule[] = [
  name(
    'mcp/tool-name',
    ['mcp'],
    /^[A-Za-z0-9_.-]{1,128}$/,
    '1 to 128 letters, digits, underscores, hyphens or dots',
    cite(
      'mcpTools',
      'Tool names SHOULD be between 1 and 128 characters in length (inclusive). [...] SHOULD be the only allowed characters: uppercase and lowercase ASCII letters (A-Z, a-z), digits (0-9), underscore (_), hyphen (-), and dot (.)',
    ),
    {
      title: 'Tool names should be 1 to 128 plain characters',
      effect: 'advice',
      severity: 'warning',
    },
  ),
  rootObject(
    'mcp/root-object',
    ['mcp'],
    cite(
      'mcpSchema',
      'Tool arguments are always JSON objects, so type: "object" is required at the root.',
    ),
  ),
  valid(
    'mcp/invalid-schema',
    ['mcp'],
    'rejected',
    cite('mcpBasic', 'Schemas MUST be valid according to their declared or default dialect'),
    {},
    'Checked: the kind of value each keyword has. Not checked: whether pattern is a valid regular expression.',
  ),
  {
    id: 'mcp/composition-types',
    title: 'Keep properties at the root and out of union branches',
    targets: ['mcp'],
    effect: 'advice',
    severity: 'info',
    source: cite(
      'mcpSchema',
      'When using composition keywords, declare properties at the schema root and keep the branches to presence assertions such as required.',
    ),
    note: 'Only allOf, anyOf and oneOf at the root are checked.',
    tool: (t, c, report) => {
      for (const k of ['allOf', 'anyOf', 'oneOf']) {
        const list = c && own(c.root, k);
        if (Array.isArray(list) && list.some((b) => isObject(b) && has(b, 'properties')))
          report({
            pointer: ptr(t.schemaPointer, k),
            message: `A branch of the root ${k} defines properties. Define them at the root, and use branches only for required.`,
          });
      }
    },
  },
  {
    id: 'mcp/no-parameters',
    title: 'Say explicitly that a tool takes no parameters',
    targets: ['mcp'],
    effect: 'advice',
    severity: 'info',
    source: cite(
      'mcpTools',
      '{ "type": "object", "additionalProperties": false } - Recommended: explicitly accepts only empty objects',
    ),
    tool: (t, c, report) => {
      if (c && Object.keys(c.root).join() === 'type' && c.root.type === 'object')
        report({
          pointer: t.schemaPointer,
          message:
            'This accepts any object. For a tool without parameters, add "additionalProperties": false.',
          rewrite: fix.closeObject(c.root, true, false),
        });
    },
  },
  {
    id: 'mcp/dialect',
    title: 'Only JSON Schema 2020-12 is sure to be supported',
    targets: ['mcp'],
    effect: 'advice',
    severity: 'info',
    source: cite(
      'mcpBasic',
      'Implementations MUST support at least 2020-12 and SHOULD document which additional dialects they support',
    ),
    tool: (t, c, report) => {
      const d = c && own(c.root, '$schema');
      if (
        d &&
        !(typeof d === 'string' && /^https:\/\/json-schema\.org\/draft\/2020-12\/schema#?$/.test(d))
      )
        report({
          pointer: ptr(t.schemaPointer, '$schema'),
          message: `The dialect is ${q(d)}. Clients only have to support 2020-12.`,
        });
    },
  },
  {
    id: 'mcp/remote-ref',
    title: 'Clients must not fetch a remote $ref, and should refuse the schema',
    targets: ['mcp'],
    effect: 'advice',
    severity: 'warning',
    source: cite(
      'mcpBasic',
      'Implementations MUST NOT automatically dereference $ref values that resolve to a network URI. [...] Schemas that fail to validate due to an unresolved external $ref SHOULD be rejected rather than silently treated as permissive.',
    ),
    note: 'Advice and not "rejected", because the page says SHOULD and lets clients offer an opt-in to fetch.',
    node: (n, c, report) => {
      const ref = own(n.schema, '$ref');
      if (leaves(n, c) && /^(https?:)?\/\//i.test(String(ref)))
        report({
          pointer: at(n, '$ref'),
          message: `${q(ref)} is on the network, and clients must not fetch it by default and should then refuse the schema. Copy it into $defs.`,
        });
    },
  },
  {
    id: 'mcp/x-mcp-header',
    title: 'Invalid x-mcp-header annotations',
    targets: ['mcp'],
    effect: 'rejected',
    severity: 'error',
    source: cite(
      'mcpHttp',
      'MUST match HTTP field-name token syntax [...] MUST be case-insensitively unique [...] MUST only be applied to parameters with primitive types [...] MUST only be applied to properties that are statically reachable from the schema root',
    ),
    note: 'Clients on the Streamable HTTP transport must drop the whole tool. Other transports may ignore the annotation.',
    tool: (_t, c, report) => {
      const seen = new Set<string>();
      for (const n of c?.nodes ?? []) {
        if (!has(n.schema, 'x-mcp-header')) continue;
        const v = own(n.schema, 'x-mcp-header');
        const bad = (why: string) =>
          report({
            pointer: at(n, 'x-mcp-header'),
            message: `x-mcp-header ${q(v)} ${why}. HTTP clients must drop the whole tool.`,
          });
        if (typeof v !== 'string' || !TCHAR.test(v)) bad('is not a valid HTTP header name');
        else if (seen.has(v.toLowerCase())) bad('is used twice');
        else seen.add(v.toLowerCase());
        if (!['integer', 'string', 'boolean'].includes(String(own(n.schema, 'type'))))
          bad('is on a parameter that is not an integer, string or boolean');
        let up: Node | null = n;
        while (up && up.via === 'properties') up = up.parent;
        if (!up || up.via !== '' || n.via === '') bad('is not reachable through properties alone');
      }
    },
  },
];

export const RULES: Rule[] = [...openai, ...anthropic, ...gemini, ...mcp, ...quality];
