import * as path from 'path';
import { Glob, Ignore, IgnoreLike } from 'glob';
import { isPathWithinRoot } from './path-containment';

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
 * 在项目与小程序各自的根目录下解释相对规则，子目录扫描沿用相同基准。
 */
export function buildScopedIgnore(
  projectRoot: string,
  miniappRoot: string,
  excludePatterns: string[],
  scanRoot = miniappRoot,
): IgnoreLike {
  const roots = [...new Set([path.resolve(projectRoot), path.resolve(miniappRoot)])];
  const patterns = excludePatterns.filter(Boolean).map((pattern) => pattern.replace(/\\/g, '/'));
  const scopes = roots.map((cwd) => ({ cwd, patterns }));
  if (!roots.some((root) => isPathWithinRoot(root, scanRoot))) {
    // A user can explicitly select a directory outside the project for purgewxss.
    scopes.push({ cwd: scanRoot, patterns: patterns.filter((pattern) => pattern.startsWith('**/')) });
  }
  const matchers = scopes.map(({ cwd, patterns: scopedPatterns }) => {
    const { scurry, nocase } = new Glob('.', { cwd });
    const scope = scurry.cwd;
    return { scope, ignore: new Ignore(scopedPatterns, { nocase }, scope) };
  });
  return {
    ignored: (candidate) =>
      matchers.some(({ scope, ignore }) => ignore.ignored(scope.resolve(candidate.fullpath()))),
    childrenIgnored: (candidate) =>
      matchers.some(({ scope, ignore }) =>
        ignore.childrenIgnored(scope.resolve(candidate.fullpath())),
      ),
  };
}
