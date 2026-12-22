import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { obj, tool } from './fixtures.ts';

const dir = mkdtempSync(join(tmpdir(), 'toolschema-lint-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Node strips the types, so this runs the same source that `npm run build` compiles.
const run = (args: string[], input = '') =>
  spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args], {
    input,
    encoding: 'utf8',
    cwd: dir,
  });
const file = (name: string, doc: unknown) => {
  writeFileSync(join(dir, name), typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
  return name;
};
const clean = file('clean.json', [tool(obj({ type: 'string' }))]);
const bad = file('bad.json', [tool(obj({ type: 'integer', minimum: 1, const: 3 }))]);

describe('exit codes', () => {
  it('0 when clean, 1 on findings, by --fail-on', () => {
    expect(run([clean]).status).toBe(0);
    expect(run([bad]).status).toBe(1);
    expect(run([bad, '--target', 'openai']).status).toBe(0);
    expect(run([bad, '--target', 'gemini']).status).toBe(0);
    expect(run([bad, '--target', 'gemini', '--fail-on', 'warning']).status).toBe(1);
    expect(run([bad, '--fail-on', 'never']).status).toBe(0);
  });

  it.each([
    [[], /Name at least one JSON file/],
    [['nope.json'], /nope\.json: no such file/],
    [['.'], /is a directory/],
    [[bad, '--target', 'claude'], /--target "claude" is not one of: openai/],
    [[bad, '--format', 'xml'], /--format "xml"/],
    [[bad, '--fix'], /exactly one --target/],
    [[bad, '--write'], /only work together with --fix/],
    [[bad, clean, '--fix', '--target', 'gemini'], /Add --write/],
    [['-', '--fix', '--write', '--target', 'gemini'], /standard input/],
    [['--nope'], /Unknown option '--nope'/],
  ])('2 for %j', (args, message) => {
    const r = run(args);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(message);
    expect(r.stderr).not.toMatch(/\n\s+at /);
    expect(r.stdout).toBe('');
  });

  it('2 for text that is not UTF-8', () => {
    writeFileSync(join(dir, 'latin.json'), Buffer.from([0x5b, 0x22, 0xe9, 0x22, 0x5d]));
    expect(run(['latin.json']).stderr).toMatch(/cannot be read as UTF-8/);
  });
});

describe('output', () => {
  it('text names the place, the provider, the source and its date', () => {
    const { stdout } = run([bad, '--target', 'anthropic-strict']);
    expect(stdout).toMatch(
      /bad\.json:11:11 error anthropic-strict\/unsupported-keyword \[fix changes meaning\]/,
    );
    expect(stdout).toMatch(/schema-rules \(checked \d{4}-\d\d-\d\d\)/);
    expect(stdout).toMatch(/get_weather +rejected/);
    expect(stdout).toMatch(/tokens \(estimate/);
  });

  it('escapes control characters from the input', () => {
    const f = file('esc.json', [tool(obj({ type: 'string' }), { name: '\u001b[2Jx\u202e' })]);
    const { stdout } = run([f]);
    expect(stdout).toContain('\\u001b[2Jx\\u202e');
    expect(stdout).not.toContain('\u001b');
  });

  it('json is complete', () => {
    const r = JSON.parse(run([bad, '--format', 'json', '--target', 'gemini']).stdout);
    expect(r.version).toBe(1);
    expect(r.files[0].tools[0]).toMatchObject({ name: 'get_weather', pointer: '/0' });
    const f = r.files[0].findings.find((x: { pointer: string }) => x.pointer.endsWith('/const'));
    expect(f).toMatchObject({
      rule: 'gemini/unknown-field',
      severity: 'warning',
      effect: 'undocumented',
      targets: ['gemini'],
      pointer: '/0/input_schema/properties/p/const',
      line: 12,
      fix: { kind: 'safe' },
    });
    expect(f.source.checked).toMatch(/^\d{4}-/);
  });

  it('sarif has the fields code scanning needs', () => {
    const s = JSON.parse(run([bad, '--format', 'sarif']).stdout);
    expect(s.version).toBe('2.1.0');
    const [r] = s.runs;
    expect(r.results.length).toBeGreaterThan(0);
    for (const x of r.results) {
      expect(r.tool.driver.rules[x.ruleIndex].id).toBe(x.ruleId);
      expect(['error', 'warning', 'note']).toContain(x.level);
      const loc = x.locations[0].physicalLocation;
      expect(loc.artifactLocation.uri).toBe('bad.json');
      expect(loc.region.startLine).toBeGreaterThan(0);
    }
  });

  it('lists rules', () => {
    const rules = JSON.parse(run(['--rules', '--format', 'json', '--target', 'mcp']).stdout);
    expect(rules.some((r: { id: string }) => r.id === 'mcp/tool-name')).toBe(true);
    expect(rules.some((r: { id: string }) => r.id === 'gemini/tool-name')).toBe(false);
  });

  it('reads standard input', () => {
    const r = run(['-', '--target', 'mcp'], JSON.stringify(tool(obj({ type: 'string' }))));
    expect(r.stdout).toMatch(/^stdin: 1 tool/);
    expect(r.status).toBe(0);
  });
});

describe('quotes', () => {
  it('text output and --rules carry the words the rule rests on', () => {
    const quote = 'Numerical constraints (such as minimum, maximum, multipleOf)';
    expect(run([bad, '--target', 'anthropic-strict']).stdout).toContain(quote);
    expect(run(['--rules', '--target', 'anthropic-strict']).stdout).toContain(quote);
  });
});

describe('--fix', () => {
  it('refuses a file with a number it could not write back, and leaves it alone', () => {
    const text = JSON.stringify([tool(obj({ const: 'x' }, { maxProperties: 7 }))]);
    const args = ['--fix', '--write', '--target', 'gemini', '--fail-on', 'never'];
    for (const n of ['9223372036854775807', '1e400', '0.12345678901234567890']) {
      const f = file('big.json', text.replace('"maxProperties":7', `"maximum":${n}`));
      const before = readFileSync(join(dir, f), 'utf8');
      const r = run([f, ...args]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(n);
      expect(r.stderr).not.toMatch(/^fixed/m);
      expect(r.stderr).toMatch(/big\.json: line 1/);
      expect(readFileSync(join(dir, f), 'utf8')).toBe(before);
    }
    for (const n of ['1.0', '1e2', '-0.10', '9007199254740992']) {
      const f = file('fine.json', text.replace('"maxProperties":7', `"maximum":${n}`));
      expect(run([f, ...args]).status).toBe(0);
    }
    // Digits inside a string are text, and a file without rewrites is not touched anyway.
    const s = file('str.json', text.replace('Returns', '9223372036854775807'));
    expect(run([s, ...args]).status).toBe(0);
  });

  it('says what it did not rewrite, and why', () => {
    const f = file('id.json', [
      tool(obj({ $ref: 'a.json' }, { $defs: { a: { $id: 'a.json', type: 'string' } } })),
    ]);
    const r = run([f, '--fix', '--target', 'gemini', '--no-quality']);
    expect(r.stderr).toMatch(/not rewritten \/0\/input_schema\/\S+ gemini\/unknown-field: .*\$id/);
    const j = JSON.parse(run([f, '--format', 'json', '--target', 'gemini']).stdout);
    expect(j.files[0].findings.some((x: { withheld: string }) => /\$id/.test(x.withheld))).toBe(
      true,
    );
  });

  it('prints the fixed file, logs to stderr, and leaves the file alone', () => {
    const before = readFileSync(join(dir, bad), 'utf8');
    const r = run([bad, '--fix', '--target', 'gemini', '--no-quality']);
    expect(JSON.parse(r.stdout)[0].input_schema.properties.p.enum).toEqual([3]);
    expect(r.stderr).toMatch(/^fixed .*const/);
    expect(readFileSync(join(dir, bad), 'utf8')).toBe(before);
  });

  it('holds back rewrites that lose a constraint until told, then warns', () => {
    const args = [bad, '--fix', '--target', 'anthropic-strict', '--no-quality'];
    const held = run(args);
    expect(held.status).toBe(1);
    expect(held.stderr).toMatch(/1 more rewrite changes what the schema accepts/);
    expect(JSON.parse(held.stdout)[0].input_schema.properties.p.minimum).toBe(1);
    const r = run([...args, '--allow-changes']);
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/warning: meaning changed .*no longer enforces minimum: 1/);
    expect(JSON.parse(r.stdout)[0].input_schema.properties.p).toEqual({
      description: 'The p value. Constraint: minimum 1.',
      type: 'integer',
      const: 3,
    });
  });

  it('--write rewrites in place, keeps the indent, and is idempotent', () => {
    const f = file('w.json', JSON.stringify([tool(obj({ const: 'x' }))], null, 4));
    const args = [f, '--fix', '--write', '--target', 'gemini-json'];
    run(args);
    const once = readFileSync(join(dir, f), 'utf8');
    expect(once).toMatch(/^\[\n {4}\{/);
    expect(once).toContain('"enum"');
    run(args);
    expect(readFileSync(join(dir, f), 'utf8')).toBe(once);
  });

  it('--write touches nothing if any file is unreadable', () => {
    const f = file('w2.json', [tool(obj({ const: 'x' }))]);
    const before = readFileSync(join(dir, f), 'utf8');
    expect(run([f, 'nope.json', '--fix', '--write', '--target', 'gemini']).status).toBe(2);
    expect(readFileSync(join(dir, f), 'utf8')).toBe(before);
  });
});
