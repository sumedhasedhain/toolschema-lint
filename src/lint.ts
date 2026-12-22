import {
  ALL_TARGETS,
  type Finding,
  type JsonObject,
  type Offer,
  type Rewrite,
  type Severity,
  type Target,
  type Tool,
  checkSize,
  isObject,
  own,
} from './model.ts';
import type { Parsed } from './input.ts';
import { type Context, RULES, type Rule } from './rules.ts';
import { Room, combined } from './rewrites.ts';
import { problems } from './valid.ts';
import { type Facts, type Node, refTargets, resolve, survey, walk } from './walk.ts';

export interface LintOptions {
  targets?: Target[];
  /** Provider-independent checks. On by default. */
  quality?: boolean;
}

const CURRENT = /^https:\/\/json-schema\.org\/draft\/2020-12\/schema#?$/;
const KNOWN = /^https?:\/\/json-schema\.org\/(draft-07|draft\/2019-09)\/schema#?$/;
/** Keywords that draft-07 or 2019-09 read differently from 2020-12, or not at all. */
const DIALECT = [
  'additionalItems',
  'dependencies',
  'dependentRequired',
  'dependentSchemas',
  'prefixItems',
  'unevaluatedProperties',
  'unevaluatedItems',
  'minContains',
  'maxContains',
];

function context(tool: Tool): Context | null {
  if (!isObject(tool.schema)) return null;
  const root = tool.schema;
  const nodes = walk(root, tool.schemaPointer);
  const facts = survey(root);
  const { targets, cyclic } = refTargets(root, facts.refs);
  const around = new Set<string>();
  for (const t of targets)
    for (const p of upwards(t)) {
      const full = tool.schemaPointer + p;
      if (around.has(full)) break;
      around.add(full);
    }
  const dialect = own(root, '$schema');
  const old = typeof dialect === 'string' && !CURRENT.test(dialect);
  let together: Set<Node> | undefined;
  return {
    tool,
    root,
    nodes,
    facts,
    old,
    oldMatters:
      old &&
      (facts.itemList ||
        DIALECT.some((k) => facts.keys.has(k)) ||
        nodes.some((n) => Object.hasOwn(n.schema, '$ref') && Object.keys(n.schema).length > 1)),
    room: new Room(root),
    recursive: cyclic,
    together: (n) => (together ??= combined(nodes, root, tool.schemaPointer)).has(n),
    merged: new Map(),
    around,
    lost: lostReference(root, facts),
    unreadable: unreadable(nodes, old, dialect),
  };
}

/** A JSON Pointer and every pointer above it, up to "". */
export function* upwards(pointer: string): Generator<string> {
  for (let p = pointer; p; p = p.slice(0, p.lastIndexOf('/'))) yield p;
  yield '';
}

/** Why it is not certain where every reference in the schema points, or null if it is. */
function lostReference(root: JsonObject, { refs, scope }: Facts): string | null {
  if (scope)
    return `the schema uses ${scope}, so it cannot be shown where all of its references point.`;
  const lost = refs.find((r) => resolve(root, r.ref).kind !== 'local');
  return lost
    ? `the $ref ${JSON.stringify(lost.ref.slice(0, 80))} does not lead to a place in this schema, so it cannot be shown what else depends on this part.`
    : null;
}

/** Why "the same values" cannot be shown for any part of the schema, or null if it can. */
function unreadable(nodes: Node[], old: boolean, dialect: unknown): string | null {
  if (old && !KNOWN.test(String(dialect)))
    return 'the schema declares a dialect other than 2020-12, 2019-09 or draft-07.';
  for (const n of nodes) {
    // Forms that Google documents are readable, even where another target refuses them.
    const [p] = problems(n.schema, { upper: true, counts: true, old });
    if (p) return `the schema is not valid JSON Schema: at ${n.pointer || '/'}, ${p.message}`;
  }
  return null;
}

/** The one place that decides whether a rewrite may be offered for this schema. */
function whyNot(r: Rewrite, node: string, c: Context | null): string | null {
  if (!c) return null;
  if (c.lost && (r.follows || r.moves.length)) return c.lost;
  if (r.moves.some((m) => c.around.has(node + m)))
    return 'a $ref still points into the part that would move.';
  return r.kind === 'safe' ? c.unreadable : null;
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function lint(parsed: Parsed, options: LintOptions = {}): Finding[] {
  const targets = options.targets ?? ALL_TARGETS;
  checkSize(parsed.doc);
  const contexts = parsed.tools.map(context);
  const out: Finding[] = [];
  const run = (rule: Rule, applies: Target[]) => {
    const report =
      (tool: Tool | null, c: Context | null = null, node?: string) =>
      (f: { pointer: string; message: string; rewrite?: Offer; at?: string }) => {
        const at = f.at ?? node ?? '';
        const withheld =
          typeof f.rewrite === 'string' ? f.rewrite : f.rewrite && whyNot(f.rewrite, at, c);
        const rewrite = typeof f.rewrite === 'object' && !withheld ? f.rewrite : null;
        out.push({
          rule: rule.id,
          severity: rule.severity,
          effect: rule.effect,
          targets: applies,
          tool: tool?.name ?? null,
          toolIndex: tool?.index ?? -1,
          pointer: f.pointer,
          message: f.message,
          source: rule.source,
          ...(rewrite ? { rewrite: { ...rewrite, at } } : {}),
          ...(withheld ? { withheld } : {}),
        });
      };
    parsed.tools.forEach((t, i) => {
      const c = contexts[i] ?? null;
      rule.tool?.(t, c, report(t, c, t.schemaPointer));
      if (c && rule.node) for (const n of c.nodes) rule.node(n, c, report(t, c, n.pointer));
    });
    rule.list?.(
      parsed.tools,
      contexts.filter((c) => c !== null),
      report(null),
    );
  };
  for (const rule of RULES) {
    const applies = rule.targets.filter((t) => targets.includes(t));
    if (applies.length || (!rule.targets.length && options.quality !== false)) run(rule, applies);
  }
  return out.sort((a, b) => a.toolIndex - b.toolIndex || RANK[a.severity] - RANK[b.severity]);
}

/** ~4 characters per token over the compact JSON. A rule of thumb, not a tokenizer. */
export function estimateTokens(tool: Tool): number {
  const text = JSON.stringify({
    name: tool.name,
    description: tool.description ?? '',
    schema: tool.schema ?? null,
  });
  return Math.ceil(text.length / 4);
}
