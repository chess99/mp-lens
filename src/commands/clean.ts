import chalk from 'chalk';
import * as fs from 'fs';
import inquirer from 'inquirer';
import * as path from 'path';
import { analyzeProject } from '../analyzer/analyzer';
import { CmdCleanOptions, GlobalCliOptions } from '../types/command-options';
import { initializeCommandContext } from '../utils/command-init';
import { logger } from '../utils/debug-logger';
import { HandledError } from '../utils/errors';
import { isPathWithinRoot } from '../utils/path-containment';

function isPromptCancelledError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'ExitPromptError' || error.name === 'AbortPromptError')
  );
}

/**
 * Cleans unused files: lists, prompts for deletion, or writes changes directly.
 */
export async function clean(
  cliOptions: GlobalCliOptions,
  cmdOptions: CmdCleanOptions,
): Promise<void> {
  const context = await initializeCommandContext(cliOptions);
  const { projectRoot, miniappRoot } = context;
  if (!fs.statSync(miniappRoot, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HandledError(`小程序目录不存在: ${miniappRoot}`);
  }
  const realMiniappRoot = fs.realpathSync(miniappRoot);
  if (!isPathWithinRoot(fs.realpathSync(projectRoot), realMiniappRoot)) {
    throw new HandledError('小程序目录位于项目外部，请用 -p 指定小程序项目目录。');
  }

  const writeDirectly = cmdOptions.write ?? false;

  if (writeDirectly) logger.info(chalk.yellow('⚠️ 写入模式: 将直接删除未使用文件'));
  else logger.info('🧹 开始清理未使用文件 (变更前会提示确认)...');

  try {
    logger.info('正在分析项目以查找未使用文件...');
    const { unusedFiles } = await analyzeProject(projectRoot, context);

    if (unusedFiles.length === 0) {
      logger.info('✨ 未找到未使用文件。');
      return;
    }

    // Log files found
    logger.info(chalk.yellow(`发现 ${unusedFiles.length} 个未使用文件:`));
    unusedFiles.forEach((file) => {
      const relativePath = path.relative(projectRoot, file);
      // Adjust log prefix based on mode
      const prefix = writeDirectly ? chalk.red('[将删除]') : chalk.yellow('[待确认删除]');
      logger.info(`  ${prefix} ${relativePath}`);
    });
    console.log(); // Add spacing

    // Confirmation before action (only if not writeDirectly)
    let proceed = writeDirectly;
    if (!proceed) {
      // Prompt only if not in direct write mode
      try {
        const answers = await inquirer.prompt([
          {
            type: 'confirm',
            name: 'proceedConfirm',
            message: `是否删除这 ${unusedFiles.length} 个文件?`,
            default: false,
          },
        ]);
        proceed = answers.proceedConfirm;
      } catch (promptError) {
        if (isPromptCancelledError(promptError)) {
          logger.info('操作已取消。');
          return;
        }
        throw promptError;
      }
    }

    if (!proceed) {
      logger.info('操作已取消。');
      return;
    }

    // Perform deletion if confirmed or if writeDirectly was true
    logger.info(`正在删除 ${unusedFiles.length} 个文件...`);
    let processedCount = 0;
    let errorCount = 0;

    for (const file of unusedFiles) {
      try {
        const relativePath = path.relative(projectRoot, file);
        if (!isPathWithinRoot(realMiniappRoot, fs.realpathSync(path.dirname(file)))) {
          throw new HandledError('文件所在目录已移出小程序目录');
        }
        fs.unlinkSync(file);
        logger.debug(`已删除: ${relativePath}`);
        processedCount++;
      } catch (err) {
        logger.error(`处理文件 ${file} 失败: ${(err as Error).message}`);
        errorCount++;
      }
    }

    // Final summary
    logger.info(chalk.green(`✅ 成功删除 ${processedCount} 个文件。`));
    if (errorCount > 0) {
      logger.error(chalk.red(` 处理 ${errorCount} 个文件时遇到错误。`));
    }
  } catch (error) {
    logger.error(`清理失败: ${(error as Error).message}`);
    const stack = (error as Error).stack;
    if (stack) {
      logger.debug(stack);
    }
    throw error; // Re-throw for CLI handler
  }
}
