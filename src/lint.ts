import {
  ALL_TARGETS,
  type Finding,
  type Severity,
  type Target,
  type Tool,
  checkSize,
  isObject,
  own,
} from './model.ts';
import type { Parsed } from './input.ts';
import { type Context, RULES, type Rule } from './rules.ts';
import { Room } from './rewrites.ts';
import { recursiveTargets, walk } from './walk.ts';

export interface LintOptions {
  targets?: Target[];
  /** Provider-independent checks. On by default. */
  quality?: boolean;
}

function context(tool: Tool): Context | null {
  if (!isObject(tool.schema)) return null;
  const nodes = walk(tool.schema, tool.schemaPointer);
  const refs = new Set<string>();
  for (const n of nodes) {
    const ref = own(n.schema, '$ref');
    if (typeof ref === 'string') refs.add(ref);
  }
  return {
    tool,
    root: tool.schema,
    nodes,
    refs,
    room: new Room(tool.schema),
    recursive: recursiveTargets(tool.schema, nodes, tool.schemaPointer),
  };
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function lint(parsed: Parsed, options: LintOptions = {}): Finding[] {
  const targets = options.targets ?? ALL_TARGETS;
  checkSize(parsed.doc);
  const contexts = parsed.tools.map(context);
  const out: Finding[] = [];
  const run = (rule: Rule, applies: Target[]) => {
    const report =
      (tool: Tool | null, node?: string) =>
      (f: { pointer: string; message: string; rewrite?: Finding['rewrite'] | undefined }) =>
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
          ...(f.rewrite ? { rewrite: { ...f.rewrite, at: node ?? '' } } : {}),
        });
    parsed.tools.forEach((t, i) => {
      const c = contexts[i] ?? null;
      rule.tool?.(t, c, report(t, t.schemaPointer));
      if (c && rule.node) for (const n of c.nodes) rule.node(n, c, report(t, n.pointer));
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
