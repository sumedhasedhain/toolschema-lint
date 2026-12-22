export interface Position {
  line: number;
  column: number;
}

/**
 * Maps every JSON Pointer in a text to its 1-based position (the key for members, the value for
 * elements). The text must already have passed parseJson, which is what bounds the recursion.
 */
export function locate(text: string): Map<string, Position> {
  const out = new Map<string, Position>();
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  let line = 0;
  const mark = (pointer: string, at: number) => {
    // Offsets only grow, so one forward scan over the line table is enough.
    while (line + 1 < lineStarts.length && (lineStarts[line + 1] as number) <= at) line++;
    out.set(pointer, { line: line + 1, column: at - (lineStarts[line] as number) + 1 });
  };
  let i = 0;
  const space = () => {
    while (/[\s\uFEFF]/.test(text[i] ?? '')) i++;
  };
  const string = (): string => {
    const start = i++;
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    return JSON.parse(text.slice(start, ++i)) as string;
  };
  const value = (pointer: string): void => {
    const open = text[i];
    if (open === '"') return void string();
    if (open !== '{' && open !== '[') {
      while (i < text.length && !/[\s,\]}]/.test(text[i] as string)) i++;
      return;
    }
    const close = open === '{' ? '}' : ']';
    i++;
    for (let n = 0; ; n++) {
      space();
      if (text[i] === ',') {
        i++;
        space();
      }
      if (text[i] === close) return void i++;
      const at = i;
      let key = String(n);
      if (open === '{') {
        key = string();
        space();
        i++; // colon
        space();
      }
      const child = `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      mark(child, at);
      value(child);
    }
  };
  space();
  mark('', i);
  value('');
  return out;
}
