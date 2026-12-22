import type { Source } from './model.ts';

/** The day every page below was read. Change it only after reading the page again. */
export const CHECKED = '2026-12-22';

export const PAGES = {
  openaiSchemas:
    'https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas',
  openaiFunctions: 'https://developers.openai.com/api/docs/guides/function-calling',
  openaiChatReference:
    'https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create',
  openaiLintExample:
    'https://github.com/openai/openai-node/blob/main/examples/client/job-inputs.md#check-strict-schemas',
  anthropicDefine: 'https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools',
  anthropicReference: 'https://platform.claude.com/docs/en/api/messages/create',
  anthropicRules:
    'https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules',
  anthropicLater:
    'https://platform.claude.com/docs/en/build-with-claude/structured-outputs/later-models',
  anthropicTroubleshooting:
    'https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting',
  geminiReference: 'https://aistudio.google.com/api-reference/generate-content',
  geminiInteractions: 'https://aistudio.google.com/api-reference/interactions-api',
  geminiFunctions: 'https://aistudio.google.com/docs/function-calling#limitations',
  geminiStructured: 'https://aistudio.google.com/docs/structured-output#combining-schemas',
  geminiSubset: 'https://aistudio.google.com/docs/structured-output#json-schema-support',
  mcpTools: 'https://modelcontextprotocol.io/specification/2026-07-28/server/tools',
  mcpBasic: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/index',
  mcpHttp:
    'https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http',
  mcpSchema:
    'https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts',
} as const;

export const cite = (page: keyof typeof PAGES, quote: string): Source => ({
  url: PAGES[page],
  checked: CHECKED,
  quote,
});
