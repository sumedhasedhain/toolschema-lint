/** Provider-independent checks. Everything here is this project's judgement, not a provider rule. */
import { type Json, type JsonObject, type Tool, isObject, own, ptr } from './model.ts';
import type { Context, Rule } from './rules.ts';
import { type Node, resolve, typesOf } from './walk.ts';

const rule = (r: Omit<Rule, 'targets' | 'effect' | 'source'>): Rule => ({
  ...r,
  targets: [],
  effect: 'heuristic',
  source: null,
});
const text = (v: Json | undefined) => (typeof v === 'string' ? v.trim() : '');
const q = (s: string) => JSON.stringify(s.length > 80 ? s.slice(0, 77) + '...' : s);

/** Deeper than this and a model has to fill objects inside objects inside objects. */
const NESTING = 5;

/** A description on the node itself, on its $ref target, or on a union branch. */
function described(n: Node, c: Context): string {
  const own1 = text(own(n.schema, 'description'));
  if (own1) return own1;
  const ref = own(n.schema, '$ref');
  if (typeof ref === 'string') {
    const r = resolve(c.root, ref);
    if (r.kind === 'local') return text(own(r.schema, 'description'));
  }
  for (const k of ['anyOf', 'oneOf', 'allOf']) {
    const list = own(n.schema, k);
    if (Array.isArray(list))
      for (const b of list) if (isObject(b) && text(b.description)) return text(b.description);
  }
  return '';
}

const enumOf = (s: JsonObject): Json[] => {
  const e = own(s, 'enum');
  return Array.isArray(e) ? e.filter((v) => v !== null) : [];
};
const opaque = (v: Json) => typeof v === 'number' || (typeof v === 'string' && v.length <= 2);

const words = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const singular = (w: string) =>
  w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;

function groups(tools: Tool[], key: (t: Tool) => string): Tool[][] {
  const by = new Map<string, Tool[]>();
  for (const t of tools) {
    const k = key(t);
    if (k) by.set(k, [...(by.get(k) ?? []), t]);
  }
  return [...by.values()].filter((g) => g.length > 1);
}

export const quality: Rule[] = [
  rule({
    id: 'quality/broken-schema',
    title: 'The schema is not a JSON object',
    severity: 'error',
    tool: (t, _c, report) => {
      if (t.schema !== undefined && !isObject(t.schema))
        report({
          pointer: t.schemaPointer,
          message: 'The schema is not a JSON object, so nothing else about it could be checked.',
        });
    },
  }),
  rule({
    id: 'quality/unresolved-ref',
    title: '$ref points to nothing',
    severity: 'error',
    node: (n, c, report) => {
      const ref = own(n.schema, '$ref');
      // Inside a schema with its own $id, "#/..." starts somewhere else.
      if (typeof ref === 'string' && !c.facts.scope && resolve(c.root, ref).kind === 'missing')
        report({
          pointer: ptr(n.pointer, '$ref'),
          message: `${q(ref)} does not exist in this schema. References are resolved from the schema root.`,
        });
    },
  }),
  rule({
    id: 'quality/required-undefined',
    title: 'required names a property that is not defined',
    severity: 'warning',
    node: (n, _c, report) => {
      const p = own(n.schema, 'properties');
      const required = own(n.schema, 'required');
      if (!isObject(p) || !Array.isArray(required)) return;
      required.forEach((name, i) => {
        if (typeof name === 'string' && !Object.hasOwn(p, name))
          report({
            pointer: ptr(n.pointer, 'required', i),
            message: `${q(name)} is required but not in properties. Check the spelling.`,
          });
      });
    },
  }),
  rule({
    id: 'quality/missing-description',
    title: 'Tool without a description',
    severity: 'warning',
    tool: (t, _c, report) => {
      if (!t.description?.trim())
        report({
          pointer: t.pointer,
          message: 'The tool has no description. Say what it does and when to use it.',
        });
    },
  }),
  rule({
    id: 'quality/duplicate-description',
    title: 'Tools with the same description',
    severity: 'warning',
    list: (tools, _c, report) => {
      for (const g of groups(tools, (t) =>
        (t.description ?? '').toLowerCase().replace(/\W+/g, ' ').trim(),
      ))
        report({
          pointer: ptr((g[1] as Tool).pointer, 'description'),
          message: `${g
            .map((t) => q(t.name))
            .slice(0, 5)
            .join(', ')} have the same description. Say how they differ.`,
        });
    },
  }),
  rule({
    id: 'quality/ambiguous-name',
    title: 'Tool names that are easy to confuse',
    severity: 'warning',
    note: 'Two names clash if they have the same words once case, separators, word order and a plural s are ignored.',
    list: (tools, _c, report) => {
      for (const g of groups(tools, (t) => words(t.name).map(singular).sort().join(' '))) {
        const names = [...new Set(g.map((t) => t.name))];
        report({
          pointer: ptr((g[1] as Tool).pointer, 'name'),
          message:
            names.length === 1
              ? `${g.length} tools are called ${q(names[0] as string)}.`
              : `${names.map(q).slice(0, 5).join(', ')} are easy to confuse. Give them clearly different names.`,
        });
      }
    },
  }),
  rule({
    id: 'quality/undescribed-parameter',
    title: 'Parameter without a description',
    severity: 'warning',
    node: (n, c, report) => {
      if (n.prop !== null && !enumOf(n.schema).length && !described(n, c))
        report({
          pointer: n.pointer,
          message: `Parameter ${q(n.prop)} has no description. The model has only its name to go on.`,
        });
    },
  }),
  rule({
    id: 'quality/unexplained-enum',
    title: 'Enum whose values are not explained',
    severity: 'warning',
    note: 'Fires when the parameter has no description, or when its values are numbers or at most two characters and the description mentions none of them.',
    node: (n, c, report) => {
      const values = enumOf(n.schema);
      if (n.prop === null || !values.length) return;
      const d = described(n, c);
      if (!d || (values.every(opaque) && !values.some((v) => d.includes(String(v)))))
        report({
          pointer: ptr(n.pointer, 'enum'),
          message: `Nothing explains the values of ${q(n.prop)}. Say in the description what each one means.`,
        });
    },
  }),
  rule({
    id: 'quality/deep-nesting',
    title: `Objects and arrays nested more than ${NESTING} deep`,
    severity: 'warning',
    tool: (_t, c, report) => {
      const n = c?.nodes.find((x) => x.levels > NESTING && typesOf(x.schema).length > 0);
      if (n)
        report({
          pointer: n.pointer,
          message: `Objects and arrays are nested ${NESTING + 1} or more deep here. Flatten the parameters if you can.`,
        });
    },
  }),
];
