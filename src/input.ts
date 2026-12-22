import {
  type Format,
  InputError,
  type Json,
  type JsonObject,
  LIMITS,
  type Tool,
  checkSize,
  isObject,
  own,
  ptr,
} from './model.ts';

export interface Parsed {
  doc: Json;
  tools: Tool[];
  /** Human-readable name of what was detected. */
  detected: string;
  notes: string[];
}

export const FORMATS: Record<Format, string> = {
  'openai-chat': 'OpenAI Chat Completions tools',
  'openai-responses': 'OpenAI Responses tools',
  anthropic: 'Anthropic tools',
  gemini: 'Gemini function declarations',
  'gemini-interactions': 'Gemini Interactions tools',
  mcp: 'MCP tool list',
  bare: 'bare function definitions',
};

export function parseJson(text: string): Json {
  if (new TextEncoder().encode(text).length > LIMITS.bytes)
    throw new InputError(`The input is larger than ${LIMITS.bytes / 1e6} MB. Split the tool list.`);
  let doc: Json;
  try {
    doc = JSON.parse(text.replace(/^\uFEFF/, '')) as Json;
  } catch (e) {
    throw new InputError(`Not valid JSON: ${(e as Error).message}`);
  }
  checkSize(doc);
  return doc;
}

/** A decimal number as its digits without zeros at either end, and the power of ten they start at. */
function decimal(text: string): string {
  const [, sign, whole = '', part = '', power = '0'] =
    /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(text) ?? [];
  const all = whole + part;
  const digits = all.replace(/^0+/, '');
  if (!digits) return '0';
  const at = Number(power) - part.length + digits.length;
  return `${sign}${digits.replace(/0+$/, '')}@${at}`;
}

/**
 * The first number in a JSON text that JavaScript cannot hold exactly, such as the largest 64-bit
 * integer. Parsing has already rounded it, so writing the document out again would change it.
 */
export function inexactNumber(text: string): { text: string; line: number } | null {
  for (const m of text.matchAll(/"(?:[^"\\]+|\\.)*"|-?\d[\d.eE+-]*/g))
    if (!m[0].startsWith('"') && decimal(m[0]) !== decimal(String(Number(m[0]))))
      return { text: m[0].slice(0, 60), line: text.slice(0, m.index).split('\n').length };
  return null;
}

/** Refuses a text whose numbers would not survive being rewritten. */
export function checkNumbers(text: string): void {
  const n = inexactNumber(text);
  if (n)
    throw new InputError(
      `line ${n.line} has the number ${n.text}, which JavaScript cannot hold exactly. Rewriting would change it, so nothing was rewritten. Change the number, or edit the file by hand.`,
    );
}

/** Finds the tool definitions in a document. `from` settles the one ambiguous shape. */
export function extract(doc: Json, from?: Format): Parsed {
  const tools: Tool[] = [];
  const notes: string[] = [];
  const skipped: string[] = [];
  let flat = 0;

  const add = (
    format: Format,
    holder: JsonObject,
    pointer: string,
    field: string,
    outer: JsonObject = holder,
  ) => {
    if (tools.length >= LIMITS.tools)
      throw new InputError(`More than ${LIMITS.tools} tools. Split the list into smaller files.`);
    const name = own(holder, 'name');
    const description = own(holder, 'description');
    const strict = own(holder, 'strict') ?? own(outer, 'strict');
    tools.push({
      index: tools.length,
      name: typeof name === 'string' ? name : '',
      description: typeof description === 'string' ? description : null,
      strict: typeof strict === 'boolean' ? strict : null,
      format,
      schema: own(holder, field),
      pointer,
      schemaPointer: ptr(pointer, field),
    });
  };

  const visit = (entry: Json, at: string): void => {
    if (!isObject(entry)) {
      skipped.push(`${at || '/'} is not an object`);
      return;
    }
    const type = own(entry, 'type');
    const fn = own(entry, 'function');
    const fds = Object.hasOwn(entry, 'functionDeclarations')
      ? 'functionDeclarations'
      : 'function_declarations';
    const declarations = own(entry, fds);
    if (Array.isArray(declarations)) {
      declarations.forEach((d, i) => {
        const p = ptr(at, fds, i);
        if (!isObject(d)) return void skipped.push(`${p} is not an object`);
        const field =
          ['parametersJsonSchema', 'parameters_json_schema'].find((f) => Object.hasOwn(d, f)) ??
          'parameters';
        add('gemini', d, p, field);
      });
    } else if (isObject(fn)) add('openai-chat', fn, ptr(at, 'function'), 'parameters', entry);
    else if (type === 'namespace' && Array.isArray(own(entry, 'tools')))
      (own(entry, 'tools') as Json[]).forEach((t, i) => visit(t, ptr(at, 'tools', i)));
    else if (type === 'function') {
      flat++;
      add(
        from === 'gemini-interactions' ? 'gemini-interactions' : 'openai-responses',
        entry,
        at,
        'parameters',
      );
    } else if (Object.hasOwn(entry, 'input_schema')) add('anthropic', entry, at, 'input_schema');
    else if (Object.hasOwn(entry, 'inputSchema')) add('mcp', entry, at, 'inputSchema');
    else if (typeof type === 'string' && type !== 'custom')
      skipped.push(`${at || '/'} has type "${type.slice(0, 60)}"`);
    else if (Object.hasOwn(entry, 'parametersJsonSchema'))
      add('gemini', entry, at, 'parametersJsonSchema');
    else if (Object.hasOwn(entry, 'parameters')) add('bare', entry, at, 'parameters');
    else if (typeof own(entry, 'name') === 'string') {
      const field = { anthropic: 'input_schema', mcp: 'inputSchema' }[from as string];
      if (type === 'custom') add('anthropic', entry, at, 'input_schema');
      else add(from ?? 'bare', entry, at, field ?? 'parameters');
    } else skipped.push(`${at || '/'} has no name or schema field`);
  };

  let list: Json = doc;
  let base = '';
  if (isObject(doc)) {
    const result = own(doc, 'result');
    if (Array.isArray(own(doc, 'tools'))) [list, base] = [own(doc, 'tools') as Json, '/tools'];
    else if (isObject(result) && Array.isArray(own(result, 'tools')))
      [list, base] = [own(result, 'tools') as Json, '/result/tools'];
  }
  if (Array.isArray(list)) list.forEach((t, i) => visit(t, ptr(base, i)));
  else visit(list, base);

  if (!tools.length)
    throw new InputError(
      'No tool definitions found. Expected an array of tools, an object with a "tools" array, ' +
        'an MCP tools/list response, or a single tool.' +
        (skipped.length ? ` Skipped: ${skipped.slice(0, 3).join('; ')}.` : ''),
    );
  if (flat && !from)
    notes.push(
      'OpenAI Responses and Gemini Interactions use the same tool shape; read as OpenAI Responses. ' +
        'Pass --from gemini-interactions if that is wrong.',
    );
  if (skipped.length)
    notes.push(
      `Skipped ${skipped.length} entr${skipped.length === 1 ? 'y' : 'ies'} without a function schema: ` +
        skipped.slice(0, 3).join('; ') +
        (skipped.length > 3 ? '; ...' : '') +
        '.',
    );
  const formats = [...new Set(tools.map((t) => FORMATS[t.format]))];
  return { doc, tools, notes, detected: formats.join(' and ') };
}
