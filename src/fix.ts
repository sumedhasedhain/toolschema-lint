import type { Finding, Format, Json, Target } from './model.ts';
import { InputError } from './model.ts';
import { extract } from './input.ts';
import { lint, upwards } from './lint.ts';

export interface Applied {
  rule: string;
  tool: string | null;
  pointer: string;
  kind: 'safe' | 'changes';
  note: string;
}
export interface Withheld {
  rule: string;
  tool: string | null;
  pointer: string;
  reason: string;
}
export interface FixResult {
  doc: Json;
  applied: Applied[];
  /** Rewrites that were available but change what the schema accepts, and so were not made. */
  held: number;
  /** Rewrites that were not made because they could not be shown to be right for this schema. */
  withheld: Withheld[];
}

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
  const refused = new Map<string, Withheld>();
  for (let pass = 0; pass < 5000; pass++) {
    // Pointers rewritten in this pass, and everything above them.
    const touched = new Set<string>();
    const above = new Set<string>();
    let held = 0;
    const withheld: Withheld[] = [];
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
      const place = { rule: f.rule, tool: f.tool, pointer: f.pointer };
      if (f.withheld) withheld.push({ ...place, reason: f.withheld });
      if (!f.rewrite) continue;
      if (f.rewrite.kind === 'changes' && !options.allowChanges) {
        held++;
        continue;
      }
      const id = `${f.rule} ${f.pointer}`;
      // A rewrite holds references into the tree, so one pass never touches the same branch twice.
      const node = f.rewrite.at ?? '';
      if (refused.has(id) || above.has(node)) continue;
      const path = [...upwards(node)];
      if (path.some((p) => touched.has(p))) continue;
      if (!f.rewrite.apply()) {
        refused.set(id, { ...place, reason: 'it would make the schema too large.' });
        continue;
      }
      touched.add(node);
      for (const p of path) above.add(p);
      applied.push({
        ...place,
        kind: f.rewrite.kind,
        note: f.rewrite.note,
      });
    }
    if (!touched.size)
      return { doc: copy, applied, held, withheld: [...withheld, ...refused.values()] };
  }
  throw new InputError(
    'The rewrites did not settle after 5000 passes. Please report this schema as a bug.',
  );
}
