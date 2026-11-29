import * as fs from 'fs';
import * as path from 'path';
import { ConfigFileOptions } from '../types/command-options';
import { logger } from './debug-logger';
import { HandledError } from './errors';
import { parseJsonc } from './jsonc';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function validateConfigObject(raw: unknown, filePath: string): ConfigFileOptions {
  if (!isPlainObject(raw)) {
    throw new HandledError(`配置文件必须导出一个对象 (${filePath})`);
  }

  if (raw.miniappRoot !== undefined && typeof raw.miniappRoot !== 'string') {
    throw new HandledError(`配置文件字段 'miniappRoot' 类型无效，应为 string (${filePath})`);
  }
  if (raw.appJsonPath !== undefined && typeof raw.appJsonPath !== 'string') {
    throw new HandledError(`配置文件字段 'appJsonPath' 类型无效，应为 string (${filePath})`);
  }
  if (raw.includeAssets !== undefined && typeof raw.includeAssets !== 'boolean') {
    throw new HandledError(`配置文件字段 'includeAssets' 类型无效，应为 boolean (${filePath})`);
  }
  if (raw.exclude !== undefined && !isStringArray(raw.exclude)) {
    throw new HandledError(`配置文件字段 'exclude' 类型无效，应为字符串数组 (${filePath})`);
  }
  if (raw.essentialFiles !== undefined && !isStringArray(raw.essentialFiles)) {
    throw new HandledError(`配置文件字段 'essentialFiles' 类型无效，应为字符串数组 (${filePath})`);
  }
  if (raw.appJsonContent !== undefined && !isPlainObject(raw.appJsonContent)) {
    throw new HandledError(`配置文件字段 'appJsonContent' 类型无效，应为对象 (${filePath})`);
  }
  if (raw.aliases !== undefined) {
    if (!isPlainObject(raw.aliases)) {
      throw new HandledError(`配置文件字段 'aliases' 类型无效，应为对象 (${filePath})`);
    }
    for (const aliasValue of Object.values(raw.aliases)) {
      if (typeof aliasValue !== 'string' && !isStringArray(aliasValue)) {
        throw new HandledError(
          `配置文件字段 'aliases' 的值类型无效，应为 string 或 string[] (${filePath})`,
        );
      }
    }
  }

  return raw as ConfigFileOptions;
}

/**
 * Loads the mp-lens specific configuration file (e.g., mp-lens.config.js).
 * It does NOT handle loading tsconfig.json or other project-specific config files.
 */
export class ConfigLoader {
  /**
   * 从指定路径加载配置文件
   * @param configPath 配置文件路径，如果未提供，将自动搜索
   * @param projectRoot 项目根目录
   * @returns 配置对象或null（仅当未指定路径且自动搜索未找到配置文件时）
   */
  static async loadConfig(
    configPath?: string,
    projectRoot: string = process.cwd(),
  ): Promise<ConfigFileOptions | null> {
    // 如果提供了具体的配置文件路径，未找到或加载失败时立即抛出 HandledError
    if (configPath) {
      const resolvedPath = path.resolve(projectRoot, configPath);
      if (!fs.existsSync(resolvedPath)) {
        throw new HandledError(`找不到指定的配置文件: ${resolvedPath}`);
      }
      return this.loadConfigFile(resolvedPath);
    }

    // 默认配置文件名称（支持多种格式）
    const possibleConfigs = ['mp-lens.config.js', 'mp-lens.config.ts', 'mp-lens.config.json'];

    // 从项目根目录查找配置文件
    for (const configName of possibleConfigs) {
      const fullPath = path.join(projectRoot, configName);
      if (fs.existsSync(fullPath)) {
        logger.info(`找到配置文件: ${fullPath}`);
        return this.loadConfigFile(fullPath);
      }
    }

    logger.info('未找到配置文件，将使用默认配置');
    return null;
  }

  /**
   * 根据文件类型加载配置文件
   * @param filePath 配置文件路径
   * @returns 配置对象
   */
  private static async loadConfigFile(filePath: string): Promise<ConfigFileOptions | null> {
    try {
      const ext = path.extname(filePath).toLowerCase();
      let loaded: unknown;

      // 处理不同类型的配置文件
      switch (ext) {
        case '.js':
          loaded = await this.loadJavaScriptConfig(filePath);
          break;
        case '.ts':
          loaded = await this.loadTypeScriptConfig(filePath);
          break;
        case '.json':
          loaded = this.loadJsonConfig(filePath);
          break;
        default:
          throw new HandledError(
            `不支持的配置文件格式: ${ext || '(无扩展名)'} (${filePath})，仅支持 .js、.ts、.json`,
          );
      }

      return validateConfigObject(loaded, filePath);
    } catch (error) {
      if (error instanceof HandledError) {
        throw error;
      }
      const msg = (error as Error).message;
      logger.error(`加载配置文件失败: ${msg}`);
      throw new HandledError(`加载配置文件失败 (${filePath}): ${msg}`);
    }
  }

  /**
   * 加载JSON格式的配置文件
   */
  private static loadJsonConfig(filePath: string): ConfigFileOptions | null {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      return parseJsonc<ConfigFileOptions>(content);
    } catch (error) {
      const msg = (error as Error).message;
      logger.error(`解析JSON配置文件失败: ${msg}`);
      throw new HandledError(`解析 JSON 配置文件失败 (${filePath}): ${msg}`);
    }
  }

  /**
   * 加载JavaScript格式的配置文件
   */
  private static async loadJavaScriptConfig(filePath: string): Promise<ConfigFileOptions | null> {
    try {
      // 删除可能的缓存，以确保获取最新的配置
      const absolutePath = path.resolve(filePath);
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      delete require.cache[absolutePath];

      // 动态导入JavaScript配置文件
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const config = require(absolutePath);

      // 如果配置导出为函数，则执行它
      if (typeof config === 'function') {
        return await config();
      }

      // 处理ES模块导出（有default属性）
      if (config && config.default) {
        if (typeof config.default === 'function') {
          return await config.default();
        }
        return config.default;
      }

      return config;
    } catch (error) {
      const msg = (error as Error).message;
      logger.error(`加载JavaScript配置文件失败: ${msg}`);
      throw new HandledError(`加载 JavaScript 配置文件失败 (${filePath}): ${msg}`);
    }
  }

  /**
   * 加载TypeScript格式的配置文件
   * 注意：需要项目中安装ts-node才能直接执行TypeScript文件
   */
  private static async loadTypeScriptConfig(filePath: string): Promise<ConfigFileOptions | null> {
    try {
      // 尝试注册ts-node
      try {
        // 直接引用ts-node模块
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const tsNode = require('ts-node');

        tsNode.register({
          transpileOnly: true,
          compilerOptions: {
            module: 'commonjs',
          },
        });
      } catch (e) {
        const tsNodeError = e as Error;
        logger.error(`加载TypeScript配置需要安装ts-node: ${tsNodeError.message}`);
        throw new HandledError(
          `加载 TypeScript 配置文件 (${filePath}) 需要安装 ts-node: ${tsNodeError.message}`,
        );
      }

      // 使用与JavaScript相同的加载逻辑
      return await this.loadJavaScriptConfig(filePath);
    } catch (error) {
      if (error instanceof HandledError) {
        throw error;
      }
      const msg = (error as Error).message;
      logger.error(`加载TypeScript配置文件失败: ${msg}`);
      throw new HandledError(`加载 TypeScript 配置文件失败 (${filePath}): ${msg}`);
    }
  }
}
