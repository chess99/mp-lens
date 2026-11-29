/**
 * 安全拆分 --exclude 参数中逗号分隔的多个 glob 模式（保留花括号 `{a,b}` 内的逗号）
 */
export function splitExcludePatterns(value: string): string[] {
  const patterns: string[] = [];
  let current = '';
  let braceDepth = 0;

  for (const ch of value) {
    if (ch === '{') {
      braceDepth++;
      current += ch;
    } else if (ch === '}') {
      if (braceDepth > 0) {
        braceDepth--;
      }
      current += ch;
    } else if (ch === ',' && braceDepth === 0) {
      const trimmed = current.trim();
      if (trimmed) {
        patterns.push(trimmed);
      }
      current = '';
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) {
    patterns.push(tail);
  }

  return patterns;
}
