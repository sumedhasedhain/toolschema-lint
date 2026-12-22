/**
 * Schema rewrites. "safe" means the rewritten schema accepts and rejects exactly the same JSON
 * values as before; test/semantics.test.ts checks that claim against Ajv. Anything else is
 * "changes" and carries a note saying what is lost or gained.
 */
import {
  type Json,
  type JsonObject,
  LIMITS,
  type Offer,
  type Rewrite,
  canonical,
  isObject,
  measure,
  own,
  ptr,
  put,
} from './model.ts';
import { type Node, TOGETHER, TYPES, resolve, typesOf, walk } from './walk.ts';

/** Keywords that never affect validation. */
export const ANNOTATIONS = new Set([
  'title',
  'description',
  'default',
  'examples',
  'example',
  'deprecated',
  'readOnly',
  'writeOnly',
  '$comment',
  '$schema',
  'propertyOrdering',
]);
const CONTAINERS = new Set(['$defs', 'definitions']);
const isAssertion = (k: string) => !ANNOTATIONS.has(k) && !CONTAINERS.has(k) && !k.startsWith('x-');

const clone = <T extends Json>(v: T): T => structuredClone(v);
const show = (v: Json) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 200 ? s.slice(0, 197) + '...' : s;
};
const replaceAll = (s: JsonObject, next: JsonObject) => {
  for (const k of Object.keys(s)) delete s[k];
  for (const [k, v] of Object.entries(next)) put(s, k, v);
};
const describe = (s: JsonObject, text: string) => {
  const d = own(s, 'description');
  const before = typeof d === 'string' ? d.trimEnd() : '';
  s.description = before ? `${before}${/[.!?:;]$/.test(before) ? '' : '.'} ${text}` : text;
};
const safe = (note: string, apply: () => boolean | void, moves: string[] = []): Rewrite => ({
  kind: 'safe',
  note,
  moves,
  apply: () => apply() !== false,
});
const changes = (note: string, apply: () => boolean | void, moves: string[] = []): Rewrite => ({
  kind: 'changes',
  note,
  moves,
  apply: () => apply() !== false,
});

/** A $ref can only point into a keyword that holds an object or a list. */
const holds = (s: JsonObject, key: string) =>
  typeof s[key] === 'object' && s[key] !== null ? [ptr('', key)] : [];

/**
 * Removes a keyword, keeping what it said as text in the description. `unevaluated`: the schema
 * uses unevaluatedProperties somewhere, which additionalProperties: true has an effect on.
 */
export function demote(s: JsonObject, key: string, unevaluated = false): Offer {
  const value = s[key] as Json;
  if (key === 'additionalProperties' && value === true && unevaluated)
    return 'additionalProperties: true matters here, because the schema also uses unevaluatedProperties.';
  if (key === 'additionalProperties' && value === true)
    return safe(
      'Removed additionalProperties: true, which is the default.',
      () => void delete s[key],
    );
  if (ANNOTATIONS.has(key) || key.startsWith('x-')) {
    const keep = key === 'default' || key === 'examples' || key === 'example';
    return safe(
      `Removed ${key}${keep ? ' and kept its value in the description' : ''}; it never affected validation.`,
      () => {
        delete s[key];
        if (key === 'default') describe(s, `Default: ${show(value)}.`);
        else if (keep) describe(s, `Example: ${show(value)}.`);
      },
      holds(s, key),
    );
  }
  // As text, these would leave their keys out of the schema, and a closed object refuses them.
  const unit = /^(if|then|else)$/.test(key) ? ['if', 'then', 'else'] : [key];
  const names = new Set<string>();
  if (
    (TOGETHER.has(key) || key === 'dependentRequired') &&
    key !== 'not' &&
    (!namesIn(
      Object.fromEntries(unit.filter((k) => Object.hasOwn(s, k)).map((k) => [k, s[k] as Json])),
      names,
    ) ||
      !lists(s, names))
  )
    return `${key} names keys that are not in the properties beside it. Add them there first.`;
  return changes(
    `The schema no longer enforces ${key}: ${show(value)}. It is now only text in the description, so check it in your code.`,
    () => {
      delete s[key];
      describe(s, `Constraint: ${key} ${show(value)}.`);
    },
    holds(s, key),
  );
}

/** "OBJECT" as "object". The first spelling means nothing in JSON Schema, so this is not "safe". */
export function lowerType(s: JsonObject): Rewrite | undefined {
  const next = [...new Set(typesOf(s))];
  const t = s.type as Json;
  if (!next.length || !next.every((x) => TYPES.has(x))) return undefined;
  if (Array.isArray(t) && t.some((x) => typeof x !== 'string')) return undefined;
  return changes(
    `Wrote type ${show(t)} in lower case. JSON Schema gives the old spelling no meaning, so check that this is the type you want.`,
    () => {
      s.type = Array.isArray(t) ? next : (next[0] as string);
    },
  );
}

/** Lists required properties before optional ones. The order means nothing to a validator. */
export function requiredFirst(s: JsonObject): Offer {
  const props = s.properties as JsonObject;
  const required = new Set(Array.isArray(s.required) ? s.required : []);
  const names = Object.keys(props);
  const next: JsonObject = {};
  for (const k of [
    ...names.filter((k) => required.has(k)),
    ...names.filter((k) => !required.has(k)),
  ])
    put(next, k, props[k] as Json);
  // JavaScript always lists names such as "1" first.
  if (Object.keys(next).join('\n') === names.join('\n'))
    return 'names that are whole numbers cannot be moved.';
  return safe('Moved the optional properties after the required ones.', () => {
    s.properties = next;
  });
}

/** const: "x" is exactly enum: ["x"]. */
export function constToEnum(s: JsonObject): Rewrite | undefined {
  if (Object.hasOwn(s, 'enum')) return undefined;
  return safe(
    'Replaced const with a one-value enum.',
    () => {
      const value = s.const as Json;
      delete s.const;
      s.enum = [value];
    },
    holds(s, 'const'),
  );
}

/** For integers, x > n is x >= floor(n) + 1. */
export function inclusiveBound(s: JsonObject, key: string): Offer {
  const other = key === 'exclusiveMinimum' ? 'minimum' : 'maximum';
  const n = s[key];
  const types = typesOf(s);
  const bound =
    typeof n !== 'number' ? NaN : key === 'exclusiveMinimum' ? Math.floor(n) + 1 : Math.ceil(n) - 1;
  if (types.length === 1 && types[0] === 'integer' && Number.isSafeInteger(bound))
    return safe(`Replaced ${key} ${n} with ${other} ${bound}; the same for integers.`, () => {
      delete s[key];
      const old = own(s, other);
      s[other] =
        typeof old !== 'number'
          ? bound
          : other === 'minimum'
            ? Math.max(old, bound)
            : Math.min(old, bound);
    });
  return demote(s, key);
}

/**
 * How much one schema may still grow in a pass. Definitions that use each other can multiply at
 * every step. The first copy that does not fit ends inlining for the pass, so the work is bounded
 * by the limits and not by the number of references.
 */
export class Room {
  #root: JsonObject;
  #left: { values: number; depth: number; refs: number } | null = null;
  #full = false;
  constructor(root: JsonObject) {
    this.#root = root;
  }
  take(part: JsonObject): boolean {
    if (this.#full) return false;
    const refs = (x: JsonObject) => walk(x, '').filter((n) => Object.hasOwn(n.schema, '$ref'));
    if (!this.#left) {
      const all = measure(this.#root);
      this.#left = {
        values: LIMITS.values / 4 - all.values,
        depth: LIMITS.depth - 10 - all.depth,
        refs: LIMITS.refs - refs(this.#root).length,
      };
    }
    const size = measure(part);
    this.#left.values -= size.values;
    this.#left.refs -= refs(part).length;
    this.#full = this.#left.values < 0 || this.#left.refs < 0 || this.#left.depth - size.depth < 0;
    return !this.#full;
  }
}

/** Copies a non-recursive definition over its $ref. */
export function inlineRef(
  s: JsonObject,
  root: JsonObject,
  recursive: Set<string>,
  room: Room,
): Rewrite | undefined {
  const r = resolve(root, String(s.$ref));
  if (r.kind !== 'local' || recursive.has(r.pointer) || r.pointer === '') return undefined;
  if (Object.keys(s).some((k) => k !== '$ref' && isAssertion(k))) return undefined;
  if (Object.keys(r.schema).some((k) => CONTAINERS.has(k))) return undefined;
  return {
    ...safe(`Inlined ${show(s.$ref as Json)}.`, () => {
      if (!room.take(r.schema)) return false;
      const rest = clone(s);
      delete rest.$ref;
      replaceAll(s, { ...clone(r.schema), ...rest });
      return true;
    }),
    follows: true,
  };
}

/** Removes $defs; `moves` holds this back until nothing points into it. */
export function dropDefs(s: JsonObject, key: string): Rewrite {
  return safe(`Removed ${key}; nothing refers to it any more.`, () => void delete s[key], [
    ptr('', key),
  ]);
}

const MERGE_BLOCKERS = [
  '$ref',
  '$dynamicRef',
  'additionalProperties',
  'patternProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'items',
  'prefixItems',
  'additionalItems',
  'contains',
  'minContains',
  'maxContains',
  'if',
  'then',
  'else',
  'nullable',
];

const UNMERGED =
  'the parts of the allOf cannot be merged without changing what they mean together.';

/** Folds allOf into its parent when no keyword would have to mean two things at once. */
export function mergeAllOf(s: JsonObject): Offer {
  const parts = s.allOf;
  if (!Array.isArray(parts) || !parts.length || !parts.every(isObject)) return undefined;
  const parent = clone(s);
  delete parent.allOf;
  const all = [parent, ...(parts as JsonObject[])];
  const asserting = all.filter((p) => Object.keys(p).some(isAssertion));
  // One asserting part can be lifted whole; several must not hold keywords that read each other.
  if (asserting.length > 1 && all.some((p) => MERGE_BLOCKERS.some((k) => Object.hasOwn(p, k))))
    return UNMERGED;
  if (
    (parts as JsonObject[]).some((p) =>
      Object.keys(p).some((k) => CONTAINERS.has(k) || k === '$id'),
    )
  )
    return UNMERGED;
  const out: JsonObject = {};
  const required = new Set<Json>();
  for (const part of all)
    for (const [k, v] of Object.entries(part)) {
      const have = own(out, k);
      if (k === 'required' && Array.isArray(v)) {
        for (const name of v) required.add(name);
        // Holds the place, so that keys keep their order.
        out.required ??= [];
      } else if (have === undefined) put(out, k, clone(v));
      else if (k === 'properties' && isObject(have) && isObject(v)) {
        for (const [name, p] of Object.entries(v)) {
          const h = own(have, name);
          if (h !== undefined && canonical(h) !== canonical(p)) return UNMERGED;
          put(have, name, clone(p));
        }
      } else if (canonical(have) === canonical(v)) continue;
      else if (k === 'description' && typeof have === 'string' && typeof v === 'string')
        describe(out, v);
      else if (!isAssertion(k)) continue;
      else return UNMERGED;
    }
  if (Array.isArray(out.required)) out.required = [...required];
  return safe('Merged allOf into the schema that holds it.', () => replaceAll(s, out), ['/allOf']);
}

const literals = (s: Json | undefined): Set<string> | null =>
  !isObject(s)
    ? null
    : Object.hasOwn(s, 'const')
      ? new Set([canonical(s.const as Json)])
      : Array.isArray(s.enum)
        ? new Set(s.enum.map(canonical))
        : null;

interface Branch {
  /** JSON types it can match, with integer counted as number. Empty means any. */
  types: Set<string>;
  values: Set<string> | null;
  /** For an object: the values of each required property that lists them. */
  keys: Map<string, Set<string>>;
}
function branch(s: JsonObject): Branch {
  if (s.nullable === true) return { types: new Set(), values: null, keys: new Map() };
  const named = typesOf(s);
  const types = new Set(
    named.every((t) => TYPES.has(t)) ? named.map((t) => (t === 'integer' ? 'number' : t)) : [],
  );
  const keys: Branch['keys'] = new Map();
  if (types.size === 1 && types.has('object') && isObject(s.properties))
    for (const k of new Set(Array.isArray(s.required) ? s.required : [])) {
      const values = typeof k === 'string' ? literals(own(s.properties, k)) : null;
      if (values) keys.set(k as string, values);
    }
  return { types, values: literals(s), keys };
}

/** True if no value is in two of the sets. Looks at each value once. */
function separate(sets: (Set<string> | null | undefined)[]): boolean {
  const seen = new Set<string>();
  for (const set of sets) {
    if (!set) return false;
    for (const v of set) {
      if (seen.has(v)) return false;
      seen.add(v);
    }
  }
  return true;
}

/**
 * True only when no value can match two of the schemas. A shared list of literals or one shared
 * discriminator settles any number of branches in one pass; comparing every pair is left for
 * small unions, because it grows with the square of their number.
 */
const PAIRS = 40;
export function disjoint(list: JsonObject[]): boolean {
  const all = list.map(branch);
  const any = all.filter((b) => !b.types.size);
  return [...new Set(all.flatMap((b) => [...b.types])), ''].every((type) => {
    // Only branches that share a type can match the same value.
    const same = type ? [...all.filter((b) => b.types.has(type)), ...any] : any;
    if (same.length < 2 || separate(same.map((b) => b.values))) return true;
    for (const k of [...(same[0] as Branch).keys.keys()].slice(0, PAIRS))
      if (separate(same.map((b) => b.keys.get(k)))) return true;
    return (
      same.length <= PAIRS &&
      same.every((a, i) =>
        same
          .slice(i + 1)
          .every(
            (b) =>
              separate([a.values, b.values]) ||
              [...a.keys].slice(0, PAIRS).some(([k, v]) => separate([v, b.keys.get(k)])),
          ),
      )
    );
  });
}

export function oneOfToAnyOf(s: JsonObject): Rewrite | undefined {
  const branches = s.oneOf;
  if (!Array.isArray(branches) || !branches.every(isObject) || Object.hasOwn(s, 'anyOf'))
    return undefined;
  const apart = disjoint(branches as JsonObject[]);
  const apply = () => {
    const next = Object.fromEntries(
      Object.entries(s).map(([k, v]) => [k === 'oneOf' ? 'anyOf' : k, v]),
    );
    replaceAll(s, next);
  };
  return apart
    ? safe('Replaced oneOf with anyOf; the branches cannot overlap, so nothing changes.', apply, [
        '/oneOf',
      ])
    : changes(
        'Replaced oneOf with anyOf. A value that matches several branches used to be rejected and is now accepted.',
        apply,
        ['/oneOf'],
      );
}

/**
 * Schemas that describe a value together with another schema, such as the parts of an allOf, also
 * when they get there through a $ref or a union. What is said about their keys has to fit the
 * other schema too, so they must not be closed one by one.
 */
export function combined(nodes: Node[], root: JsonObject, rootPointer: string): Set<Node> {
  const at = new Map(nodes.map((n) => [n.pointer.slice(rootPointer.length), n]));
  const next = new Map<Node, Node[]>();
  const link = (from: Node, to: Node) => {
    const have = next.get(from);
    if (have) have.push(to);
    else next.set(from, [to]);
  };
  const asserts = new Map<Node, number>();
  const others = (n: Node, beside: string) => {
    let count = asserts.get(n);
    if (count === undefined) {
      count = Object.keys(n.schema).filter((k) => isAssertion(k) && k !== 'type').length;
      asserts.set(n, count);
    }
    return count > (Object.hasOwn(n.schema, beside) ? 1 : 0);
  };
  const out = new Set<Node>();
  for (const n of nodes) {
    if (TOGETHER.has(n.via)) out.add(n);
    else if (n.parent && (n.via === 'anyOf' || n.via === 'oneOf')) {
      if (others(n.parent, n.via)) out.add(n);
      else link(n.parent, n);
    }
    const ref = own(n.schema, '$ref');
    const r = typeof ref === 'string' ? resolve(root, ref) : null;
    const target = r?.kind === 'local' ? at.get(r.pointer) : undefined;
    if (target && others(n, '$ref')) out.add(target);
    else if (target) link(n, target);
  }
  // A Set also visits what is added while it is being read.
  for (const n of out) for (const m of next.get(n) ?? []) out.add(m);
  return out;
}

const lists = (s: JsonObject, names: Set<string>) => {
  const props = own(s, 'properties');
  return [...names].every((k) => isObject(props) && Object.hasOwn(props, k));
};

/**
 * Collects the names that this schema, or one that describes the same value, defines or asks for.
 * False if they cannot all be known. `defined`: only the names under properties, and false if one of
 * the schemas also has a say about names it does not list.
 */
function namesIn(s: Json, into: Set<string>, defined = false): boolean {
  if (!isObject(s)) return true;
  if (['$ref', '$dynamicRef'].some((k) => Object.hasOwn(s, k))) return false;
  if (defined && Object.hasOwn(s, 'additionalProperties')) return false;
  const add = (v: Json | undefined) => {
    if (Array.isArray(v) && !defined) for (const x of v) if (typeof x === 'string') into.add(x);
  };
  if (isObject(s.properties)) for (const k of Object.keys(s.properties)) into.add(k);
  add(own(s, 'required'));
  if (isObject(s.dependentRequired)) Object.values(s.dependentRequired).forEach(add);
  const parts: Json[] = [];
  for (const k of ['allOf', 'anyOf', 'oneOf']) {
    const v = own(s, k);
    if (Array.isArray(v)) parts.push(...v);
  }
  for (const k of ['if', 'then', 'else']) parts.push(own(s, k) ?? null);
  for (const k of ['dependentSchemas', 'dependencies']) {
    const v = own(s, k);
    if (isObject(v)) {
      Object.values(v).forEach(add);
      parts.push(...Object.values(v));
    }
  }
  return parts.every((p) => namesIn(p, into, defined));
}

/** {type: T, anyOf: [...]} is {anyOf: [{type: T, ...}, ...]} when type is the only sibling. */
export function pushTypeIntoUnion(s: JsonObject, key: 'anyOf' | 'oneOf'): Rewrite | undefined {
  const branches = s[key];
  if (!Array.isArray(branches) || !branches.length || !branches.every(isObject)) return undefined;
  const siblings = Object.keys(s).filter((k) => k !== key && isAssertion(k));
  if (siblings.length !== 1 || siblings[0] !== 'type') return undefined;
  const type = s.type as Json;
  const list = branches as JsonObject[];
  if (
    list.some(
      (b) =>
        Object.hasOwn(b, '$ref') ||
        Object.hasOwn(b, 'nullable') ||
        (Object.hasOwn(b, 'type') && canonical(b.type as Json) !== canonical(type)),
    )
  )
    return undefined;
  return safe(
    `Moved type into each ${key} branch.`,
    () => {
      s[key] = list.map((b) => ({ type: clone(type), ...b }));
      delete s.type;
    },
    [`/${key}`],
  );
}

const COMPOSED = ['const', 'enum', 'not', 'if', 'allOf', 'anyOf', 'oneOf', '$ref'];

/** Turns a type array into nullable or anyOf, the forms the Gemini Schema object has. */
export function splitTypeArray(s: JsonObject): Offer {
  const types = [...new Set(typesOf(s))];
  if (!types.length || Object.hasOwn(s, 'nullable')) return undefined;
  if (types.length === 1)
    return safe('Replaced a one-item type array with the type.', () => {
      s.type = types[0] as string;
    });
  const rest = types.filter((t) => t !== 'null');
  const values = Object.hasOwn(s, 'const') ? [s.const as Json] : own(s, 'enum');
  if (rest.length < types.length && rest.length && Array.isArray(values) && !values.includes(null))
    return safe('Removed "null" from the type; the listed values never allowed it.', () => {
      s.type = rest.length === 1 ? (rest[0] as string) : rest;
    });
  if (types.includes('null') && Array.isArray(s.enum) && s.enum.includes(null)) {
    if (Object.keys(s).some((k) => isAssertion(k) && k !== 'type' && k !== 'enum'))
      return undefined;
    return safe('Split the null out of the type and enum into its own anyOf branch.', () => {
      const values = (s.enum as Json[]).filter((v) => v !== null);
      delete s.enum;
      delete s.type;
      s.anyOf = [
        ...(values.length
          ? [{ type: rest.length === 1 ? (rest[0] as string) : rest, enum: values }]
          : []),
        { type: 'null' },
      ];
    });
  }
  if (types.includes('null') && rest.length === 1)
    return COMPOSED.some((k) => Object.hasOwn(s, k))
      ? 'the schema also has a keyword that may refuse null, and Google does not say whether nullable: true overrides it.'
      : safe(
          'Replaced the "null" type with nullable: true, the Gemini and OpenAPI spelling.',
          () => {
            s.type = rest[0] as string;
            s.nullable = true;
          },
        );
  if (Object.hasOwn(s, 'anyOf')) return undefined;
  return safe('Replaced the type array with an anyOf of single types.', () => {
    delete s.type;
    s.anyOf = types.map((t) => ({ type: t }));
  });
}

/**
 * nullable: true as JSON Schema writes it. Never "safe": OpenAPI readers accepted null before, and
 * JSON Schema readers, to whom nullable means nothing, did not.
 */
export function nullableToType(s: JsonObject): Offer {
  if (s.nullable !== true && typesOf(s).includes('null'))
    return 'nullable: false contradicts the "null" in its type.';
  if (s.nullable !== true)
    return safe('Removed nullable: false, which is the default.', () => void delete s.nullable);
  const types = typesOf(s);
  const picky =
    ['const', 'allOf', 'anyOf', 'oneOf', '$ref'].some((k) => Object.hasOwn(s, k)) ||
    (Array.isArray(s.enum) && !s.enum.includes(null));
  if (picky)
    // "null" in the type would not help here: the other keyword still refuses null.
    return changes(
      'Replaced nullable: true with an anyOf that has a null branch. Null is now accepted; before, strict readers of the enum or other keywords beside nullable refused it.',
      () => {
        delete s.nullable;
        replaceAll(s, wrapNullable(s));
      },
      inside(s, ''),
    );
  if (!types.length) return undefined;
  return changes(
    'Replaced nullable: true with "null" in the type. nullable is not part of JSON Schema, so validators that follow it refused null before and accept it now.',
    () => {
      delete s.nullable;
      s.type = [...new Set([...types, 'null'])];
    },
  );
}

export function closeObject(s: JsonObject, isRoot: boolean, together: boolean): Offer {
  const props = own(s, 'properties');
  const listed = isObject(props) && Object.keys(props).length > 0;
  // Closing a map such as {type: object} would leave a parameter that can only ever be {}.
  if (isObject(own(s, 'additionalProperties')) || (!listed && !isRoot)) return undefined;
  if (Object.hasOwn(s, 'patternProperties')) return undefined;
  if (together)
    return 'another schema describes the same object, and closing this one could refuse the keys of the other.';
  const names = new Set<string>();
  if (!namesIn(s, names) || !lists(s, names))
    return 'keys are defined or required outside its own properties, and closing it would refuse them.';
  return changes(
    'Set additionalProperties to false. Keys that are not listed used to be accepted and are now rejected.',
    () => {
      s.additionalProperties = false;
    },
  );
}

/** Spells out the type that const or enum values already imply. */
export function typeFromLiterals(s: JsonObject): Rewrite | undefined {
  const values = Object.hasOwn(s, 'const') ? [s.const as Json] : own(s, 'enum');
  if (!Array.isArray(values) || !values.length || Object.hasOwn(s, 'nullable')) return undefined;
  if (values.some((v) => typeof v === 'object' && v !== null)) return undefined;
  const types = [
    ...new Set(
      values.map((v) =>
        v === null
          ? 'null'
          : typeof v === 'number'
            ? Number.isInteger(v)
              ? 'integer'
              : 'number'
            : typeof v,
      ),
    ),
  ];
  const kept = types.filter((t) => t !== 'integer' || !types.includes('number'));
  return safe('Added the type that the listed values already have.', () => {
    s.type = kept.length === 1 ? (kept[0] as string) : kept;
  });
}

const nullSchema = (): JsonObject => ({ type: 'null' });

/** Pointers of everything directly below a schema, for `moves`. */
const inside = (p: Json | undefined, at: string) =>
  isObject(p) ? Object.keys(p).map((k) => ptr(at, k)) : [];

function wrapNullable({ description, ...rest }: JsonObject): JsonObject {
  return { ...(description === undefined ? {} : { description }), anyOf: [rest, nullSchema()] };
}

type NullForm = 'already' | 'type' | 'branch' | 'wrap';
function nullForm(p: JsonObject): NullForm {
  const types = typesOf(p);
  if (types.includes('null') || Object.hasOwn(p, 'nullable')) return 'already';
  const composed = ['anyOf', 'oneOf', 'allOf', 'not', 'if', 'const', '$ref'];
  if (types.length && !composed.some((k) => Object.hasOwn(p, k))) return 'type';
  return Array.isArray(own(p, 'anyOf')) &&
    Object.keys(p).every((k) => k === 'anyOf' || !isAssertion(k))
    ? 'branch'
    : 'wrap';
}

function allowNull(p: Json): Json {
  if (!isObject(p)) return { anyOf: [p, nullSchema()] };
  switch (nullForm(p)) {
    case 'already':
      return p;
    case 'type':
      p.type = [...typesOf(p), 'null'];
      if (Array.isArray(p.enum) && !p.enum.includes(null)) p.enum = [...p.enum, null];
      return p;
    case 'branch': {
      const branches = p.anyOf as Json[];
      if (!branches.some((b) => isObject(b) && typesOf(b).includes('null')))
        p.anyOf = [...branches, nullSchema()];
      return p;
    }
    case 'wrap':
      return wrapNullable(p);
  }
}

/** OpenAI's documented way to say "optional" in strict mode: required, and may be null. */
export function requireAll(s: JsonObject, missing: string[], together: boolean): Offer {
  const { properties: _, additionalProperties: _own, ...beside } = s;
  const names = new Set<string>();
  if (together || !namesIn(beside, names, true) || missing.some((k) => names.has(k)))
    return 'another schema describes the same object, and the two would disagree on null.';
  return changes(
    `Made ${missing.map((m) => JSON.stringify(m)).join(', ')} required and nullable. The model now sends null instead of leaving it out, so treat null as absent.`,
    () => {
      const props = s.properties as JsonObject;
      for (const name of missing) put(props, name, allowNull(props[name] as Json));
      s.required = [...(Array.isArray(s.required) ? s.required : []), ...missing];
    },
    missing.flatMap((name) => {
      const p = own(s.properties as JsonObject, name);
      return isObject(p) && nullForm(p) === 'wrap' ? inside(p, ptr('/properties', name)) : [];
    }),
  );
}

export const setRootType = (s: JsonObject): Offer =>
  Object.hasOwn(s, 'type') || ['anyOf', 'oneOf', 'allOf', '$ref'].some((k) => Object.hasOwn(s, k))
    ? undefined
    : changes(
        'Added type: "object" to the root. Values that are not objects used to be accepted and are now rejected.',
        () => replaceAll(s, { type: 'object', ...clone(s) }),
      );

export const lowerMinItems = (s: JsonObject): Offer =>
  changes(
    `The schema now asks for at least 1 item, not ${show(s.minItems as Json)}. The rest is only text in the description.`,
    () => {
      const n = s.minItems as Json;
      s.minItems = 1;
      describe(s, `Constraint: minItems ${show(n)}.`);
    },
  );
