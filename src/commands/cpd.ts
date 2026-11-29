import execa from 'execa';
import * as fs from 'fs';
import path from 'path';
import { CmdCpdOptions, GlobalCliOptions } from '../types/command-options';
import { initializeCommandContext } from '../utils/command-init';
import { logger } from '../utils/debug-logger';
import { HandledError } from '../utils/errors';

export interface ResolvedJscpdCommand {
  command: string;
  prefixArgs: string[];
  displayName: string;
}

/**
 * 解析可用的 jscpd 执行入口，优先使用 mp-lens 内置依赖的 jscpd
 */
export function resolveJscpdCommand(projectRoot: string = process.cwd()): ResolvedJscpdCommand {
  // 1. 优先解析 mp-lens 自身依赖中的 jscpd CLI 脚本（规避 exports 对 ./bin/jscpd 的限制）
  try {
    const jscpdEntry = require.resolve('jscpd');
    let currentDir = path.dirname(jscpdEntry);
    for (let i = 0; i < 4; i++) {
      const bundledBin = path.join(currentDir, 'bin', 'jscpd');
      if (fs.existsSync(bundledBin)) {
        return {
          command: process.execPath,
          prefixArgs: [bundledBin],
          displayName: 'jscpd (bundled)',
        };
      }
      const parentDir = path.dirname(currentDir);
      if (parentDir === currentDir) {
        break;
      }
      currentDir = parentDir;
    }
  } catch {
    // 忽略解析失败，继续回退检查本地或全局命令
  }

  // 2. 回退到项目或当前工作目录的 node_modules/.bin/jscpd
  const binName = process.platform === 'win32' ? 'jscpd.cmd' : 'jscpd';
  const candidateBins = [
    path.resolve(projectRoot, 'node_modules', '.bin', binName),
    path.resolve(process.cwd(), 'node_modules', '.bin', binName),
  ];
  for (const candidate of candidateBins) {
    if (fs.existsSync(candidate)) {
      return {
        command: candidate,
        prefixArgs: [],
        displayName: candidate,
      };
    }
  }

  // 3. 最终回退到 PATH 中的 jscpd
  return {
    command: 'jscpd',
    prefixArgs: [],
    displayName: 'jscpd',
  };
}

/**
 * mp-lens cpd 命令实现，自动调用 jscpd 检查重复代码（通过 execa 调用 CLI）
 */
export async function cpd(
  cliOptions: GlobalCliOptions,
  cmdOptions: CmdCpdOptions = {},
): Promise<void> {
  // 1. 初始化上下文，获取 miniappRoot、exclude
  const context = await initializeCommandContext(cliOptions);
  const miniappRoot = context.miniappRoot;
  const excludePatterns = context.excludePatterns;

  // 2. 组装 jscpd 参数
  const formats = ['markup', 'css', 'javascript', 'typescript'];
  const formatsExts = {
    markup: ['wxml', 'html'],
    css: ['wxss', 'less', 'css'],
    javascript: ['js', 'jsx', 'mjs', 'cjs', 'wxs'],
    typescript: ['ts', 'tsx'],
  };
  const ignore =
    excludePatterns.length > 0
      ? excludePatterns
      : [
          '**/node_modules/**',
          '**/dist/**',
          '**/build/**',
          '**/*.json',
          '**/*.md',
          '**/miniprogram_npm/**',
        ];
  const parsedReporters = (cmdOptions.reporters || 'html,console')
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);
  const reporters = parsedReporters.length > 0 ? parsedReporters : ['html', 'console'];
  const minLines = cmdOptions.minLines || 5;
  const minTokens = cmdOptions.minTokens || 50;

  logger.info(`Running jscpd (CLI) on ${miniappRoot} ...`);

  const resolved = resolveJscpdCommand(context.projectRoot);

  const args = [
    miniappRoot,
    '--format',
    formats.join(','),
    '--formats-exts',
    Object.entries(formatsExts)
      .map(([k, v]) => `${k}:${v.join(',')}`)
      .join(';'),
    '--ignore',
    ignore.join(','),
    '--reporters',
    reporters.join(','),
    '--min-lines',
    String(minLines),
    '--min-tokens',
    String(minTokens),
  ];

  try {
    const result = await execa(resolved.command, [...resolved.prefixArgs, ...args], {
      reject: false,
      stdio: 'inherit',
    });

    if (result.failed) {
      const { code: errorCode, shortMessage } = result as {
        code?: string;
        shortMessage?: string;
      };
      if (
        errorCode === 'ENOENT' ||
        result.exitCode === 127 ||
        (result.stderr && /not found|ENOENT/i.test(result.stderr))
      ) {
        throw new HandledError(
          `jscpd command ('${resolved.displayName}') not found. 请确保 jscpd 已全局安装或作为项目依赖安装。`,
        );
      }
      const detail =
        result.stderr ||
        shortMessage ||
        (result.exitCode !== undefined
          ? `Process failed with exit code ${result.exitCode}`
          : 'Process failed unexpectedly');
      throw new Error(`jscpd 执行失败 (command: ${resolved.displayName}): ${detail}`);
    }
  } catch (error) {
    if (error instanceof HandledError || error instanceof Error) {
      throw error;
    }
    throw new Error(`运行 jscpd 时发生未知错误: ${error}`);
  }
}
