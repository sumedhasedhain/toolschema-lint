/** Writes docs/rules.md from the registry. test/docs.test.ts fails if the file is out of date. */
import { writeFileSync } from 'node:fs';
import { TARGETS } from '../src/model.ts';
import { RULES } from '../src/rules.ts';

export function rulesDoc(): string {
  const cell = (s: string) => s.replaceAll('|', '\\|');
  const out = [
    '# Rules',
    '',
    'Generated from `src/rules.ts` by `npm run docs:rules`. Do not edit by hand.',
    '',
    'A rule states what the cited page said on the date shown, and nothing about later changes. Quotes are',
    'exact fragments of the page, joined with [...]; formatting is dropped.',
    '',
    '| Target | Meaning |',
    '| --- | --- |',
    ...Object.entries(TARGETS).map(([k, v]) => `| \`${k}\` | ${cell(v)} |`),
    '',
    '| Effect | Meaning |',
    '| --- | --- |',
    '| rejected | The page says the request or tool is refused, or that the value must have this form |',
    '| ignored | The page says it is accepted and not enforced |',
    '| undocumented | Not on the page\'s list of supported features, and the page does not state the outcome. Shown as "unlisted" |',
    '| advice | The page recommends it |',
    '| heuristic | A judgement of this project. No provider source |',
    '',
  ];
  for (const r of RULES) {
    out.push(`## ${r.id}`, '', `${r.title}.`, '', `- ${r.severity}, ${r.effect}`);
    if (r.targets.length) out.push(`- Targets: ${r.targets.map((t) => `\`${t}\``).join(', ')}`);
    if (r.source)
      out.push(
        `- Source, checked ${r.source.checked}: <${r.source.url}>`,
        `- Quote: \`${r.source.quote}\``,
      );
    if (r.note) out.push(`- Note: ${r.note}`);
    out.push('');
  }
  return out.join('\n');
}

if (import.meta.main) writeFileSync(new URL('../docs/rules.md', import.meta.url), rulesDoc());
