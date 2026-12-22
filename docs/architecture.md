# Architecture

One core with no platform calls, used by the command line, the library and the playground.

```text
text -> input.ts   parse, size limits, find the tools in any of the known shapes
     -> walk.ts    list every subschema with its pointer and depth; find recursive $ref
     -> rules.ts   provider rules (quality.ts: provider-independent checks)
     -> lint.ts    run the selected rules, collect findings
     -> report.ts  text, JSON, SARIF, and the tool-by-target table
        fix.ts     lint, apply rewrites (rewrites.ts), repeat
```

## Decisions

**Shape and target are separate.** Detection only finds the name, description and schema. Every
schema can then be checked for every target, which is the point of the tool.

**Rules are data plus a small function.** A rule has an id, targets, an effect, a severity, a source
(URL, date, quote) and a check. `docs/rules.md`, `--rules`, SARIF metadata and the playground all read
that one table. A test fails if a rule has no failing and passing fixture, or no official source.

**The effect says how strong the evidence is.** Only "rejected" is an error. Where a page has a list
of supported features and does not say what happens to the rest, the effect is "undocumented".

**The walker follows schema keywords only.** Values under `enum`, `const`, `default` and `examples`
are data, and names under `properties` are names. `$ref` is resolved for lookups, never expanded
during a walk.

**A rewrite belongs to a finding.** `fix` lints a copy, applies the available rewrites that do not
touch the same branch, and lints again until none is left. That is how inlining the last `$ref` makes
`$defs` removable. Each rewrite also names the parts it moves; if a `$ref` points into one of
them, the rewrite is withheld and the finding stays. It costs one lint per pass, which is fine for files of this size.

**One gate decides whether a rewrite may be offered** (`whyNot` in `lint.ts`). References are collected
from all of the JSON, not only from keywords the walker knows. If the schema has `$id`, `$anchor` or
`$dynamicRef` below the root, or a `$ref` that does not lead to a place inside it, no rewrite that
moves a part or follows a reference is offered. If the schema is not valid JSON Schema, or declares an
unknown dialect, nothing is called safe. The reason is part of the finding and is printed by `--fix`.

**Schemas that describe the same value are never closed one by one.** That covers `allOf`, `not`,
`if`, `then`, `else`, `dependentSchemas`, a union beside other keywords, and definitions used from
such a place. An `allOf` is merged first and closed afterwards.

**"Safe" is defined and tested.** A safe rewrite accepts and rejects the same JSON values.
`test/semantics.test.ts` compares both versions with Ajv. `nullable` is read the OpenAPI way, as Ajv
does for the `gemini` target; for all others the comparison is also made with `nullable` ignored, as
plain JSON Schema does. Moving text into a description is not counted as a change of meaning; removing an assertion is.

**No runtime dependencies.** JSON positions come from a 60-line scanner in `locate.ts` that relies on
`JSON.parse` having accepted the text first.

## Hostile input

| Risk                                | Guard                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------ |
| Deep nesting                        | Depth is measured with a loop, limit 100, before any recursive code runs       |
| Large files                         | 5 MB, 200,000 values, 2,000 tools, 2,000 `$ref` per tool                       |
| `$ref` cycles                       | Found on a graph of targets; recursive targets are never inlined               |
| Exponential `$ref` expansion        | Inlining stops before a schema passes 50,000 values, 90 levels or 2,000 `$ref` |
| `__proto__`, `constructor` as names | Own-property reads, and writes through `defineProperty`                        |
| Slow regular expressions            | A `pattern` from the input is read as text and never run                       |
| Large unions                        | One pass over all values; pairs are only compared in unions of up to 40        |
| Numbers a double cannot hold        | `--fix` refuses the file and names the line                                    |
| Remote `$ref`                       | Never fetched. The built page also has a policy with `connect-src 'none'`      |
| Terminal control characters         | Escaped in text output                                                         |
| HTML in names                       | The page only creates text nodes                                               |

## Playground

Plain TypeScript and CSS built with Vite. The look follows a printer's proof: line numbers in the
margin carry a red mark for rejected and blue for ignored or unlisted, and each effect is also a
word, so colour is never the only signal.
