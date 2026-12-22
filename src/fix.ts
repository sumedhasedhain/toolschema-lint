import type { Finding, Format, Json, Target } from './model.ts';
import { InputError } from './model.ts';
import { extract } from './input.ts';
import { lint } from './lint.ts';

export interface Applied {
  rule: string;
  tool: string | null;
  pointer: string;
  kind: 'safe' | 'changes';
  note: string;
}
export interface FixResult {
  doc: Json;
  applied: Applied[];
  /** Rewrites that were available but change what the schema accepts, and so were not made. */
  held: number;
}

const related = (a: string, b: string) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/');

/**
 * Applies the rewrites for one target to a copy of the document until none is left. Each pass
 * lints again, because one rewrite can make another possible (inlining the last $ref frees $defs).
 */
export function fix(
  doc: Json,
  target: Target,
  options: { allowChanges?: boolean; from?: Format } = {},
): FixResult {
  const copy = structuredClone(doc);
  const applied: Applied[] = [];
  const refused = new Set<string>();
  for (let pass = 0; pass < 5000; pass++) {
    const touched: string[] = [];
    let held = 0;
    let findings: Finding[];
    try {
      findings = lint(extract(copy, options.from), { targets: [target], quality: false });
    } catch (e) {
      if (!pass || !(e instanceof InputError)) throw e;
      throw new InputError(
        'Rewriting makes this file too large, so nothing was changed. Split the tool list and try again.',
      );
    }
    for (const f of findings) {
      if (!f.rewrite) continue;
      if (f.rewrite.kind === 'changes' && !options.allowChanges) {
        held++;
        continue;
      }
      const id = `${f.rule} ${f.pointer}`;
      // A rewrite holds references into the tree, so one pass never touches the same branch twice.
      const node = f.rewrite.at ?? '';
      if (refused.has(id) || touched.some((t) => related(t, node))) continue;
      if (!f.rewrite.apply()) {
        refused.add(id);
        continue;
      }
      touched.push(node);
      applied.push({
        rule: f.rule,
        tool: f.tool,
        pointer: f.pointer,
        kind: f.rewrite.kind,
        note: f.rewrite.note,
      });
    }
    if (!touched.length) return { doc: copy, applied, held };
  }
  throw new InputError(
    'The rewrites did not settle after 5000 passes. Please report this schema as a bug.',
  );
}
