import * as fs from 'fs';
import * as path from 'path';
import { isPathWithinRoot } from '../utils/path-containment';

interface TelemetryBaseEvent {
  command: string;
  version: string;
}

export interface CommandEvent extends TelemetryBaseEvent {
  event: 'command';
}

export interface ErrorEvent extends TelemetryBaseEvent {
  event: 'error';
  errorName?: string;
  errorCode?: string;
  errorOrigin?: string;
}

export type IssueType =
  | 'file-not-found'
  | 'invalid-format'
  | 'invalid-file-type'
  | 'config-error'
  | 'ambiguous-config'
  | 'dependency-missing'
  | 'permission-error'
  | 'git-error'
  | 'other';

export interface UserIssueEvent extends TelemetryBaseEvent {
  event: 'user-issue';
  issueType: IssueType;
}

export type TelemetryEvent = CommandEvent | ErrorEvent | UserIssueEvent;

const ALLOWED_ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'URIError',
  'EvalError',
  'AggregateError',
  'AbortError',
  'TimeoutError',
  'AssertionError',
  'SystemError',
  'ExitPromptError',
  'AbortPromptError',
  'HandledError',
  'UnknownError',
]);

const ALLOWED_ERROR_CODES = new Set([
  'ENOENT',
  'EACCES',
  'EPERM',
  'EISDIR',
  'ENOTDIR',
  'EEXIST',
  'EBUSY',
  'EMFILE',
  'ENFILE',
  'ENOSPC',
  'EINVAL',
  'ELOOP',
  'ENAMETOOLONG',
  'ENOTEMPTY',
  'EXDEV',
  'EROFS',
  'EPIPE',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'ERR_INVALID_ARG_TYPE',
  'ERR_INVALID_ARG_VALUE',
  'ERR_MISSING_ARGS',
  'ERR_MODULE_NOT_FOUND',
  'ERR_PACKAGE_PATH_NOT_EXPORTED',
  'ERR_FS_EISDIR',
  'ERR_OUT_OF_RANGE',
  'ERR_ASSERTION',
]);

const ORIGIN_MODULES = new Set([
  'cli',
  'commands/clean',
  'commands/cpd',
  'commands/diffBundle',
  'commands/graph/index',
  'commands/graph/html-renderer',
  'commands/lint/index',
  'commands/lint/component-linter',
  'commands/purgewxss/index',
  'commands/purgewxss/analyzeWxmlForPurge',
  'analyzer/analyzer',
  'analyzer/project-structure-builder',
  'analyzer/dependency-graph',
  'parser/file-parser',
  'parser/javascript-parser',
  'parser/wxml-parser',
  'parser/wxss-parser',
  'utils/command-init',
  'utils/config-loader',
  'utils/fs-finder',
  'utils/git-helper',
  'utils/path-resolver',
]);
const MODULE_ROOT = path.dirname(__dirname);
const MODULE_EXTENSION = path.extname(__filename);
const STACK_FRAME = /^ {4}at (?:.+? \((.+):(\d+):\d+\)|(?:async )?(.+):(\d+):\d+)$/;

function isKnownOrigin(relativeFile: string, line: string): boolean {
  if (
    !relativeFile.endsWith(MODULE_EXTENSION) ||
    !ORIGIN_MODULES.has(relativeFile.slice(0, -MODULE_EXTENSION.length)) ||
    !/^[1-9]\d{0,7}$/.test(line)
  ) {
    return false;
  }

  try {
    const candidate = path.join(fs.realpathSync(MODULE_ROOT), relativeFile);
    return fs.realpathSync(candidate) === candidate && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/**
 * 在转发遥测事件前按白名单校验错误诊断元信息
 */
export function sanitizeErrorMeta(
  meta: Pick<ErrorEvent, 'errorName' | 'errorCode' | 'errorOrigin'>,
): Pick<ErrorEvent, 'errorName' | 'errorCode' | 'errorOrigin'> {
  const sanitized: Pick<ErrorEvent, 'errorName' | 'errorCode' | 'errorOrigin'> = {};

  if (typeof meta.errorName === 'string' && meta.errorName.length > 0) {
    sanitized.errorName = ALLOWED_ERROR_NAMES.has(meta.errorName) ? meta.errorName : 'UnknownError';
  }
  if (typeof meta.errorCode === 'string' && ALLOWED_ERROR_CODES.has(meta.errorCode)) {
    sanitized.errorCode = meta.errorCode;
  }
  if (typeof meta.errorOrigin === 'string') {
    const [file, line, extra] = meta.errorOrigin.split(':');
    if (line && extra === undefined && isKnownOrigin(file, line)) {
      sanitized.errorOrigin = meta.errorOrigin;
    }
  }

  return sanitized;
}

/**
 * 从意外错误中提取严格无 PII 的诊断元信息（仅白名单错误类型、系统错误码和 mp-lens 包内真实文件位置）
 */
export function extractSafeErrorMeta(
  error: unknown,
): Pick<ErrorEvent, 'errorName' | 'errorCode' | 'errorOrigin'> {
  const meta: Pick<ErrorEvent, 'errorName' | 'errorCode' | 'errorOrigin'> = {};
  if (!(error instanceof Error)) {
    return meta;
  }

  if (typeof error.name === 'string' && error.name.length > 0) {
    meta.errorName = ALLOWED_ERROR_NAMES.has(error.name) ? error.name : 'UnknownError';
  }

  const rawCode = (error as { code?: unknown }).code;
  if (typeof rawCode === 'string' && ALLOWED_ERROR_CODES.has(rawCode)) {
    meta.errorCode = rawCode;
  }

  // V8 在真实栈帧前输出完整的错误名称和消息，消息本身可以包含换行。
  const header = `${Error.prototype.toString.call(error)}\n`;
  const stack = error.stack;
  if (typeof stack !== 'string' || !stack.startsWith(header)) {
    return meta;
  }

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(MODULE_ROOT);
  } catch {
    return meta;
  }
  for (const frame of stack.slice(header.length).split(/\r?\n/)) {
    const match = frame.match(STACK_FRAME);
    if (!match) {
      continue;
    }
    const file = match[1] || match[3];
    const line = match[2] || match[4];
    const root = isPathWithinRoot(MODULE_ROOT, file) ? MODULE_ROOT : realRoot;
    if (!path.isAbsolute(file) || !isPathWithinRoot(root, file)) {
      continue;
    }
    const relativeFile = path.relative(root, file).split(path.sep).join('/');
    if (isKnownOrigin(relativeFile, line)) {
      meta.errorOrigin = `${relativeFile}:${line}`;
      break;
    }
  }

  return meta;
}

/**
 * 从 HandledError 的错误信息中推断问题类型
 * 这有助于在 PostHog 中进行分类分析
 */
export function inferIssueType(errorMessage: string): IssueType {
  const message = errorMessage.toLowerCase();

  // 多入口冲突
  if (message.includes('多个有效的 app.json') || message.includes('ambiguous')) {
    return 'ambiguous-config';
  }

  // Git 仓库/分支操作问题
  if (
    message.includes('git') ||
    message.includes('分支') ||
    message.includes('工作区') ||
    message.includes('checkout')
  ) {
    return 'git-error';
  }

  // 文件/目录不存在
  if (
    message.includes('does not exist') ||
    message.includes('未找到') ||
    message.includes('not found') ||
    message.includes('找不到') ||
    message.includes('文件不存在')
  ) {
    return 'file-not-found';
  }

  // 输出格式错误
  if (
    message.includes('不支持的输出格式') ||
    message.includes('invalid format specified') ||
    message.includes('格式错误')
  ) {
    return 'invalid-format';
  }

  // 文件格式/类型错误
  if (
    message.includes('不支持的文件类型') ||
    message.includes('unsupported file type') ||
    message.includes('不是一个文件') ||
    message.includes('不是 .') ||
    message.includes('文件类型错误')
  ) {
    return 'invalid-file-type';
  }

  // 配置文件问题
  if (
    message.includes('app.json') ||
    message.includes('配置') ||
    message.includes('config') ||
    message.includes('failed to process') ||
    message.includes('配置文件错误') ||
    message.includes('configuration error') ||
    message.includes('invalid configuration') ||
    message.includes('配置不正确')
  ) {
    return 'config-error';
  }

  // 命令依赖问题
  if (
    (message.includes('command') && message.includes('not found')) ||
    message.includes('jscpd') ||
    message.includes('请确保') ||
    message.includes('已安装')
  ) {
    return 'dependency-missing';
  }

  // 权限问题
  if (
    message.includes('permission') ||
    message.includes('权限') ||
    message.includes('access denied') ||
    message.includes('权限不足') ||
    message.includes('没有权限')
  ) {
    return 'permission-error';
  }

  // 默认分类
  return 'other';
}
