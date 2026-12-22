import { InputError, type Json, type JsonObject, LIMITS, isObject, own, ptr } from './model.ts';

export interface Node {
  schema: JsonObject;
  pointer: string;
  parent: Node | null;
  /** Keyword that holds this schema, or '' for the root. */
  via: string;
  /** Property name when `via` is "properties". */
  prop: string | null;
  /** Object schemas from the root (or definition) down to here, this one included. */
  objects: number;
  /** Object and array schemas from the root (or definition) down to here. */
  levels: number;
}

export const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const MAPS = [
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
  'dependencies',
];
const LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
const SINGLES = [
  'items',
  'additionalProperties',
  'not',
  'if',
  'then',
  'else',
  'contains',
  'propertyNames',
  'unevaluatedItems',
  'unevaluatedProperties',
  'additionalItems',
  'contentSchema',
];

/** Keywords whose subschemas always describe the same value as the schema that holds them. */
export const TOGETHER = new Set([
  'allOf',
  'not',
  'if',
  'then',
  'else',
  'dependentSchemas',
  'dependencies',
]);
const SAME_VALUE = new Set([...TOGETHER, 'anyOf', 'oneOf']);

/** The type names, in lower case where they differ from a real type only in case ("OBJECT"). */
export const typesOf = (s: JsonObject): string[] => {
  const t = own(s, 'type');
  return (Array.isArray(t) ? t : [t])
    .filter((x) => typeof x === 'string')
    .map((x) => (TYPES.has(x.toLowerCase()) ? x.toLowerCase() : x));
};
export const isObjectSchema = (s: JsonObject) =>
  typesOf(s).includes('object') || (!Object.hasOwn(s, 'type') && Object.hasOwn(s, 'properties'));

/**
 * Lists every subschema once, parents first. It follows schema keywords only, so a property that
 * happens to be called "oneOf", or data inside enum, const, default and examples, is never
 * mistaken for a schema. $ref is not followed.
 */
export function walk(root: JsonObject, rootPointer: string): Node[] {
  const out: Node[] = [];
  const add = (schema: Json, pointer: string, parent: Node | null, via: string, prop?: string) => {
    if (!isObject(schema)) return;
    // A definition starts counting afresh; an anyOf branch describes the same value as its parent.
    const base = via === '$defs' || via === 'definitions' ? null : parent;
    const same = SAME_VALUE.has(via) && parent ? parent.parent : base;
    const object = isObjectSchema(schema) ? 1 : 0;
    const level = object || typesOf(schema).includes('array') ? 1 : 0;
    const node: Node = {
      schema,
      pointer,
      parent,
      via,
      prop: prop ?? null,
      objects: Math.max(base?.objects ?? 0, (same?.objects ?? 0) + object),
      levels: Math.max(base?.levels ?? 0, (same?.levels ?? 0) + level),
    };
    out.push(node);
    for (const k of MAPS) {
      const m = own(schema, k);
      if (isObject(m))
        for (const [name, s] of Object.entries(m))
          add(s, ptr(pointer, k, name), node, k, k === 'properties' ? name : undefined);
    }
    for (const k of [...LISTS, 'items']) {
      const l = own(schema, k);
      if (Array.isArray(l)) l.forEach((s, i) => add(s, ptr(pointer, k, i), node, k));
    }
    for (const k of SINGLES) add(own(schema, k) ?? null, ptr(pointer, k), node, k);
  };
  add(root, rootPointer, null, '');
  return out;
}

export type Resolved =
  | { kind: 'local'; schema: JsonObject; pointer: string }
  | { kind: 'missing' | 'external' | 'anchor' };

/** Resolves a $ref inside one tool schema. Never fetches anything. */
export function resolve(root: JsonObject, ref: string): Resolved {
  if (!ref.startsWith('#')) return { kind: 'external' };
  if (ref !== '#' && !ref.startsWith('#/')) return { kind: 'anchor' };
  let at: Json | undefined = root;
  let path: string[];
  try {
    path = decodeURIComponent(ref.slice(1))
      .split('/')
      .slice(1)
      .map((k) => k.replaceAll('~1', '/').replaceAll('~0', '~'));
  } catch {
    return { kind: 'missing' };
  }
  for (const key of path) {
    if (Array.isArray(at)) at = /^\d+$/.test(key) ? at[Number(key)] : undefined;
    else at = isObject(at) ? own(at, key) : undefined;
  }
  return isObject(at)
    ? { kind: 'local', schema: at, pointer: ptr('', ...path) }
    : { kind: 'missing' };
}

/** What decides whether a rewrite can be shown to be safe. */
export interface Facts {
  /** Every $ref in the JSON, wherever it is. */
  refs: { from: string; ref: string }[];
  /** Every $id, the root's included. */
  ids: string[];
  /** A keyword that gives part of the schema its own name or scope, if there is one. */
  scope: string | null;
  /** Every key used anywhere. */
  keys: Set<string>;
  /** items is a list somewhere. */
  itemList: boolean;
}

/**
 * Reads all of the JSON and not only what walk() knows to be a schema. A reference can come from,
 * or lead through, a keyword this tool has never heard of. Taking data for a reference by mistake
 * only holds a rewrite back.
 */
export function survey(root: JsonObject): Facts {
  const facts: Facts = { refs: [], ids: [], scope: null, keys: new Set(), itemList: false };
  const stack: [Json, string][] = [[root, '']];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [v, at] = top;
    if (typeof v !== 'object' || v === null) continue;
    for (const [k, child] of Object.entries(v)) {
      if (!Array.isArray(v)) {
        facts.keys.add(k);
        if (k === 'items' && Array.isArray(child)) facts.itemList = true;
        if (typeof child === 'string') {
          if (k === '$ref') facts.refs.push({ from: at, ref: child });
          if (k === '$id') facts.ids.push(child);
          if (
            (k === '$id' && at) ||
            ['$anchor', '$dynamicAnchor', '$dynamicRef', '$recursiveRef'].includes(k)
          )
            facts.scope = k;
        }
      }
      if (typeof child === 'object' && child !== null) stack.push([child, ptr(at, k)]);
    }
  }
  return facts;
}

/** Pointers, relative to the schema root, that a $ref points to, and those that can reach themselves. */
export function refTargets(root: JsonObject, found: Facts['refs']) {
  const refs: { from: string; to: string }[] = [];
  for (const { from, ref } of found) {
    const r = resolve(root, ref);
    if (r.kind === 'local') refs.push({ from, to: r.pointer });
  }
  if (refs.length > LIMITS.refs)
    throw new InputError(
      `One tool has more than ${LIMITS.refs} $ref keywords. Split the schema into smaller tools.`,
    );
  const targets = [...new Set(refs.map((r) => r.to))];
  const edges = new Map(
    targets.map((t) => [
      t,
      new Set(refs.filter((r) => r.from === t || r.from.startsWith(t + '/')).map((r) => r.to)),
    ]),
  );
  const cyclic = new Set<string>();
  for (const t of targets) {
    const seen = new Set<string>();
    const stack = [...(edges.get(t) ?? [])];
    for (let x = stack.pop(); x !== undefined && !seen.has(t); x = stack.pop())
      if (!seen.has(x)) {
        seen.add(x);
        stack.push(...(edges.get(x) ?? []));
      }
    if (seen.has(t)) cyclic.add(t);
  }
  return { targets, cyclic };
}
