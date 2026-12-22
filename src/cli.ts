#!/usr/bin/env node
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fix } from './fix.ts';
import { FORMATS, checkNumbers, extract, parseJson } from './input.ts';
import { lint } from './lint.ts';
import { locate } from './locate.ts';
import { ALL_TARGETS, type Format, InputError, LIMITS, TARGETS, type Target } from './model.ts';
import { type FileReport, count, printable, toJson, toSarif, toText } from './report.ts';
import { RULES } from './rules.ts';

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const HELP = `toolschema-lint ${version}
Checks LLM tool definitions against what each provider's documentation says it accepts.

Usage: toolschema-lint [options] <file.json ...>     use - to read standard input

  --target <list>    Comma-separated targets (default: all)
${ALL_TARGETS.map((t) => `                       ${t.padEnd(23)} ${TARGETS[t]}`).join('\n')}
  --from <shape>     Input shape, when it cannot be told apart: ${Object.keys(FORMATS).join(', ')}
  --format <name>    text (default), json or sarif
  --no-quality       Leave out the provider-independent checks
  --fail-on <level>  error (default), warning or never: what makes the exit code 1
  --fix              Print the file with every meaning-preserving rewrite applied. Needs one --target
  --allow-changes    With --fix, also apply rewrites that change what the schema accepts
  --write            With --fix, write the file instead of printing it
  --rules            List every rule with its source and the date it was checked
  --version, --help

Exit codes: 0 nothing at the --fail-on level, 1 findings, 2 wrong usage or unreadable input.
`;

function oneOf<T extends string>(flag: string, value: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(value))
    throw new InputError(`${flag} "${value}" is not one of: ${allowed.join(', ')}.`);
  return value as T;
}

function read(file: string): string {
  try {
    if (file !== '-' && statSync(file).size > LIMITS.bytes)
      throw new InputError(`larger than ${LIMITS.bytes / 1e6} MB. Split the tool list.`);
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file === '-' ? 0 : file));
  } catch (e) {
    if (e instanceof InputError) throw e;
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new InputError('no such file.');
    if (code === 'EISDIR') throw new InputError('is a directory. Name the JSON files.');
    throw new InputError(`cannot be read as UTF-8 text (${(e as Error).message}).`);
  }
}

function main(): number {
  const { values: o, positionals: files } = parseArgs({
    allowPositionals: true,
    options: {
      target: { type: 'string' },
      from: { type: 'string' },
      format: { type: 'string', default: 'text' },
      'no-quality': { type: 'boolean', default: false },
      'fail-on': { type: 'string', default: 'error' },
      fix: { type: 'boolean', default: false },
      'allow-changes': { type: 'boolean', default: false },
      write: { type: 'boolean', default: false },
      rules: { type: 'boolean', default: false },
      version: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const print = (s: string) => process.stdout.write(s.endsWith('\n') ? s : s + '\n');
  if (o.help) return (print(HELP), 0);
  if (o.version) return (print(version), 0);

  const format = oneOf('--format', o.format, ['text', 'json', 'sarif']);
  const failOn = oneOf('--fail-on', o['fail-on'], ['error', 'warning', 'never']);
  const from = o.from ? oneOf('--from', o.from, Object.keys(FORMATS) as Format[]) : undefined;
  const targets = o.target
    ? [...new Set(o.target.split(',').map((t) => oneOf('--target', t.trim(), ALL_TARGETS)))]
    : ALL_TARGETS;

  if (o.rules) {
    const rules = RULES.filter(
      (r) => !r.targets.length || r.targets.some((t) => targets.includes(t)),
    ).map(({ id, title, targets, effect, severity, source, note }) => ({
      id,
      title,
      targets,
      effect,
      severity,
      source,
      note: note ?? null,
    }));
    print(
      format === 'json'
        ? JSON.stringify(rules, null, 2)
        : rules
            .map(
              (r) =>
                `${r.id} (${r.severity}, ${r.effect})\n  ${r.title}\n  ` +
                (r.source
                  ? `${r.source.url} (checked ${r.source.checked})\n  "${r.source.quote}"`
                  : 'heuristic, no provider source'),
            )
            .join('\n'),
    );
    return 0;
  }

  if (!files.length) throw new InputError('Name at least one JSON file, or - for standard input.');
  if (!o.fix && (o['allow-changes'] || o.write))
    throw new InputError('--allow-changes and --write only work together with --fix.');
  if (o.fix) {
    if (targets.length !== 1)
      throw new InputError(
        '--fix needs exactly one --target, because providers need different rewrites.',
      );
    if (files.length !== 1 && !o.write)
      throw new InputError('--fix prints one file. Add --write to fix several files in place.');
    if (o.write && files.includes('-'))
      throw new InputError('--write cannot write back to standard input.');
  }

  const reports: FileReport[] = [];
  const outputs: [string, string][] = [];
  for (const file of files) {
    try {
      let text = read(file);
      let parsed = extract(parseJson(text), from);
      if (o.fix) {
        const r = fix(parsed.doc, targets[0] as Target, {
          allowChanges: o['allow-changes'],
          ...(from ? { from } : {}),
        });
        if (r.applied.length) checkNumbers(text);
        for (const a of r.applied)
          process.stderr.write(
            `${a.kind === 'safe' ? 'fixed' : 'warning: meaning changed'} ${printable(`${a.pointer} ${a.rule}: ${a.note}`)}\n`,
          );
        for (const w of r.withheld)
          process.stderr.write(
            `not rewritten ${printable(`${w.pointer} ${w.rule}: ${w.reason}`)}\n`,
          );
        if (r.held)
          process.stderr.write(
            `${r.held} more rewrite${r.held === 1 ? ' changes' : 's change'} what the schema accepts. Review, then add --allow-changes.\n`,
          );
        if (r.applied.length) {
          const indent = /^\{?\[?\r?\n([ \t]+)/.exec(text)?.[1] ?? 2;
          text = JSON.stringify(r.doc, null, indent) + '\n';
          parsed = extract(parseJson(text), from);
        }
        outputs.push([file, text]);
      }
      reports.push({
        file: file === '-' ? 'stdin' : file,
        parsed,
        findings: lint(parsed, { targets, quality: !o['no-quality'] }),
        positions: locate(text),
      });
    } catch (e) {
      if (e instanceof InputError) throw new InputError(`${printable(file)}: ${e.message}`);
      throw e;
    }
  }

  const render = () =>
    format === 'json'
      ? toJson(reports, targets)
      : format === 'sarif'
        ? toSarif(reports, version)
        : toText(reports, targets);
  if (o.fix && !o.write) {
    print((outputs[0] as [string, string])[1]);
    process.stderr.write('\n' + render() + '\n');
  } else {
    // Every file has been read and fixed by now, so a bad file leaves the others untouched.
    for (const [file, text] of outputs) writeFileSync(file, text);
    print(render());
  }
  if (failOn === 'never') return 0;
  const all = reports.flatMap((r) => r.findings);
  return count(all, 'error') || (failOn === 'warning' && count(all, 'warning')) ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (e) {
  const code = (e as NodeJS.ErrnoException).code ?? '';
  if (!(e instanceof InputError) && !code.startsWith('ERR_PARSE_ARGS')) throw e;
  process.stderr.write(`toolschema-lint: ${(e as Error).message}\n`);
  process.exitCode = 2;
}
