/** Records real output of the built command in docs/evidence/. Run `npm run build` first. */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const RUNS: [string, string[]][] = [
  ['lint-all-targets', ['examples/bookings.json']],
  ['lint-clean', ['examples/opening-hours.json', '--target', 'openai-strict,mcp']],
  ['fix-safe', ['examples/bookings.json', '--fix', '--target', 'gemini', '--no-quality']],
  [
    'fix-allow-changes',
    [
      'examples/bookings.json',
      '--fix',
      '--allow-changes',
      '--target',
      'openai-strict',
      '--no-quality',
    ],
  ],
  ['sarif', ['examples/outline.json', '--target', 'anthropic-strict', '--format', 'sarif']],
  ['usage-error', ['examples/bookings.json', '--fix']],
];
for (const [name, args] of RUNS) {
  const r = spawnSync(process.execPath, ['dist/cli.js', ...args], { encoding: 'utf8' });
  writeFileSync(
    `docs/evidence/${name}.txt`,
    `$ toolschema-lint ${args.join(' ')}\n\n--- standard output ---\n${r.stdout}\n--- standard error ---\n${r.stderr}\n--- exit code ${r.status} ---\n`,
  );
}
