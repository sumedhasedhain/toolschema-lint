import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { rulesDoc } from '../scripts/rules-doc.ts';

it('docs/rules.md matches the registry', () => {
  const file = readFileSync(new URL('../docs/rules.md', import.meta.url), 'utf8');
  expect(file.replaceAll('\r\n', '\n')).toBe(rulesDoc());
});
