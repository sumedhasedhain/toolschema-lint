# Changelog

## 0.1.0

First version.

- Rules for OpenAI, Anthropic, Gemini and MCP tool definitions, each with a source, quote and date.
- `--fix` holds back every rewrite that cannot be shown to be right for the schema, and says why.
- Provider-independent checks for descriptions, names, enums, nesting and references.
- `--fix` for rewrites that keep the meaning, `--allow-changes` for those that do not.
- Text, JSON and SARIF output, exit codes, a library, and a playground that runs in the browser.
