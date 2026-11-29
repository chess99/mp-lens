import * as fs from 'fs';
import * as path from 'path';
import { invalidAppJsonField } from './app-json';
import { logger } from './debug-logger';
import { HandledError } from './errors';
import { parseJsonc } from './jsonc';
import { isPathWithinRoot } from './path-containment';

export interface AppJsonLocation {
  appJsonPath: string;
  miniappRoot: string;
}

// Result type for findAppJsonConfig
type FindAppJsonResult = AppJsonLocation | null | 'ambiguous';

export type AppJsonDetectionDetails =
  | { status: 'found'; location: AppJsonLocation; source: 'project-config' | 'scan' }
  | { status: 'ambiguous'; candidates: AppJsonLocation[] }
  | { status: 'not-found' };

// Common directories to exclude during search
const DEFAULT_EXCLUDE_DIRS = [
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.vscode',
  '.idea',
  'miniprogram_npm', // Often contains copies
];

const COMMON_BUILD_OUTPUT_DIRS = [
  'dist/build/mp-weixin',
  'dist/dev/mp-weixin',
  'unpackage/dist/build/mp-weixin',
  'unpackage/dist/dev/mp-weixin',
  'dist/weapp',
  'dist/app',
  'dist',
  'build',
];

function toDisplayPath(root: string, filePath: string): string {
  return path.relative(root, filePath).replace(/\\/g, '/');
}

function readValidAppJsonAt(appJsonPath: string): boolean {
  if (!fs.existsSync(appJsonPath)) {
    return false;
  }
  try {
    const content = parseJsonc(fs.readFileSync(appJsonPath, 'utf-8'));
    return invalidAppJsonField(content) === undefined;
  } catch {
    return false;
  }
}

function detectFromProjectConfig(projectRoot: string): AppJsonLocation | null {
  for (const configFileName of ['project.private.config.json', 'project.config.json']) {
    const configPath = path.join(projectRoot, configFileName);
    if (!fs.existsSync(configPath)) {
      continue;
    }

    try {
      const parsed = parseJsonc<{ miniprogramRoot?: unknown }>(fs.readFileSync(configPath, 'utf-8'));
      if (typeof parsed?.miniprogramRoot === 'string' && parsed.miniprogramRoot.trim()) {
        const candidateRoot = path.resolve(projectRoot, parsed.miniprogramRoot.trim());
        const candidateAppJson = path.join(candidateRoot, 'app.json');
        if (fs.existsSync(candidateAppJson)) {
          const realProjectRoot = fs.realpathSync(projectRoot);
          if (
            !isPathWithinRoot(realProjectRoot, fs.realpathSync(candidateRoot)) ||
            !isPathWithinRoot(realProjectRoot, fs.realpathSync(candidateAppJson))
          ) {
            throw new HandledError(
              `${configFileName} 的 miniprogramRoot 指向项目外部，请用 -p 显式指定小程序项目目录。`,
            );
          }
        }
        if (readValidAppJsonAt(candidateAppJson)) {
          const displayRoot = toDisplayPath(projectRoot, candidateRoot) || '.';
          const displayEntry = toDisplayPath(projectRoot, candidateAppJson);
          logger.info(`从 ${configFileName} 检测到小程序根目录: ${displayRoot}`);
          logger.info(`自动检测到入口文件: ${displayEntry}`);
          return {
            appJsonPath: candidateAppJson,
            miniappRoot: candidateRoot,
          };
        }
      }
    } catch (error: unknown) {
      if (error instanceof HandledError) {
        throw error;
      }
      const msg = error instanceof Error ? error.message : String(error);
      logger.debug(`读取或解析 ${configFileName} 失败: ${msg}`);
    }
  }

  return null;
}

/**
 * 探测项目中的 app.json 位置并返回详细状态（found / ambiguous / not-found）
 */
export function detectAppJsonConfig(
  projectRoot: string,
  excludeDirs: string[] = DEFAULT_EXCLUDE_DIRS,
): AppJsonDetectionDetails {
  logger.debug('Attempting to auto-detect app.json...');

  const fromProjectConfig = detectFromProjectConfig(projectRoot);
  if (fromProjectConfig) {
    return {
      status: 'found',
      location: fromProjectConfig,
      source: 'project-config',
    };
  }

  const foundAppJsons: AppJsonLocation[] = [];
  const visitedDirs = new Set<string>(); // Avoid infinite loops with symlinks if any

  function searchDir(currentDir: string) {
    if (visitedDirs.has(currentDir)) {
      return;
    }
    visitedDirs.add(currentDir);

    try {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.resolve(currentDir, entry.name);
        const relativePath = toDisplayPath(projectRoot, fullPath); // For logging/debugging

        if (entry.isDirectory()) {
          // Check if directory should be excluded
          if (excludeDirs.includes(entry.name)) {
            logger.trace(`Skipping excluded directory: ${relativePath}`);
            continue;
          }
          // Recurse into subdirectory
          searchDir(fullPath);
        } else if (entry.isFile() && entry.name === 'app.json') {
          logger.trace(`Found potential app.json: ${relativePath}`);
          try {
            const contentStr = fs.readFileSync(fullPath, 'utf-8');
            const content = parseJsonc(contentStr);
            if (invalidAppJsonField(content) === undefined) {
              logger.debug(`Found valid app.json at: ${relativePath}`);
              foundAppJsons.push({
                appJsonPath: fullPath, // Absolute path
                miniappRoot: path.dirname(fullPath), // Absolute path
              });
            } else {
              logger.trace(`Skipping invalid app.json (missing 'pages' array?): ${relativePath}`);
            }
          } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            logger.trace(`Error reading/parsing app.json at ${relativePath}: ${msg}`);
          }
        }
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      logger.warn(`读取目录 ${currentDir} 出错: ${msg}`);
    }
  }

  // Start search from project root
  searchDir(projectRoot);

  if (foundAppJsons.length === 1) {
    logger.info(`自动检测到入口文件: ${toDisplayPath(projectRoot, foundAppJsons[0].appJsonPath)}`);
    logger.info(
      `自动检测到小程序根目录: ${toDisplayPath(projectRoot, foundAppJsons[0].miniappRoot)}`,
    );
    return {
      status: 'found',
      location: foundAppJsons[0],
      source: 'scan',
    };
  } else if (foundAppJsons.length > 1) {
    logger.warn(
      `发现多个有效的 app.json 文件。无法自动检测配置。请指定 --miniapp-root 和 --entry-file。发现的位置:`,
    );
    foundAppJsons.forEach((f) => logger.warn(`  - ${toDisplayPath(projectRoot, f.appJsonPath)}`));
    return {
      status: 'ambiguous',
      candidates: foundAppJsons,
    };
  } else {
    logger.debug('No valid app.json found for auto-detection.');
    return {
      status: 'not-found',
    };
  }
}

/**
 * Searches for a valid app.json within a project directory to automatically determine
 * miniappRoot and appJsonPath.
 *
 * @param projectRoot The absolute path to the project's root directory.
 * @param excludeDirs Optional array of directory names to exclude from search.
 * @returns An object with absolute paths for appJsonPath and miniappRoot, 'ambiguous' if multiple found, or null if none found.
 */
export function findAppJsonConfig(
  projectRoot: string,
  excludeDirs: string[] = DEFAULT_EXCLUDE_DIRS,
): FindAppJsonResult {
  const details = detectAppJsonConfig(projectRoot, excludeDirs);
  if (details.status === 'found') {
    return details.location;
  }
  if (details.status === 'ambiguous') {
    return 'ambiguous';
  }
  return null;
}

/**
 * 在缺少有效 app.json 时诊断项目类型并生成有针对性的解决提示
 */
export function diagnoseMissingAppJson(
  projectRoot: string,
  detection?: AppJsonDetectionDetails,
): string {
  if (detection?.status === 'ambiguous') {
    const candidateList = detection.candidates
      .map((c) => toDisplayPath(projectRoot, c.appJsonPath))
      .join(', ');
    return `分析失败: 发现多个有效的 app.json 文件 (${candidateList})，无法自动确定唯一入口。请使用 --miniapp-root <目录> 或 --entry-file <路径> 显式指定。`;
  }

  const detectedBuildDir = COMMON_BUILD_OUTPUT_DIRS.find((relDir) =>
    readValidAppJsonAt(path.join(projectRoot, relDir, 'app.json')),
  );

  const isUniApp =
    (fs.existsSync(path.join(projectRoot, 'pages.json')) ||
      fs.existsSync(path.join(projectRoot, 'src/pages.json'))) &&
    (fs.existsSync(path.join(projectRoot, 'manifest.json')) ||
      fs.existsSync(path.join(projectRoot, 'src/manifest.json')));

  if (isUniApp) {
    if (detectedBuildDir) {
      return `分析失败: 检测到 uni-app 源码项目 (pages.json)，mp-lens 需要分析编译后的原生小程序产物 (包含 app.json)。检测到已编译产物目录 '${detectedBuildDir}'，请使用 -p ${detectedBuildDir} 或 --miniapp-root ${detectedBuildDir} 指定分析目录。`;
    }
    return '分析失败: 检测到 uni-app 源码项目 (pages.json)，但未找到有效的 app.json。mp-lens 需要分析编译后的原生小程序产物，请先构建微信小程序产物 (如 dist/build/mp-weixin)，然后通过 -p <编译产物目录> 或 --miniapp-root 指定。';
  }

  const isTaro =
    fs.existsSync(path.join(projectRoot, 'src/app.config.ts')) ||
    fs.existsSync(path.join(projectRoot, 'src/app.config.js')) ||
    fs.existsSync(path.join(projectRoot, 'src/app.config.mjs')) ||
    ((fs.existsSync(path.join(projectRoot, 'config/index.ts')) ||
      fs.existsSync(path.join(projectRoot, 'config/index.js'))) &&
      (fs.existsSync(path.join(projectRoot, 'src/app.tsx')) ||
        fs.existsSync(path.join(projectRoot, 'src/app.ts'))));

  if (isTaro) {
    if (detectedBuildDir) {
      return `分析失败: 检测到 Taro 源码项目，mp-lens 需要分析编译后的原生小程序产物 (包含 app.json)。检测到已编译产物目录 '${detectedBuildDir}'，请使用 -p ${detectedBuildDir} 或 --miniapp-root ${detectedBuildDir} 指定分析目录。`;
    }
    return '分析失败: 检测到 Taro 源码项目，但未找到有效的 app.json。mp-lens 需要分析编译后的原生小程序产物，请先执行微信小程序编译，然后通过 -p <编译产物目录> 或 --miniapp-root 指定。';
  }

  if (detectedBuildDir) {
    return `分析失败: 未在常规源码目录中找到有效的 app.json，但在编译产物目录 '${detectedBuildDir}' 中发现了 app.json。请使用 -p ${detectedBuildDir} 或 --miniapp-root ${detectedBuildDir} 指定该目录。`;
  }

  return '分析失败: 没有找到有效的 app.json 内容。请确保小程序项目根目录中存在包含 pages 字段的 app.json 文件，或使用 -p / --miniapp-root 指定小程序目录，或通过配置提供 appJsonContent。';
}
