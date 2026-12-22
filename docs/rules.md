# Rules

Generated from `src/rules.ts` by `npm run docs:rules`. Do not edit by hand.

A rule states what the cited page said on the date shown, and nothing about later changes. Quotes are
exact fragments of the page, joined with [...]; formatting is dropped.

| Target | Meaning |
| --- | --- |
| `openai` | OpenAI, strict off |
| `openai-strict` | OpenAI, strict: true |
| `anthropic` | Anthropic, strict off |
| `anthropic-strict` | Anthropic, strict: true, Claude 5.5 and earlier |
| `anthropic-strict-later` | Anthropic, strict: true, models later than Claude 5.5 |
| `gemini` | Gemini generateContent, `parameters` (Schema object) |
| `gemini-json` | Gemini Interactions API `parameters`, or `parametersJsonSchema` |
| `mcp` | MCP specification 2026-07-28, `inputSchema` |

| Effect | Meaning |
| --- | --- |
| rejected | The page says the request or tool is refused, or that the value must have this form |
| ignored | The page says it is accepted and not enforced |
| undocumented | Not on the page's list of supported features, and the page does not state the outcome. Shown as "unlisted" |
| advice | The page recommends it |
| heuristic | A judgement of this project. No provider source |

## openai/tool-name

Tool name must be 1 to 64 letters, digits, underscores or dashes.

- error, rejected
- Targets: `openai`, `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create>
- Quote: `Must be a-z, A-Z, 0-9, or contain underscores and dashes, with a maximum length of 64.`
- Note: Stated in the Chat Completions reference. The Responses reference gives no pattern.

## openai/tool-count

Fewer than 20 functions at the start of a turn.

- info, advice
- Targets: `openai`, `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/function-calling>
- Quote: `Aim for fewer than 20 functions available at the start of a turn at any one time, though this is just a soft suggestion.`

## openai/strict-omitted

Responses may silently turn strict mode off when strict is omitted.

- info, advice
- Targets: `openai`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/function-calling>
- Quote: `Responses requests will attempt to normalize your schema into strict mode when possible, and will fall back to non-strict, best-effort function calling if the schema cannot be made compatible with strict mode.`
- Note: Only for definitions in the Responses shape.

## openai/invalid-schema

Every keyword needs a value of the right kind.

- warning, undocumented
- Targets: `openai`
- Source, checked 2026-12-22: <https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create>
- Quote: `The parameters the functions accepts, described as a JSON Schema object.`

## openai-strict/invalid-schema

Every keyword needs a value of the right kind.

- error, rejected
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas>
- Quote: `Structured Outputs supports these JSON Schema types and keywords. [...] If you turn on Structured Outputs by supplying strict: true and call the API with an unsupported JSON Schema, you will receive an error.`
- Note: null is accepted as a type: it is not in the list, but the pages use it in examples.

## openai-strict/root-object

The root schema must have type "object".

- error, rejected
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas>
- Quote: `Root objects must not be anyOf and must be an object`

## openai-strict/additional-properties

Every object needs additionalProperties: false.

- error, rejected
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/function-calling>
- Quote: `additionalProperties must be set to false for each object in the parameters.`

## openai-strict/all-required

Every property must be listed in required.

- error, rejected
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/function-calling>
- Quote: `All fields in properties must be marked as required.`

## openai-strict/unsupported-keyword

Composition and conditional keywords that strict mode refuses.

- error, rejected
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas>
- Quote: `Composition: allOf, not, dependentRequired, dependentSchemas, if, then, else`
- Note: The page adds that an unsupported schema with strict: true gets an error.

## openai-strict/one-of

oneOf is not on the supported list.

- warning, undocumented
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://github.com/openai/openai-node/blob/main/examples/client/job-inputs.md#check-strict-schemas>
- Quote: `schema_composition flags oneOf or not.`
- Note: The guide's lists name neither support nor rejection. OpenAI's own example linter flags it.

## openai-strict/format

Only nine string formats are accepted.

- error, rejected
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas>
- Quote: `format accepts the following string formats. [...] date-time [...] time [...] date [...] duration [...] email [...] hostname [...] ipv4 [...] ipv6 [...] uuid`

## openai-strict/ref-siblings

A $ref should stand alone.

- info, advice
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://github.com/openai/openai-node/blob/main/examples/client/job-inputs.md#check-strict-schemas>
- Quote: `If you get schema_ref_siblings, use the local $ref on its own or replace it with the full schema. The check skips this warning under anyOf.`
- Note: Anything below an anyOf is skipped, as in the example linter.

## openai-strict/missing-type

Arrays need items, and schemas need a type.

- warning, advice
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://github.com/openai/openai-node/blob/main/examples/client/job-inputs.md#check-strict-schemas>
- Quote: `If you supply an empty item schema, schema_missing_type points to /schema/properties/@0/items/type.`
- Note: const and enum without a type are reported too, following the same page: "For a fixed string, include its type".

## openai-strict/unlisted-keyword

Keyword is not on the strict mode list.

- warning, undocumented
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas>
- Quote: `Structured Outputs supports a subset of the JSON Schema language. [...] Structured Outputs supports these JSON Schema types and keywords.`
- Note: title, $schema and $comment are let through although the page does not list them. patternProperties is let through because the page names it only as unsupported for fine-tuned models.

## openai-strict/size-limits

Limits on nesting, properties, enum values and total string size.

- error, rejected
- Targets: `openai-strict`
- Source, checked 2026-12-22: <https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas>
- Quote: `The root schema and each definition have separate limits of 5,000 object properties. [...] Schemas support up to 10 levels of nesting. [...] up to 120,000 Unicode code points. [...] the limit of 1,000 values per schema. [...] more than 250 values, its string values can total up to 15,000 Unicode code points.`
- Note: The page does not define a nesting level. This counts object schemas only, starting again at each definition, so it can miss a violation but should not invent one.

## anthropic/tool-name

Tool name must be 1 to 128 letters, digits, underscores or dashes.

- error, rejected
- Targets: `anthropic`, `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools>
- Quote: `Must match the regex ^[a-zA-Z0-9_-]{1,128}$.`

## anthropic/invalid-schema

Every keyword needs a value of the right kind.

- warning, undocumented
- Targets: `anthropic`, `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools>
- Quote: `A JSON Schema object defining the expected parameters for the tool.`

## anthropic/root-object

The root schema must have type "object".

- error, rejected
- Targets: `anthropic`, `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/api/messages/create>
- Quote: `input_schema: object [...] type: "object"`

## anthropic-strict/additional-properties

Every object needs additionalProperties: false.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `required and additionalProperties (must be set to false for objects) [...] These features return a 400 error with details: [...] additionalProperties set to anything other than false`

## anthropic-strict/empty-object

An object that lists no properties can only be {}.

- warning, ignored
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `The API accepts an object with empty or missing properties, but Claude can only return {} for it. [...] If you don't know the keys in advance, use an array instead. Give each item a key and a value, as in this schema`
- Note: The root is not reported, because that is how a tool without parameters looks.

## anthropic-strict/property-order

Optional properties belong after the required ones.

- warning, advice
- Targets: `anthropic-strict`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `It can skip an optional property, and it can't go back to that property after it writes a later one. [...] If Claude starts with name, the output can't include notes, even when your input has a value for it. [...] If you keep optional properties, list them after the required ones.`
- Note: The page limits this to Claude 5.5 and earlier models.

## anthropic-strict/unsupported-keyword

oneOf, not and numeric constraints return a 400 error.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `These features return a 400 error with details: [...] oneOf (use anyOf instead) [...] not [...] Numerical constraints (such as minimum, maximum, multipleOf)`
- Note: exclusiveMinimum and exclusiveMaximum are read as covered by "such as".

## anthropic-strict/array-limits

Only minItems 0 or 1 is supported on arrays.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `These features return a 400 error with details: [...] Array constraints beyond minItems of 0 or 1`
- Note: uniqueItems, contains, minContains and maxContains are read as array constraints.

## anthropic-strict/any-of-siblings

anyOf cannot sit beside type or properties.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `These features return a 400 error with details: [...] anyOf in the same schema object as keywords such as type or properties (annotations such as title and description are fine)`

## anthropic-strict/all-of

allOf with conflicting or nested parts.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `These features return a 400 error with details: [...] allOf with schemas that conflict (for example, different type values) [...] allOf with two or more schemas when one of them directly contains $ref, anyOf, or allOf`
- Note: Two conflicts are checked: different type values, and a part that is closed although another part requires a key it does not list.

## anthropic-strict/enum-values

enum and const take simple values only.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `enum and const (strings, numbers, booleans, or nulls only) [...] These features return a 400 error with details: [...] Complex types within enums`

## anthropic-strict/enum-case

Enum values that differ only in capitalization.

- warning, advice
- Targets: `anthropic-strict`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting>
- Quote: `Compare enum values case-insensitively, and avoid enum values that differ only in capitalization.`
- Note: The page limits this to Claude 5.5 and earlier models.

## anthropic-strict/recursive

Recursive definitions return a 400 error.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `These features return a 400 error with details: Recursive schemas that use $defs or definitions`

## anthropic-strict/root-ref

A reference to the root schema is accepted but cannot be filled.

- warning, ignored
- Targets: `anthropic-strict`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `The API also accepts a reference to the root schema ("$ref": "#") outside $defs and definitions. On Claude 5.5 and earlier models, Claude can't nest a value there, so the output has an empty or invalid value, with no error.`

## anthropic-strict/external-ref

External $ref returns a 400 error.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `External $ref (for example, '$ref': 'http://...')`

## anthropic-strict/length-ignored

minLength and maxLength are accepted but not enforced.

- warning, ignored
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `The API accepts minLength and maxLength but doesn't enforce them, so check string lengths in your own code.`

## anthropic-strict/pattern

Regex features that pattern does not support.

- error, rejected
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `It doesn't support these features: [...] Backreferences to groups [...] Lookahead/lookbehind assertions [...] Word boundaries: \b, \B`
- Note: The fourth item, "complex {n,m} quantifiers with large ranges", has no stated threshold and is not checked. The pattern is only read as text, never run.

## anthropic-strict/format

String format is not on the strict mode list.

- warning, undocumented
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `String formats: date-time, time, date, duration, email, hostname, uri, ipv4, ipv6, uuid`

## anthropic-strict/non-standard-keyword

Keywords outside JSON Schema return a 400 error on later models.

- error, rejected
- Targets: `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/later-models>
- Quote: `On later models, most keywords that aren't part of JSON Schema also return a 400 error that names the keyword: [...] OpenAPI's nullable and a custom x-order.`
- Note: The page says "most", so an unusual keyword may still pass. example, ge, gt, le, lt, multiple_of, max_digits and decimal_places are reported only where the page says they fail: on an object, or next to anyOf or $ref.

## anthropic-strict/ignored-constraint

Pydantic-style constraints are accepted but not enforced.

- warning, ignored
- Targets: `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/later-models>
- Quote: `The following keywords return a 400 error only on an object or next to anyOf or $ref. Elsewhere, the API accepts them but doesn't enforce them: [...] ge, gt, le, and lt [...] multiple_of, max_digits, and decimal_places`
- Note: example is on the same list, but it is not a constraint, so it is not reported here.

## anthropic-strict/unlisted-custom-keyword

Keyword outside JSON Schema is not on the strict mode list.

- warning, undocumented
- Targets: `anthropic-strict`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `You can use these features in a schema: [...]`
- Note: Models later than Claude 5.5 refuse these; see non-standard-keyword.

## anthropic-strict/unlisted-keyword

Keyword is on neither the supported nor the unsupported list.

- warning, undocumented
- Targets: `anthropic-strict`, `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `You can use these features in a schema: [...]`
- Note: title, description, $schema and $comment are let through. Keywords outside JSON Schema have their own rules.

## anthropic-strict/request-limits

At most 20 strict tools, 24 optional and 16 union parameters per request.

- error, rejected
- Targets: `anthropic-strict`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `Strict tools per request [...] 20 [...] Optional parameters [...] 24 [...] Parameters with union types [...] 16 [...] These limits apply to the combined total across all strict schemas in a single request.`
- Note: Assumes every tool in the file is sent as strict in one request. Definitions are counted once, however often they are referenced.

## anthropic-strict/request-limits-later

At most 256 strict tools per request on later models.

- error, rejected
- Targets: `anthropic-strict-later`
- Source, checked 2026-12-22: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules>
- Quote: `On later models, the only complexity limits are 256 strict tools per request and the additional internal limits.`
- Note: The internal limits are not published, so they are not checked.

## gemini/tool-name

Tool name must be 1 to 128 letters, digits, underscores, colons, dots or dashes.

- error, rejected
- Targets: `gemini`
- Source, checked 2026-12-22: <https://aistudio.google.com/api-reference/generate-content>
- Quote: `Must be a-z, A-Z, 0-9, or contain underscores, colons, dots, and dashes, with a maximum length of 128.`
- Note: Stated for generateContent. The Interactions reference gives no pattern.

## gemini/description-required

A function declaration needs a description.

- error, rejected
- Targets: `gemini`
- Source, checked 2026-12-22: <https://aistudio.google.com/api-reference/generate-content>
- Quote: `description: required string [...] A brief description of the function.`
- Note: The page marks the field as required. It does not name an error.

## gemini/invalid-schema

Every keyword needs a value of the right kind.

- warning, undocumented
- Targets: `gemini`
- Source, checked 2026-12-22: <https://aistudio.google.com/api-reference/generate-content>
- Quote: `STRING: String type. [...] NUMBER: Number type. [...] INTEGER: Integer type. [...] BOOLEAN: Boolean type. [...] ARRAY: Array type. [...] OBJECT: Object type. [...] NULL: Null type. [...] maxItems: string`
- Note: Types are accepted all in upper case, as in this reference, and all in lower case, as in most of Google's examples. Counts such as minItems may be strings of digits, because the reference types them as strings.

## gemini/invalid-json-schema

Every keyword needs a value of the right kind.

- warning, undocumented
- Targets: `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/docs/structured-output#json-schema-support>
- Quote: `The following values of type are supported: [...] string [...] number [...] integer [...] boolean [...] object [...] array [...] null`
- Note: Stated for structured output. One example on the function calling page has types in upper case, so a root "OBJECT" is not reported as refused.

## gemini/root-object

The root schema must have type "object".

- error, rejected
- Targets: `gemini`, `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/docs/function-calling#limitations>
- Quote: `Top-level function parameters must use "type": "object" and cannot be a top-level anyOf union.`

## gemini/union-beside-type

anyOf or oneOf beside type is ignored.

- warning, ignored
- Targets: `gemini`, `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/docs/structured-output#combining-schemas>
- Quote: `The API ignores anyOf and oneOf on any node that also sets a sibling type (such as "type": "object" with properties).`

## gemini/tool-count

Keep the active set to 10-20 tools.

- info, advice
- Targets: `gemini`, `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/docs/function-calling#limitations>
- Quote: `Tool Selection: Keep active set to 10-20 tools maximum.`

## gemini/type-array

type is a single value in the Schema object.

- warning, undocumented
- Targets: `gemini`
- Source, checked 2026-12-22: <https://aistudio.google.com/api-reference/generate-content>
- Quote: `type: required Type [...] STRING: String type. [...] NULL: Null type. [...] nullable: boolean [...] Indicates if the value may be null.`

## gemini/enum-strings

enum holds strings in the Schema object.

- warning, undocumented
- Targets: `gemini`
- Source, checked 2026-12-22: <https://aistudio.google.com/api-reference/generate-content>
- Quote: `enum: string array [...] Possible values of the element of Type.STRING with enum format.`

## gemini/unknown-field

Not a field of the Schema object.

- warning, undocumented
- Targets: `gemini`
- Source, checked 2026-12-22: <https://aistudio.google.com/api-reference/generate-content>
- Quote: `Represents a select subset of an OpenAPI 3.0 schema object. [...] default: [...] included here and ignored so that developers who send schemas with a default field don't get unknown-field errors.`
- Note: The page implies that a field it does not list gets an unknown-field error, but does not say so outright, so this stays a warning.

## gemini/ignored-keyword

Length, count and uniqueness keywords are ignored.

- warning, ignored
- Targets: `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/api-reference/interactions-api>
- Quote: `minLength, maxLength, minProperties, maxProperties, uniqueItems, contains, minContains, and maxContains are ignored and not enforced.`
- Note: Stated for the parameters field of the Interactions API. The generateContent reference lists some of these as Schema fields, so the rule is not applied there.

## gemini/all-of-ignored

allOf is ignored.

- warning, ignored
- Targets: `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/docs/structured-output#combining-schemas>
- Quote: `allOf (not enforced): The API ignores allOf during schema compilation and does not enforce it during generation.`
- Note: Stated for structured output; the function calling page refers to this section.

## gemini/one-of-as-any-of

oneOf behaves like anyOf.

- warning, ignored
- Targets: `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/docs/structured-output#combining-schemas>
- Quote: `oneOf: Behaves like anyOf. The API does not enforce mutual exclusivity between branches.`
- Note: Stated for structured output; the function calling page refers to this section.

## gemini/unlisted-keyword

Keyword is not on the supported subset list.

- warning, undocumented
- Targets: `gemini-json`
- Source, checked 2026-12-22: <https://aistudio.google.com/docs/structured-output#json-schema-support>
- Quote: `Gemini's structured output mode supports a subset of the JSON Schema specification.`
- Note: $ref and $defs are let through because the function calling page discusses them, and $schema and $comment because they carry no constraint. The list is stated for structured output.

## mcp/tool-name

Tool names should be 1 to 128 plain characters.

- warning, advice
- Targets: `mcp`
- Source, checked 2026-12-22: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>
- Quote: `Tool names SHOULD be between 1 and 128 characters in length (inclusive). [...] SHOULD be the only allowed characters: uppercase and lowercase ASCII letters (A-Z, a-z), digits (0-9), underscore (_), hyphen (-), and dot (.)`

## mcp/root-object

The root schema must have type "object".

- error, rejected
- Targets: `mcp`
- Source, checked 2026-12-22: <https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts>
- Quote: `Tool arguments are always JSON objects, so type: "object" is required at the root.`

## mcp/invalid-schema

Every keyword needs a value of the right kind.

- error, rejected
- Targets: `mcp`
- Source, checked 2026-12-22: <https://modelcontextprotocol.io/specification/2026-07-28/basic/index>
- Quote: `Schemas MUST be valid according to their declared or default dialect`
- Note: Checked: the kind of value each keyword has. Not checked: whether pattern is a valid regular expression.

## mcp/composition-types

Keep properties at the root and out of union branches.

- info, advice
- Targets: `mcp`
- Source, checked 2026-12-22: <https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts>
- Quote: `When using composition keywords, declare properties at the schema root and keep the branches to presence assertions such as required.`
- Note: Only allOf, anyOf and oneOf at the root are checked.

## mcp/no-parameters

Say explicitly that a tool takes no parameters.

- info, advice
- Targets: `mcp`
- Source, checked 2026-12-22: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>
- Quote: `{ "type": "object", "additionalProperties": false } - Recommended: explicitly accepts only empty objects`

## mcp/dialect

Only JSON Schema 2020-12 is sure to be supported.

- info, advice
- Targets: `mcp`
- Source, checked 2026-12-22: <https://modelcontextprotocol.io/specification/2026-07-28/basic/index>
- Quote: `Implementations MUST support at least 2020-12 and SHOULD document which additional dialects they support`

## mcp/remote-ref

Clients must not fetch a remote $ref, and should refuse the schema.

- warning, advice
- Targets: `mcp`
- Source, checked 2026-12-22: <https://modelcontextprotocol.io/specification/2026-07-28/basic/index>
- Quote: `Implementations MUST NOT automatically dereference $ref values that resolve to a network URI. [...] Schemas that fail to validate due to an unresolved external $ref SHOULD be rejected rather than silently treated as permissive.`
- Note: Advice and not "rejected", because the page says SHOULD and lets clients offer an opt-in to fetch.

## mcp/x-mcp-header

Invalid x-mcp-header annotations.

- error, rejected
- Targets: `mcp`
- Source, checked 2026-12-22: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>
- Quote: `MUST match HTTP field-name token syntax [...] MUST be case-insensitively unique [...] MUST only be applied to parameters with primitive types [...] MUST only be applied to properties that are statically reachable from the schema root`
- Note: Clients on the Streamable HTTP transport must drop the whole tool. Other transports may ignore the annotation.

## quality/broken-schema

The schema is not a JSON object.

- error, heuristic

## quality/unresolved-ref

$ref points to nothing.

- error, heuristic

## quality/required-undefined

required names a property that is not defined.

- warning, heuristic

## quality/missing-description

Tool without a description.

- warning, heuristic

## quality/duplicate-description

Tools with the same description.

- warning, heuristic

## quality/ambiguous-name

Tool names that are easy to confuse.

- warning, heuristic
- Note: Two names clash if they have the same words once case, separators, word order and a plural s are ignored.

## quality/undescribed-parameter

Parameter without a description.

- warning, heuristic

## quality/unexplained-enum

Enum whose values are not explained.

- warning, heuristic
- Note: Fires when the parameter has no description, or when its values are numbers or at most two characters and the description mentions none of them.

## quality/deep-nesting

Objects and arrays nested more than 5 deep.

- warning, heuristic
