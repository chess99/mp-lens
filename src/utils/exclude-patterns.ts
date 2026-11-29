import * as path from 'path';

/**
 * 判断来自默认配置或 .gitignore 的排除模式是否覆盖了 miniappRoot 自身或其祖先目录
 */
export function doesPatternExcludePathPrefix(pattern: string, relMiniapp: string): boolean {
  if (!relMiniapp || relMiniapp === '.' || relMiniapp.startsWith('..')) {
    return false;
  }
  const normalizedPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = normalizedPattern
    .replace(/^\*\*\//, '')
    .replace(/\/\*\*$/, '')
    .replace(/\/$/, '');
  if (!base || base.includes('*')) {
    return false;
  }
  return relMiniapp === base || relMiniapp.startsWith(`${base}/`);
}

/**
 * 将相对排除模式同时锚定到 projectRoot 与 scanRoot，避免在子目录扫描时失效
 */
export function buildScopedIgnorePatterns(
  projectRoot: string,
  scanRoot: string,
  excludePatterns: string[],
): string[] {
  const resolvedProjectRoot = path.resolve(projectRoot);
  const resolvedScanRoot = path.resolve(scanRoot);
  const result = new Set<string>();

  for (const rawPattern of excludePatterns) {
    if (!rawPattern) {
      continue;
    }
    const norm = rawPattern.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm) {
      continue;
    }

    if (path.isAbsolute(norm) || norm.startsWith('**/')) {
      result.add(norm);
      continue;
    }

    result.add(path.join(resolvedProjectRoot, norm).replace(/\\/g, '/'));
    if (resolvedScanRoot !== resolvedProjectRoot) {
      result.add(path.join(resolvedScanRoot, norm).replace(/\\/g, '/'));
    }
  }

  return Array.from(result);
}
