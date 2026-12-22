/** Shared types, limits and small JSON helpers. No platform APIs: this also runs in the browser. */

export type Json = null | boolean | number | string | Json[] | JsonObject;
export type JsonObject = { [key: string]: Json };

export const TARGETS = {
  openai: 'OpenAI, strict off',
  'openai-strict': 'OpenAI, strict: true',
  anthropic: 'Anthropic, strict off',
  'anthropic-strict': 'Anthropic, strict: true, Claude 5.5 and earlier',
  'anthropic-strict-later': 'Anthropic, strict: true, models later than Claude 5.5',
  gemini: 'Gemini generateContent, `parameters` (Schema object)',
  'gemini-json': 'Gemini Interactions API `parameters`, or `parametersJsonSchema`',
  mcp: 'MCP specification 2026-07-28, `inputSchema`',
} as const;
export type Target = keyof typeof TARGETS;
export const ALL_TARGETS = Object.keys(TARGETS) as Target[];

export type Severity = 'error' | 'warning' | 'info';

/**
 * What the cited page says.
 * rejected: the provider refuses it, or it breaks something the page says "must" be so or is
 * "required"; such a page does not always name the error. ignored: accepted, then not enforced, or
 * the value is lost. undocumented: not among what the page lists or describes, outcome not stated.
 * advice: a recommendation. heuristic: this project's own opinion, no provider source.
 */
export type Effect = 'rejected' | 'ignored' | 'undocumented' | 'advice' | 'heuristic';

export interface Source {
  url: string;
  /** Date the page was read, YYYY-MM-DD. The rule is not claimed to hold after it. */
  checked: string;
  /** Words from the page that the rule rests on. */
  quote: string;
}

export interface Rewrite {
  /** safe: accepts and rejects the same values. changes: that is not so, or cannot be shown. */
  kind: 'safe' | 'changes';
  note: string;
  /** Mutates the schema node in place. Returns false if it could not be applied. */
  apply: () => boolean;
  /**
   * Pointers, relative to that schema, of parts that move, disappear or gain a constraint. lint()
   * withholds the rewrite if a $ref elsewhere points at or into one of them.
   */
  moves: string[];
  /** True if the rewrite is only right when every $ref points where it seems to. */
  follows?: boolean;
  /** Pointer of the schema that `apply` mutates. Filled in by lint(). */
  at?: string;
}

/** A rewrite, or the reason why none is offered although one might be expected. */
export type Offer = Rewrite | string | undefined;

export interface Finding {
  rule: string;
  severity: Severity;
  effect: Effect;
  /** Selected targets this applies to. Empty for quality findings. */
  targets: Target[];
  tool: string | null;
  /** Index in the extracted tool list, -1 for findings about the whole list. */
  toolIndex: number;
  /** JSON Pointer into the input document. */
  pointer: string;
  message: string;
  source: Source | null;
  rewrite?: Rewrite;
  /** Why a rewrite is held back that could break or change the schema. */
  withheld?: string;
}

export type Format =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic'
  | 'gemini'
  | 'gemini-interactions'
  | 'mcp'
  | 'bare';

export interface Tool {
  index: number;
  name: string;
  description: string | null;
  strict: boolean | null;
  format: Format;
  /** undefined when the definition has no schema field at all. */
  schema: Json | undefined;
  pointer: string;
  schemaPointer: string;
}

export const LIMITS = {
  bytes: 5_000_000,
  depth: 100,
  values: 200_000,
  tools: 2_000,
  refs: 2_000,
} as const;

/** The input cannot be linted. The message says what to do about it. */
export class InputError extends Error {
  override name = 'InputError';
}

export const isObject = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Own-property read, so a property called "constructor" never finds Object.prototype. */
export const own = (o: JsonObject, key: string): Json | undefined =>
  Object.hasOwn(o, key) ? o[key] : undefined;

/** Own-property write that is safe for the key "__proto__". */
export function put(o: JsonObject, key: string, value: Json): void {
  Object.defineProperty(o, key, { value, enumerable: true, configurable: true, writable: true });
}

export const ptr = (base: string, ...keys: (string | number)[]): string =>
  base + keys.map((k) => '/' + String(k).replaceAll('~', '~0').replaceAll('/', '~1')).join('');

/** Key-order-independent text form, for equality. */
export function canonical(v: Json): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObject(v))
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k] as Json)}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

/** Counts values without recursion, and stops early once a limit is passed. */
export function measure(root: Json): { values: number; depth: number } {
  const stack: [Json, number][] = [[root, 1]];
  let values = 0;
  let depth = 0;
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [v, d] = top;
    values++;
    if (d > depth) depth = d;
    if (values > LIMITS.values || depth > LIMITS.depth) break;
    if (typeof v === 'object' && v !== null)
      for (const c of Array.isArray(v) ? v : Object.values(v)) stack.push([c, d + 1]);
  }
  return { values, depth };
}

export function checkSize(root: Json): void {
  const { values, depth } = measure(root);
  if (depth > LIMITS.depth)
    throw new InputError(
      `The JSON is nested more than ${LIMITS.depth} levels deep. Flatten it, or split the file.`,
    );
  if (values > LIMITS.values)
    throw new InputError(
      `The JSON holds more than ${LIMITS.values} values. Split the tool list into smaller files.`,
    );
}
