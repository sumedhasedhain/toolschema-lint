# toolschema-lint

Checks LLM tool definitions against what each provider's documentation says it accepts, and tells
you which parts will be rejected and which will be silently ignored.

A tool schema that works with one provider can fail with a 400 error at the next one. Worse, it can
be accepted while a constraint you rely on is dropped. toolschema-lint reports both before you send
the request, with the provider, the rule, a link to the page it comes from, the date that page was
read, and a rewrite where one exists.

It is for people who ship tools or MCP servers to more than one model provider.

![The playground: tool definitions with marked lines on the left, a table of results per provider and the findings on the right](docs/screenshots/main.png)

## Quick start

You need Node.js 24 or later. The package is not on npm yet, so build it from the repository:

```sh
git clone https://github.com/sumedhasedhain/toolschema-lint
cd toolschema-lint
npm ci
npm run build
node dist/cli.js examples/bookings.json
```

```text
examples/bookings.json: 2 tools, MCP tool list, about 370 tokens (estimate, 4 characters each)

  tool            openai    openai-strict  anthropic  anthropic-strict  anthropic-strict-later  gemini    gemini-json  mcp
  search_flights  ok        rejected       ok         rejected          rejected                unlisted  unlisted     ok
  pay.booking     rejected  rejected       rejected   rejected          rejected                unlisted  ignored      ok

examples/bookings.json:6:7 error openai-strict/additional-properties [fix changes meaning]
  search_flights: This object must set additionalProperties to false. (openai-strict)
...
```

Full recorded runs are in [docs/evidence](docs/evidence). To type `toolschema-lint` instead of
`node dist/cli.js`, run `npm link` in the repository.

For the playground, run `npm run dev` and open <http://localhost:4108>. It runs the same code in the
browser and sends nothing anywhere.

## Usage

```sh
toolschema-lint tools.json                                 # every target
toolschema-lint tools.json --target openai-strict,mcp      # only what you ship to
cat tools.json | toolschema-lint - --format json           # standard input, JSON output
toolschema-lint tools.json --format sarif > lint.sarif     # for code scanning
toolschema-lint --rules                                    # every rule with its source
```

It reads an array of tools, a request body with `tools`, an MCP `tools/list` response, or one tool,
in the shape used by OpenAI (Chat Completions, Responses, namespaces), Anthropic, Gemini
(`functionDeclarations`, Interactions) or MCP. The shape is detected. OpenAI Responses and Gemini
Interactions use the same shape; that is read as OpenAI unless you pass `--from gemini-interactions`.
Whatever the shape, the schema is checked against every target you select.

| Target                   | Checks                                                      |
| ------------------------ | ----------------------------------------------------------- |
| `openai`                 | OpenAI, strict off                                          |
| `openai-strict`          | OpenAI, `strict: true`                                      |
| `anthropic`              | Anthropic, strict off                                       |
| `anthropic-strict`       | Anthropic, `strict: true`, Claude 5.5 and earlier           |
| `anthropic-strict-later` | Anthropic, `strict: true`, models later than Claude 5.5     |
| `gemini`                 | Gemini generateContent, `parameters` (Schema object)        |
| `gemini-json`            | Gemini Interactions `parameters`, or `parametersJsonSchema` |
| `mcp`                    | MCP specification 2026-07-28                                |

The words in the table mean: **rejected**, the page says it is refused, or it breaks something the
page says must be so or is required (such a page does not always name the error); **ignored**,
accepted, but not enforced or the value is lost; **unlisted**, not among what the page lists or
describes, and the page does not say what happens; **advice**, a recommendation. All rules, with quotes: [docs/rules.md](docs/rules.md).

There are also checks that do not depend on a provider: missing or duplicate descriptions, tool names
that are easy to confuse, parameters without a description, enums nobody explains, deep nesting, and
broken `$ref`. These are this project's judgement and are labelled so. `--no-quality` turns them off.

**Exit codes:** 0, nothing at the `--fail-on` level (default `error`); 1, findings; 2, wrong usage or
unreadable input.

### Rewrites

```sh
toolschema-lint tools.json --fix --target gemini > gemini.json
toolschema-lint tools.json --fix --allow-changes --target openai-strict --write
```

`--fix` applies only rewrites after which the schema accepts and rejects the same values: inlining a
`$ref`, `const` to a one-value `enum`, `oneOf` to `anyOf` when the branches provably cannot overlap,
and so on. `--allow-changes` adds rewrites that do change that, such as closing an object, or moving
`maximum` into the description where a provider refuses it. Each of those prints a warning that says
what is lost.

Three things people often call safe are not, and need `--allow-changes`: adding
`additionalProperties: false`; making an optional parameter required and nullable; and replacing
`nullable: true` with `"null"` in the type. JSON Schema has no `nullable`, so a validator that follows
it refused null before. The other way round, for `gemini`, `nullable` is read as Google defines it.

Where a rewrite cannot be shown to be right for your schema, it is not made, and the output says why.
Examples: `$id`, `$anchor` or a `$ref` that leads out of the schema makes it unclear what depends on a
part; `unevaluatedProperties` gives `additionalProperties: true` a meaning; closing one part of an
`allOf` would refuse the keys of the other. A file with a number that JavaScript cannot hold, such as
9223372036854775807, is not rewritten at all (exit code 2), because it would be written back rounded.

### As a library

```ts
import { extract, fix, lint, parseJson } from 'toolschema-lint';

const parsed = extract(parseJson(text));
const findings = lint(parsed, { targets: ['anthropic-strict'] });
const { doc, applied } = fix(parsed.doc, 'anthropic-strict');
```

`fix` gets a parsed document, in which large numbers are already rounded. Call `checkNumbers(text)`
first if you write the result back to a file; it throws if a number would change.

There are no runtime dependencies.

## How it works

The input is parsed, size-checked and searched for tools. Each schema is walked once along schema
keywords only, so a property that happens to be called `oneOf` is not mistaken for one. A table of
rules runs over the result. Rewrites come from the same rules and are repeated until nothing is left
to do. More in [docs/architecture.md](docs/architecture.md).

The claim that a rewrite is safe is tested against an independent validator, Ajv, on hand-written
cases and on 300 random schemas per target, with and without support for `nullable`.

## Limits

- **Rules describe documentation, not behaviour.** No provider API was called. Pages can be wrong,
  incomplete or newer than the date shown.
- Provider lists change. A rule holds for the date next to it and claims nothing later.
- Undocumented behaviour is left out or marked "unlisted". For example, no page read says how
  Anthropic treats a top-level `anyOf` without strict mode, so there is no rule for it.
- Google documents some ignored keywords for structured output, not function calling. Those rules say so.
- Not checked: size limits that Anthropic and Google do not publish. Google answers declarations that
  are too complex with `400 INVALID_ARGUMENT` and advises against recursion through required
  properties or arrays with `minItems` above zero; no rule looks for that.
- Also not checked: whether a `pattern` is a valid regular expression, `input_examples`, MCP
  `outputSchema`, fine-tuned OpenAI models, and property names.
- Token counts are characters divided by four, not a tokenizer.
- Not a converter: it keeps the file in the shape you gave it.

## Alternatives

This is a busy area, and close equivalents exist. Read on 2026-12-22:

- [schemafit](https://pypi.org/project/schemafit/) (Python) lints JSON Schema for OpenAI, Anthropic,
  Gemini, Mistral and Cohere, with cited rules, SARIF, a repair command that flags lossy changes, and
  optional live checks against the real APIs. It covers more providers, and live checks are something
  this project does not have.
- [Structured output schema checker](https://aiengineerguide.com/tools/structured-output-schema-checker/)
  is a web page with dated official sources, tool lists and auto-fix. It is the closest to the
  playground here. Its page mentions no command line.
- [mcp-lint](https://github.com/robert19001-cmyk/mcp-lint) checks MCP tools for clients such as
  Cursor and VS Code, with a compatibility matrix, SARIF and safe fixes. It can read live servers.
- [schemalint](https://docs.rs/crate/schemalint/1.4.0) (1.4.0, 2026-10-19) checks schemas,
  including Zod and Pydantic sources, against dated OpenAI and Anthropic structured output profiles,
  with SARIF.
- [tool-schema](https://github.com/slegarraga/tool-schema) converts one schema into each provider's
  tool format, with warnings for lossy steps and a lint function. Use it if you want conversion.
- OpenAI's SDK repository has an
  [example linter](https://github.com/openai/openai-node/blob/main/examples/client/job-inputs.md#check-strict-schemas)
  for its own strict mode.

What this one adds is the combination: a quote, link and date on every provider rule, in the command
line, SARIF and page alike; "rejected", "ignored" and "not documented" kept apart; separate targets
for API surfaces and Claude generations that differ; limits counted over the whole tool list; and
rewrites whose "same meaning" label is tested against a validator.

## Development

```sh
npm test               # unit, integration and semantic tests
npm run test:e2e       # playground in a browser, with accessibility checks
npm run lint && npm run typecheck && npm run format:check
```

The browser tests use an installed Chrome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to add or
update a rule.

MIT licence, © 2026 Sumedha Sedhain.
