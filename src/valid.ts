/** Is each keyword's value of the kind JSON Schema 2020-12 asks for? Checks shape, never meaning. */
import { type Json, type JsonObject, isObject } from './model.ts';
import { TYPES } from './walk.ts';

export interface Reading {
  /** Types may be in upper case, as Google's reference writes them. */
  upper?: boolean;
  /** Counts may be strings of digits, as Google's reference types them. */
  counts?: boolean;
  /** An older $schema is declared, where items may be a list and exclusive bounds booleans. */
  old?: boolean;
}

const isSchema = (v: Json) => isObject(v) || typeof v === 'boolean';
const isNames = (v: Json) =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') && new Set(v).size === v.length;
const mapOf = (test: (v: Json) => boolean) => (v: Json) =>
  isObject(v) && Object.values(v).every(test);

type Kind = [says: string, test: (v: Json, r: Reading) => boolean];
const SCHEMA: Kind = ['a schema', isSchema];
const SCHEMAS: Kind = [
  'a list of at least one schema',
  (v) => Array.isArray(v) && v.length > 0 && v.every(isSchema),
];
const MAP: Kind = ['an object that holds schemas', mapOf(isSchema)];
const NAMES: Kind = ['a list of different names', isNames];
const NUMBER: Kind = ['a number', (v) => typeof v === 'number'];
const BOUND: Kind = [
  'a number',
  (v, r) => typeof v === 'number' || (!!r.old && typeof v === 'boolean'),
];
const COUNT: Kind = [
  'a whole number, 0 or more',
  (v, r) =>
    (typeof v === 'number' && Number.isInteger(v) && v >= 0) ||
    (!!r.counts && typeof v === 'string' && /^\d+$/.test(v)),
];
const FLAG: Kind = ['true or false', (v) => typeof v === 'boolean'];
const TEXT: Kind = ['a string', (v) => typeof v === 'string'];
const LIST: Kind = ['a list', (v) => Array.isArray(v)];

const KINDS = new Map<string, Kind>();
const are = (kind: Kind, words: string) => words.split(' ').forEach((k) => KINDS.set(k, kind));
are(
  SCHEMA,
  'additionalProperties propertyNames unevaluatedProperties unevaluatedItems contains not if then else contentSchema',
);
are(SCHEMAS, 'allOf anyOf oneOf prefixItems');
are(MAP, 'properties patternProperties $defs definitions dependentSchemas');
are(NAMES, 'required');
are(NUMBER, 'minimum maximum');
are(BOUND, 'exclusiveMinimum exclusiveMaximum');
are(
  COUNT,
  'minLength maxLength minItems maxItems minProperties maxProperties minContains maxContains',
);
are(FLAG, 'uniqueItems deprecated readOnly writeOnly');
are(TEXT, '$id $ref $anchor $comment title description pattern format');
are(LIST, 'enum examples');
KINDS.set('multipleOf', ['a number above 0', (v) => typeof v === 'number' && v > 0]);
KINDS.set('items', ['a schema', (v, r) => isSchema(v) || (!!r.old && SCHEMAS[1](v, r))]);
KINDS.set('dependentRequired', ['an object that holds lists of names', mapOf(isNames)]);
KINDS.set('dependencies', [
  'an object that holds schemas or lists of names',
  mapOf((v) => isSchema(v) || isNames(v)),
]);

const isType = (v: Json, r: Reading) =>
  typeof v === 'string' &&
  (TYPES.has(v) || (!!r.upper && v === v.toUpperCase() && TYPES.has(v.toLowerCase())));

const show = (v: Json) => {
  const s = JSON.stringify(v);
  return s.length > 60 ? s.slice(0, 57) + '...' : s;
};

function typeProblem(t: Json, r: Reading): string | null {
  const list = Array.isArray(t) ? t : [t];
  if (list.length && new Set(list).size === list.length && list.every((x) => isType(x, r)))
    return null;
  const cased = list.every((x) => typeof x === 'string' && TYPES.has(x.toLowerCase()));
  return cased && list.length
    ? `type ${show(t)} must be in lower case${Array.isArray(t) ? ', without repeats' : ''}.`
    : `type ${show(t)} is not one of ${[...TYPES].join(', ')}.`;
}

/** Every keyword of this one schema (not its subschemas) whose value cannot be right. */
export function problems(s: JsonObject, reading: Reading): { key: string; message: string }[] {
  const out: { key: string; message: string }[] = [];
  for (const [key, v] of Object.entries(s)) {
    if (key === 'type') {
      const message = typeProblem(v, reading);
      if (message) out.push({ key, message });
      continue;
    }
    const kind = KINDS.get(key);
    if (kind && !kind[1](v, reading))
      out.push({ key, message: `${key} must be ${kind[0]}, not ${show(v)}.` });
  }
  return out;
}
