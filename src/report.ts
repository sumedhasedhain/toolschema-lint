import type { Parsed } from './input.ts';
import { estimateTokens } from './lint.ts';
import type { Position } from './locate.ts';
import {
  ALL_TARGETS,
  type Effect,
  type Finding,
  type Severity,
  type Target,
  type Tool,
} from './model.ts';
import { RULES } from './rules.ts';

export interface FileReport {
  file: string;
  parsed: Parsed;
  findings: Finding[];
  positions: Map<string, Position>;
}

export type Verdict = 'ok' | Effect;
const WORST: Verdict[] = ['rejected', 'ignored', 'undocumented', 'advice', 'heuristic', 'ok'];

/** The worst effect per tool and target. Row -1, when present, is for the list as a whole. */
export function matrix(
  parsed: Parsed,
  findings: Finding[],
  targets: Target[] = ALL_TARGETS,
): { tool: Tool | null; cells: { target: Target; verdict: Verdict; count: number }[] }[] {
  const rows: (Tool | null)[] = [...parsed.tools];
  if (findings.some((f) => f.toolIndex < 0 && f.targets.length)) rows.push(null);
  const by = new Map<number, Finding[]>();
  for (const f of findings) {
    const list = by.get(f.toolIndex);
    if (list) list.push(f);
    else by.set(f.toolIndex, [f]);
  }
  return rows.map((tool) => ({
    tool,
    cells: targets.map((target) => {
      const mine = (by.get(tool?.index ?? -1) ?? []).filter((f) => f.targets.includes(target));
      const verdict = WORST.find((w) => mine.some((f) => f.effect === w)) ?? 'ok';
      return { target, verdict, count: mine.length };
    }),
  }));
}

// Names and descriptions come from the input. Escape control characters so they cannot drive the terminal.
export const printable = (s: string): string =>
  s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) =>
    Array.from(
      { length: c.length },
      (_, i) => '\\u' + c.charCodeAt(i).toString(16).padStart(4, '0'),
    ).join(''),
  );

const at = (r: FileReport, f: Finding): Position =>
  // The field may be missing, which is often the point of the finding; use the nearest parent.
  nearest(r.positions, f.pointer);

export function nearest(positions: Map<string, Position>, pointer: string): Position {
  for (let p = pointer; p; p = p.slice(0, p.lastIndexOf('/'))) {
    const hit = positions.get(p);
    if (hit) return hit;
  }
  return positions.get('') ?? { line: 1, column: 1 };
}

export const count = (findings: Finding[], s: Severity) =>
  findings.filter((f) => f.severity === s).length;
const width = (t: Target) => Math.max(t.length, 'rejected'.length);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function toText(reports: FileReport[], targets: Target[]): string {
  const out: string[] = [];
  for (const r of reports) {
    const { parsed, findings } = r;
    const tokens = parsed.tools.reduce((a, t) => a + estimateTokens(t), 0);
    out.push(
      `${printable(r.file)}: ${plural(parsed.tools.length, 'tool')}, ${parsed.detected}, about ${tokens} tokens (estimate, 4 characters each)`,
    );
    for (const n of parsed.notes) out.push(`  note: ${printable(n)}`);
    out.push('');

    const rows = matrix(parsed, findings, targets);
    const label = (t: Tool | null) =>
      t ? printable(t.name || '(no name)').slice(0, 32) : '(all tools)';
    const w = Math.max(4, ...rows.map((x) => label(x.tool).length));
    out.push(
      `  ${'tool'.padEnd(w)}  ${targets.map((t) => t.padEnd(width(t))).join('  ')}`.trimEnd(),
    );
    for (const row of rows)
      out.push(
        `  ${label(row.tool).padEnd(w)}  ${row.cells
          .map((c) =>
            (c.verdict === 'undocumented' ? 'unlisted' : c.verdict).padEnd(width(c.target)),
          )
          .join('  ')}`.trimEnd(),
      );
    out.push('');

    for (const f of findings) {
      const p = at(r, f);
      const fixable = f.rewrite
        ? f.rewrite.kind === 'safe'
          ? ' [fix]'
          : ' [fix changes meaning]'
        : '';
      out.push(
        `${printable(r.file)}:${p.line}:${p.column} ${f.severity} ${f.rule}${fixable}`,
        `  ${f.tool === null ? '' : printable(f.tool || '(no name)') + ': '}${printable(f.message)}` +
          (f.targets.length ? ` (${f.targets.join(', ')})` : ''),
        ...(f.withheld ? [`  no rewrite: ${printable(f.withheld)}`] : []),
      );
    }
    const cited = new Map(findings.flatMap((f) => (f.source ? [[f.rule, f.source] as const] : [])));
    if (cited.size) out.push('', 'Sources');
    for (const [rule, source] of cited)
      out.push(`  ${rule}: ${source.url} (checked ${source.checked})`, `    "${source.quote}"`);
    if (findings.length) out.push('');
    out.push(
      findings.length
        ? `${plural(count(findings, 'error'), 'error')}, ${plural(count(findings, 'warning'), 'warning')}, ${count(findings, 'info')} info`
        : 'No findings.',
      '',
    );
  }
  return out.join('\n');
}

export function toJson(reports: FileReport[], targets: Target[]): string {
  return JSON.stringify(
    {
      version: 1,
      targets,
      files: reports.map((r) => ({
        file: r.file,
        detected: r.parsed.detected,
        notes: r.parsed.notes,
        tools: r.parsed.tools.map((t) => ({
          name: t.name,
          pointer: t.pointer,
          estimatedTokens: estimateTokens(t),
        })),
        summary: {
          error: count(r.findings, 'error'),
          warning: count(r.findings, 'warning'),
          info: count(r.findings, 'info'),
        },
        findings: r.findings.map(({ rewrite, withheld, toolIndex: _, ...f }) => ({
          ...f,
          ...at(r, f as Finding),
          fix: rewrite ? { kind: rewrite.kind, note: rewrite.note } : null,
          withheld: withheld ?? null,
        })),
      })),
    },
    null,
    2,
  );
}

const LEVEL = { error: 'error', warning: 'warning', info: 'note' } as const;

export function toSarif(reports: FileReport[], version: string): string {
  return JSON.stringify(
    {
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'toolschema-lint',
              semanticVersion: version,
              informationUri: 'https://github.com/sumedhasedhain/toolschema-lint',
              rules: RULES.map((r) => ({
                id: r.id,
                shortDescription: { text: r.title },
                fullDescription: {
                  text: r.source
                    ? `${r.title}. Source checked ${r.source.checked}: "${r.source.quote}"`
                    : `${r.title}. A heuristic of this tool, not a provider rule.`,
                },
                ...(r.source ? { helpUri: r.source.url } : {}),
                defaultConfiguration: { level: LEVEL[r.severity] },
                properties: { effect: r.effect, targets: r.targets },
              })),
            },
          },
          columnKind: 'utf16CodeUnits',
          results: reports.flatMap((r) =>
            r.findings.map((f) => {
              const p = at(r, f);
              return {
                ruleId: f.rule,
                ruleIndex: RULES.findIndex((x) => x.id === f.rule),
                level: LEVEL[f.severity],
                message: { text: `${f.tool ? `${f.tool}: ` : ''}${f.message}` },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: encodeURI(r.file.replaceAll('\\', '/')) },
                      region: { startLine: p.line, startColumn: p.column },
                    },
                    logicalLocations: [{ fullyQualifiedName: f.pointer || '/' }],
                  },
                ],
                properties: { effect: f.effect, targets: f.targets },
              };
            }),
          ),
        },
      ],
    },
    null,
    2,
  );
}
