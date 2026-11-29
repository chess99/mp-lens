import * as fs from 'fs';
import * as path from 'path';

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

const SAFE_ERROR_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const SAFE_ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{0,31}$/;
const SAFE_ERROR_ORIGIN_RE = /^(?!.*\.\.)[a-zA-Z0-9/_.-]+\.(?:js|ts|tsx):\d+$/;

function getPackageRootCandidates(): string[] {
  const candidates = new Set<string>();
  const resolved = path.resolve(__dirname, '../..');
  candidates.add(resolved.replace(/\\/g, '/').toLowerCase());
  try {
    candidates.add(fs.realpathSync(resolved).replace(/\\/g, '/').toLowerCase());
  } catch {
    // Ignore realpath failure
  }
  return Array.from(candidates);
}

/**
 * 从意外错误中提取严格无 PII 的诊断元信息（仅错误类型、系统错误码和 mp-lens 内部相对位置）
 */
export function extractSafeErrorMeta(
  error: unknown,
): Pick<ErrorEvent, 'errorName' | 'errorCode' | 'errorOrigin'> {
  const meta: Pick<ErrorEvent, 'errorName' | 'errorCode' | 'errorOrigin'> = {};
  if (!(error instanceof Error)) {
    return meta;
  }

  if (typeof error.name === 'string' && SAFE_ERROR_NAME_RE.test(error.name)) {
    meta.errorName = error.name;
  }

  const rawCode = (error as { code?: unknown }).code;
  if (typeof rawCode === 'string' && SAFE_ERROR_CODE_RE.test(rawCode)) {
    meta.errorCode = rawCode;
  }

  if (typeof error.stack === 'string') {
    const pkgRoots = getPackageRootCandidates();
    for (const rawLine of error.stack.split(/\r?\n/)) {
      const normalizedLine = rawLine.replace(/\\/g, '/');
      const lowerLine = normalizedLine.toLowerCase();

      for (const pkgRoot of pkgRoots) {
        let matchedPrefix: string | null = null;
        if (lowerLine.includes(`${pkgRoot}/dist/`)) {
          matchedPrefix = `${pkgRoot}/dist/`;
        } else if (lowerLine.includes(`${pkgRoot}/src/`)) {
          matchedPrefix = `${pkgRoot}/src/`;
        }
        if (!matchedPrefix) {
          continue;
        }

        const idx = lowerLine.indexOf(matchedPrefix);
        const relAfterDir = normalizedLine.slice(idx + matchedPrefix.length);
        const match = relAfterDir.match(/^([a-zA-Z0-9/_.-]+\.(?:js|ts|tsx):\d+)/);
        if (match && SAFE_ERROR_ORIGIN_RE.test(match[1])) {
          meta.errorOrigin = match[1];
          return meta;
        }
      }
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
