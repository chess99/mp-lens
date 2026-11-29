/**
 * 去除 JSON 字符串中的单行注释（//）、块注释（/* *\/）和尾逗号（JSONC 支持）
 */
export function stripJsonCommentsAndTrailingCommas(content: string): string {
  const withoutBom = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;

  // Pass 1: 剥离注释（保留字符串字面量与换行符）
  const commentFree: string[] = [];
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < withoutBom.length) {
    const ch = withoutBom[i];
    const next = withoutBom[i + 1];

    if (inString) {
      commentFree.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      commentFree.push(ch);
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < withoutBom.length && withoutBom[i] !== '\n' && withoutBom[i] !== '\r') {
        i++;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      const end = withoutBom.indexOf('*/', i + 2);
      if (end === -1) {
        throw new SyntaxError('块注释未闭合');
      }
      commentFree.push(withoutBom.slice(i, end + 2).replace(/[^\r\n]/g, ' '));
      i = end + 2;
      continue;
    }

    commentFree.push(ch);
    i++;
  }

  // Pass 2: 剥离对象或数组闭合前的尾逗号
  const text = commentFree.join('');
  const result: string[] = [];
  inString = false;
  escaped = false;
  let lastToken = '';

  for (let j = 0; j < text.length; j++) {
    const ch = text[j];
    if (inString) {
      result.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        lastToken = '"';
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      result.push(ch);
      continue;
    }

    if (ch === ',' && lastToken && !'[{,:'.includes(lastToken)) {
      let lookahead = j + 1;
      while (lookahead < text.length && /\s/.test(text[lookahead])) {
        lookahead++;
      }
      if (text[lookahead] === '}' || text[lookahead] === ']') {
        continue;
      }
    }

    result.push(ch);
    if (!/\s/.test(ch)) {
      lastToken = ch;
    }
  }

  return result.join('');
}

/**
 * 解析标准 JSON 或带注释/尾逗号的 JSONC 内容
 */
export function parseJsonc<T = unknown>(content: string): T {
  const cleaned = stripJsonCommentsAndTrailingCommas(content);
  return JSON.parse(cleaned) as T;
}
