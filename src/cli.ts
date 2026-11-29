#!/usr/bin/env node
import chalk from 'chalk';
import { Command, InvalidArgumentError } from 'commander';
import { clean } from './commands/clean';
import { cpd } from './commands/cpd';
import { diffBundle } from './commands/diffBundle';
import { graph } from './commands/graph';
import { lint } from './commands/lint';
import { purgewxss } from './commands/purgewxss';
import { extractSafeErrorMeta, inferIssueType, shutdownTelemetry, telemetry } from './telemetry';
import { CmdCleanOptions, CmdGraphOptions, GlobalCliOptions } from './types/command-options';
import { splitExcludePatterns } from './utils/cli-args';
import { logger, LogLevel } from './utils/debug-logger';
import { HandledError } from './utils/errors';
import { checkForUpdates } from './utils/version-check';
import { version } from './version';

const program = new Command();

const updateNoticePromise = checkForUpdates();
let updateNoticeHandled = false;

program.hook('postAction', async () => {
  if (updateNoticeHandled) {
    return;
  }
  updateNoticeHandled = true;
  try {
    const notice = await updateNoticePromise;
    if (notice) {
      console.log(notice);
    }
  } catch (error) {
    console.debug('版本提示输出失败：', error);
  }
});

// Helper to setup logger based on global options
function setupLogger(globalOptions: GlobalCliOptions & { verboseLevel?: number; trace?: boolean }) {
  // Configure logger verbosity
  if (globalOptions.trace) {
    logger.setLevel(LogLevel.TRACE);
  } else if ((globalOptions.verboseLevel ?? 0) > 0) {
    // Ensure level is within bounds
    const level = Math.max(0, Math.min(3, globalOptions.verboseLevel as number));
    logger.setLevel(level as LogLevel);
  } else if (globalOptions.verbose) {
    logger.setLevel(LogLevel.NORMAL); // or DEBUG? Let's use NORMAL
  } else {
    logger.setLevel(LogLevel.ESSENTIAL);
  }
  // Setting project root will happen within command handlers now
  // logger.setProjectRoot(resolvedProjectPath);
  logger.debug(`Logger level set to: ${logger.getLevel()}`);
}

// Centralized error handler for commands
function commandErrorHandler(errorMessage: string, errorStack?: string) {
  logger.error(errorMessage);
  if (errorStack) {
    logger.debug(errorStack);
  }
  logger.warn(
    chalk.yellow(
      '💡 如果您需要帮助，或怀疑这是一个程序缺陷，请前往 https://github.com/chess99/mp-lens/issues 提交issue。',
    ),
  );
  // 不再直接调用 process.exit(1)，而是抛出异常，让主流程自然结束
  process.exitCode = 1;
}

// Define the global options
program
  .version(version)
  .description('微信小程序依赖分析与清理工具')
  .option('-p, --project <path>', '指定项目的根目录', process.cwd())
  .option('-v, --verbose', '显示更详细的日志输出')
  .option(
    '--verbose-level <level>',
    '详细日志级别 (0=基本, 1=正常, 2=详细, 3=追踪)',
    (val: string) => parseInt(val, 10),
    0, // Default verboseLevel to 0
  )
  .option('--trace', '启用最详细的日志输出 (等同于 --verbose-level 3)')
  .option('--config <path>', '指定配置文件的路径')
  .option('--miniapp-root <path>', '指定小程序代码所在的子目录（相对于项目根目录）')
  .option('--entry-file <path>', '指定入口文件（相对于小程序根目录或项目根目录，默认为 app.json）')
  .option(
    '--exclude <pattern>',
    '排除某些文件/目录，支持逗号分隔或重复传入 (覆盖配置文件)',
    (value: string, previous: string[]) => (previous ?? []).concat(splitExcludePatterns(value)),
  )
  .option('--essential-files <files>', '指定视为必要的文件，用逗号分隔 (覆盖配置文件)')
  .option('--include-assets', '在分析和清理中包含图片等资源文件 (默认不包含)', false)
  .option(
    '--telemetry <boolean>',
    '是否启用遥测 (true 或 false，默认 true)',
    (value: string) => {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') return true;
      if (normalized === 'false') return false;
      throw new InvalidArgumentError('仅接受 true 或 false');
    },
    true,
  );

function withTelemetryAction<T>(
  commandName: string,
  action: (cliOptions: GlobalCliOptions, ...args: any[]) => Promise<T>,
) {
  return async (...args: any[]) => {
    const cliOptions = program.opts() as GlobalCliOptions;
    // 初始化遥测服务，并传入命令行选项
    telemetry.init({ telemetry: cliOptions.telemetry });
    telemetry.capture({
      event: 'command',
      command: commandName,
      version,
    });
    setupLogger(cliOptions);
    try {
      await action(cliOptions, ...args);
    } catch (error: unknown) {
      if (error instanceof HandledError) {
        // 上报用户遇到的预期问题
        telemetry.capture({
          event: 'user-issue',
          command: commandName,
          issueType: inferIssueType(error.message),
          version,
        });
      } else {
        // 上报系统错误
        telemetry.capture({
          event: 'error',
          command: commandName,
          version,
          ...extractSafeErrorMeta(error),
        });
      }
      const err = error as Error;
      commandErrorHandler(`Command failed: ${err.message}`, err.stack);
    } finally {
      await shutdownTelemetry();
    }
  };
}

function withOptionalProjectArg<TOptions>(
  handler: (cliOptions: GlobalCliOptions, cmdOptions: TOptions) => Promise<void>,
) {
  return async (
    cliOptions: GlobalCliOptions,
    positionalProject: string | undefined,
    cmdOptions: TOptions,
  ): Promise<void> => {
    if (positionalProject) {
      if (program.getOptionValueSource('project') === 'cli') {
        throw new HandledError(
          '不能同时指定 --project/-p 选项和位置路径参数，请只使用其中一种方式。',
        );
      }
      await handler({ ...cliOptions, project: positionalProject }, cmdOptions);
      return;
    }
    await handler(cliOptions, cmdOptions);
  };
}

// graph command
program
  .command('graph [project]')
  .description('生成依赖关系图的可视化文件')
  .option('-f, --format <format>', '输出格式 (html|json)', 'html')
  .option('-o, --output <file>', '保存图文件的路径')
  .action(withTelemetryAction('graph', withOptionalProjectArg<CmdGraphOptions>(graph)));

// clean command
program
  .command('clean [project]')
  .description('分析项目并删除未使用的文件。默认会先列出文件并提示确认。')
  .option('--write', '实际写入更改（删除文件）', false)
  .action(withTelemetryAction('clean', withOptionalProjectArg<CmdCleanOptions>(clean)));

// lint command
program
  .command('lint [path]')
  .description('分析小程序项目中组件声明与使用的一致性')
  .option('--fix', '自动修复JSON文件中"声明但未使用"的问题')
  .action(withTelemetryAction('lint', lint));

program
  .command('purgewxss [wxss-file-path]')
  .description(
    '分析 WXML/WXSS 并使用 PurgeCSS 移除未使用的 CSS。可指定 .wxss 文件或目录，未指定则处理整个项目。',
  )
  .option('--write', '实际写入对 WXSS 文件的更改。')
  .action(withTelemetryAction('purgewxss', purgewxss));

program
  .command('cpd')
  .description('检测小程序项目中的重复代码（基于 jscpd，自动识别 miniappRoot）')
  .option('--minLines <number>', '最小重复行数', parseInt)
  .option('--minTokens <number>', '最小重复 token 数', parseInt)
  .option('--reporters <string>', '报告输出格式（如 html,console）')
  .action(withTelemetryAction('cpd', cpd));

program
  .command('diff')
  .description('比较两个 Git 分支或提交之间的包大小差异')
  .option('--base <string>', '基准分支或提交 (默认自动检测仓库默认分支)')
  .option('--target <string>', '目标分支或提交 (默认为 HEAD)')
  .action(withTelemetryAction('diff', diffBundle));

// Parse arguments
program.parse(process.argv);
