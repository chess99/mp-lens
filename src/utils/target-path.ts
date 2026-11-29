import * as fs from 'fs';
import * as path from 'path';

/**
 * 按 projectRoot -> miniappRoot -> process.cwd() 顺序解析命令传入的目标路径，
 * 同时兼容小程序根路径前缀（如 `/pages/index/index.wxss`）。
 */
export function resolveCommandTargetPath(
  targetPath: string,
  projectRoot: string,
  miniappRoot: string,
): string | null {
  if (!targetPath) {
    return null;
  }

  if (path.isAbsolute(targetPath)) {
    if (fs.existsSync(targetPath)) {
      return targetPath;
    }
    if (targetPath.startsWith('/')) {
      const fromMiniappRoot = path.resolve(miniappRoot, targetPath.slice(1));
      if (fs.existsSync(fromMiniappRoot)) {
        return fromMiniappRoot;
      }
    }
    return null;
  }

  const candidates = [
    path.resolve(projectRoot, targetPath),
    path.resolve(miniappRoot, targetPath),
    path.resolve(process.cwd(), targetPath),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}
