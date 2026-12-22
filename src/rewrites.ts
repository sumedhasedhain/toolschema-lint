/**
 * Schema rewrites. "safe" means the rewritten schema accepts and rejects exactly the same JSON
 * values as before; test/semantics.test.ts checks that claim against Ajv. Anything else is
 * "changes" and carries a note saying what is lost or gained.
 */
import {
  type Json,
  type JsonObject,
  LIMITS,
  type Rewrite,
  canonical,
  isObject,
  measure,
  own,
  ptr,
  put,
} from './model.ts';
import { resolve, typesOf, walk } from './walk.ts';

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

/** Removes a keyword, keeping what it said as text in the description. */
export function demote(s: JsonObject, key: string): Rewrite {
  const value = s[key] as Json;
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
    );
  }
  return changes(
    `The schema no longer enforces ${key}: ${show(value)}. It is now only text in the description, so check it in your code.`,
    () => {
      delete s[key];
      describe(s, `Constraint: ${key} ${show(value)}.`);
    },
    [ptr('', key)],
  );
}

/** const: "x" is exactly enum: ["x"]. */
export function constToEnum(s: JsonObject): Rewrite | undefined {
  if (Object.hasOwn(s, 'enum')) return undefined;
  return safe('Replaced const with a one-value enum.', () => {
    const value = s.const as Json;
    delete s.const;
    s.enum = [value];
  });
}

/** For integers, x > n is x >= floor(n) + 1. */
export function inclusiveBound(s: JsonObject, key: string): Rewrite {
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
  return safe(`Inlined ${show(s.$ref as Json)}.`, () => {
    if (!room.take(r.schema)) return false;
    const rest = clone(s);
    delete rest.$ref;
    replaceAll(s, { ...clone(r.schema), ...rest });
    return true;
  });
}

/** Removes $defs; `moves` holds this back until nothing points into it. */
export function dropDefs(s: JsonObject, key: string, refs: Set<string>): Rewrite | undefined {
  // A plain-name reference (#name) finds an $anchor, which could be in here.
  if ([...refs].some((r) => /^#[^/]/.test(r))) return undefined;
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

/** Folds allOf into its parent when no keyword would have to mean two things at once. */
export function mergeAllOf(s: JsonObject): Rewrite | undefined {
  const parts = s.allOf;
  if (!Array.isArray(parts) || !parts.length || !parts.every(isObject)) return undefined;
  const parent = clone(s);
  delete parent.allOf;
  const all = [parent, ...(parts as JsonObject[])];
  const asserting = all.filter((p) => Object.keys(p).some(isAssertion));
  // One asserting part can be lifted whole; several must not hold keywords that read each other.
  if (asserting.length > 1 && all.some((p) => MERGE_BLOCKERS.some((k) => Object.hasOwn(p, k))))
    return undefined;
  if (
    (parts as JsonObject[]).some((p) =>
      Object.keys(p).some((k) => CONTAINERS.has(k) || k === '$id'),
    )
  )
    return undefined;
  const out: JsonObject = {};
  for (const part of all)
    for (const [k, v] of Object.entries(part)) {
      const have = own(out, k);
      if (have === undefined) put(out, k, clone(v));
      else if (canonical(have) === canonical(v)) continue;
      else if (k === 'description' && typeof have === 'string' && typeof v === 'string')
        describe(out, v);
      else if (!isAssertion(k)) continue;
      else if (k === 'required' && Array.isArray(have) && Array.isArray(v))
        out.required = [...new Set([...have, ...v])];
      else if (k === 'properties' && isObject(have) && isObject(v)) {
        for (const [name, p] of Object.entries(v)) {
          const h = own(have, name);
          if (h !== undefined && canonical(h) !== canonical(p)) return undefined;
          put(have, name, clone(p));
        }
      } else return undefined;
    }
  return safe('Merged allOf into the schema that holds it.', () => replaceAll(s, out), ['/allOf']);
}

const literals = (s: Json | undefined): string[] | null =>
  !isObject(s)
    ? null
    : Object.hasOwn(s, 'const')
      ? [canonical(s.const as Json)]
      : Array.isArray(s.enum)
        ? s.enum.map(canonical)
        : null;

/** True only when no value can match both schemas. */
export function disjoint(a: JsonObject, b: JsonObject): boolean {
  if (a.nullable === true || b.nullable === true) return false;
  const [ta, tb] = [typesOf(a), typesOf(b)];
  const overlap = (x: string) =>
    tb.includes(x) ||
    (x === 'integer' && tb.includes('number')) ||
    (x === 'number' && tb.includes('integer'));
  if (ta.length && tb.length && !ta.some(overlap)) return true;
  const [la, lb] = [literals(a), literals(b)];
  if (la && lb && !la.some((x) => lb.includes(x))) return true;
  if (ta.join() !== 'object' || tb.join() !== 'object') return false;
  const required = (s: JsonObject) => (Array.isArray(s.required) ? s.required : []);
  const props = (s: JsonObject) => (isObject(s.properties) ? s.properties : {});
  return required(a).some((k) => {
    if (typeof k !== 'string' || !required(b).includes(k)) return false;
    const [x, y] = [literals(own(props(a), k)), literals(own(props(b), k))];
    return !!x && !!y && !x.some((v) => y.includes(v));
  });
}

export function oneOfToAnyOf(s: JsonObject): Rewrite | undefined {
  const branches = s.oneOf;
  if (!Array.isArray(branches) || !branches.every(isObject) || Object.hasOwn(s, 'anyOf'))
    return undefined;
  const list = branches as JsonObject[];
  const apart = list.every((a, i) => list.slice(i + 1).every((b) => disjoint(a, b)));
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

/** Turns a type array into nullable or anyOf, the forms the Gemini Schema object has. */
export function splitTypeArray(s: JsonObject): Rewrite | undefined {
  const types = [...new Set(typesOf(s))];
  if (!types.length || Object.hasOwn(s, 'nullable')) return undefined;
  if (types.length === 1)
    return safe('Replaced a one-item type array with the type.', () => {
      s.type = types[0] as string;
    });
  const rest = types.filter((t) => t !== 'null');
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
    return safe('Replaced the "null" type with nullable: true, the OpenAPI spelling.', () => {
      s.type = rest[0] as string;
      s.nullable = true;
    });
  if (Object.hasOwn(s, 'anyOf')) return undefined;
  return safe('Replaced the type array with an anyOf of single types.', () => {
    delete s.type;
    s.anyOf = types.map((t) => ({ type: t }));
  });
}

/** nullable: true as JSON Schema writes it. */
export function nullableToType(s: JsonObject): Rewrite | undefined {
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
  return safe('Replaced nullable: true with "null" in the type.', () => {
    delete s.nullable;
    s.type = [...new Set([...types, 'null'])];
  });
}

export function closeObject(s: JsonObject, isRoot: boolean): Rewrite | undefined {
  const props = own(s, 'properties');
  const listed = isObject(props) && Object.keys(props).length > 0;
  // Closing a map such as {type: object} would leave a parameter that can only ever be {}.
  if (isObject(own(s, 'additionalProperties')) || (!listed && !isRoot)) return undefined;
  if (Object.hasOwn(s, 'patternProperties')) return undefined;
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
export function requireAll(s: JsonObject, missing: string[]): Rewrite {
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

export const setRootType = (s: JsonObject): Rewrite | undefined =>
  Object.hasOwn(s, 'type') || ['anyOf', 'oneOf', 'allOf', '$ref'].some((k) => Object.hasOwn(s, k))
    ? undefined
    : changes(
        'Added type: "object" to the root. Values that are not objects used to be accepted and are now rejected.',
        () => replaceAll(s, { type: 'object', ...clone(s) }),
      );

export const lowerMinItems = (s: JsonObject): Rewrite =>
  changes(
    `The schema now asks for at least 1 item, not ${show(s.minItems as Json)}. The rest is only text in the description.`,
    () => {
      const n = s.minItems as Json;
      s.minItems = 1;
      describe(s, `Constraint: minItems ${show(n)}.`);
    },
  );
