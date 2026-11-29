import * as path from 'path';
import {
  extractSafeErrorMeta,
  inferIssueType,
  telemetry,
  TelemetryEvent,
} from '../../src/telemetry';
import { isTelemetryEnabled } from '../../src/telemetry/config';
import { sendToPostHog } from '../../src/telemetry/posthog';
import { getOrCreateUserId } from '../../src/telemetry/user';
import { CI_ENV_VARS } from '../../src/utils/env';

jest.mock('../../src/telemetry/posthog', () => ({ sendToPostHog: jest.fn() }));
jest.mock('../../src/telemetry/user', () => ({
  getOrCreateUserId: jest.fn(() => 'test-user-id'),
}));

const ENV_KEYS = [
  ...CI_ENV_VARS,
  'DO_NOT_TRACK',
  'MP_LENS_TELEMETRY_DISABLED',
  'ANONYMIZED_TELEMETRY',
];

describe('Telemetry payload', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  const base = { command: 'graph', version: '1.0.0' };
  const events: TelemetryEvent[] = [
    { ...base, event: 'command' },
    { ...base, event: 'error', errorName: 'TypeError', errorCode: 'ENOENT', errorOrigin: 'cli.ts:10' },
    { ...base, event: 'user-issue', issueType: 'file-not-found' },
  ];

  it.each(events)('only forwards allowed properties for $event', (event) => {
    telemetry.init({ telemetry: true });
    // Extra keys can still reach the runtime boundary (e.g. via object spreads).
    const eventWithPrivateData = {
      ...event,
      args: ['--project', '/synthetic/private'],
      issueMessage: 'private issue text',
      errorMessage: 'private error text',
      stack: 'private error stack',
      properties: { context: 'private data' },
    };
    telemetry.capture(eventWithPrivateData);

    expect(sendToPostHog).toHaveBeenCalledWith({
      event: event.event,
      distinctId: 'test-user-id',
      properties: {
        ...base,
        timestamp: expect.any(Number),
        userId: 'test-user-id',
        ...(event.event === 'user-issue' ? { issueType: 'file-not-found' } : {}),
        ...(event.event === 'error'
          ? { errorName: 'TypeError', errorCode: 'ENOENT', errorOrigin: 'cli.ts:10' }
          : {}),
      },
    });
  });

  it('does not create an ID or send when disabled', () => {
    telemetry.init({ telemetry: false });
    telemetry.capture(events[0]);
    expect(getOrCreateUserId).not.toHaveBeenCalled();
    expect(sendToPostHog).not.toHaveBeenCalled();
  });

  describe('isTelemetryEnabled', () => {
    it('disables telemetry for boolean false and string opt-out values', () => {
      expect(isTelemetryEnabled(false)).toBe(false);
      expect(isTelemetryEnabled('false')).toBe(false);
      expect(isTelemetryEnabled('FALSE')).toBe(false);
      expect(isTelemetryEnabled('0')).toBe(false);
      expect(isTelemetryEnabled('no')).toBe(false);
      expect(isTelemetryEnabled(true)).toBe(true);
    });

    it('disables telemetry when DO_NOT_TRACK or CI env vars are set', () => {
      process.env.DO_NOT_TRACK = '1';
      expect(isTelemetryEnabled(true)).toBe(false);
      delete process.env.DO_NOT_TRACK;

      process.env.CI = 'true';
      expect(isTelemetryEnabled(true)).toBe(false);
      delete process.env.CI;

      process.env.GITHUB_ACTIONS = 'true';
      expect(isTelemetryEnabled(true)).toBe(false);
      delete process.env.GITHUB_ACTIONS;

      process.env.CI = 'false';
      expect(isTelemetryEnabled(true)).toBe(true);
    });
  });

  describe('extractSafeErrorMeta', () => {
    it('extracts errorName, errorCode, and internal errorOrigin without leaking user paths', () => {
      const internalFile = path.resolve(__dirname, '../../src/commands/cpd.ts');
      const err = new TypeError('Failed on /Users/alice/secret-project/app.json') as TypeError & {
        code?: string;
      };
      err.code = 'ENOENT';
      err.stack = [
        'TypeError: Failed on /Users/alice/secret-project/app.json',
        '    at Object.<anonymous> (/Users/alice/secret-project/index.js:10:5)',
        `    at cpd (${internalFile}:84:15)`,
      ].join('\n');

      const meta = extractSafeErrorMeta(err);
      expect(meta).toEqual({
        errorName: 'TypeError',
        errorCode: 'ENOENT',
        errorOrigin: 'commands/cpd.ts:84',
      });
      expect(JSON.stringify(meta)).not.toContain('alice');
      expect(JSON.stringify(meta)).not.toContain('secret-project');
    });

    it('omits errorOrigin when stack only contains external paths', () => {
      const err = new Error('Private /Users/bob/app failure');
      err.stack = 'Error: Private /Users/bob/app failure\n    at fn (/Users/bob/app/main.js:12:3)';
      const meta = extractSafeErrorMeta(err);
      expect(meta).toEqual({ errorName: 'Error' });
      expect(JSON.stringify(meta)).not.toContain('bob');
    });

    it('maps custom error names to UnknownError, drops unknown codes, and ignores non-frame header lines', () => {
      class MySecretCompanyError extends Error {
        code = 'ACME_SECRET';
        constructor(message: string) {
          super(message);
          this.name = 'MySecretCompanyError';
        }
      }
      const pkgCliPath = path.resolve(__dirname, '../../src/cli.ts');
      const err = new MySecretCompanyError(`Bad input at ${pkgCliPath}:1`);
      err.stack = [
        `MySecretCompanyError: Bad input at ${pkgCliPath}:1`,
        '    at userFn (/Users/secret/app.js:99:1)',
      ].join('\n');

      const meta = extractSafeErrorMeta(err);
      expect(meta).toEqual({ errorName: 'UnknownError' });
      expect(meta.errorCode).toBeUndefined();
      expect(meta.errorOrigin).toBeUndefined();
    });

    it('enforces closed-set allowlists at telemetry.capture service boundary', () => {
      telemetry.init({ telemetry: true });
      telemetry.capture({
        event: 'error',
        command: 'clean',
        version: '0.2.1',
        errorName: 'SecretCompanyError',
        errorCode: 'INTERNAL_SECRET_CODE',
        errorOrigin: 'nonexistent/secret-file.js:42',
      });

      expect(sendToPostHog).toHaveBeenCalledWith({
        event: 'error',
        distinctId: 'test-user-id',
        properties: {
          command: 'clean',
          version: '0.2.1',
          timestamp: expect.any(Number),
          userId: 'test-user-id',
          errorName: 'UnknownError',
        },
      });
    });

    it('ignores a frame-shaped line inside the actual V8 error message', () => {
      const pkgCliPath = path.resolve(__dirname, '../../src/cli.ts');
      const err = new Error(`Input error\n    at copiedFrame (${pkgCliPath}:1:5)`);
      expect(extractSafeErrorMeta(err)).toEqual({ errorName: 'Error' });
    });

    it('drops even a known module when its real path is outside the package', () => {
      const fs = jest.requireActual<typeof import('fs')>('fs');
      const realpath = fs.realpathSync;
      const cliPath = realpath(path.resolve(__dirname, '../../src/cli.ts'));
      const spy = jest.spyOn(fs, 'realpathSync').mockImplementation((file, options) => {
        return file === cliPath ? path.resolve(cliPath, '../../outside.ts') : realpath(file, options);
      });
      try {
        telemetry.init({ telemetry: true });
        telemetry.capture({
          event: 'error',
          command: 'clean',
          version: '0.2.1',
          errorOrigin: 'cli.ts:1',
        });
        expect(sendToPostHog).toHaveBeenCalledWith(
          expect.objectContaining({
            properties: expect.not.objectContaining({ errorOrigin: expect.any(String) }),
          }),
        );
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('Issue Type Inference', () => {
    it('should infer file-not-found issue type', () => {
      const messages = [
        'WXSS 文件未找到: /path/file.wxss',
        '目标路径未找到: /nonexistent/path',
        'File not found',
        '文件不存在',
      ];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('file-not-found');
      });
    });

    it('should infer invalid-file-type issue type', () => {
      const messages = [
        '输入文件不是 .wxss 文件: test.js',
        '不支持的文件类型: .js',
        'Unsupported file type',
        '文件类型错误',
      ];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('invalid-file-type');
      });
    });

    it('should infer invalid-format issue type', () => {
      const messages = ['不支持的输出格式: xml', 'Invalid format specified', '格式错误'];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('invalid-format');
      });
    });

    it('should infer config-error issue type', () => {
      const messages = [
        '配置文件错误',
        'Configuration error',
        'Invalid configuration',
        '配置不正确',
      ];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('config-error');
      });
    });

    it('should infer ambiguous-config issue type', () => {
      const messages = ['发现多个有效的 app.json 文件', 'Ambiguous entry file'];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('ambiguous-config');
      });
    });

    it('should infer git-error issue type', () => {
      const messages = [
        '切换分支失败: main',
        '当前目录不是一个 Git 仓库',
        '工作区不干净，请先提交或暂存更改',
      ];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('git-error');
      });
    });

    it('should infer permission-error issue type', () => {
      const messages = ['权限不足', 'Permission denied', 'Access denied', '没有权限'];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('permission-error');
      });
    });

    it('should default to other for unrecognized messages', () => {
      const messages = ['Some random error message', '未知错误', 'Random issue'];

      messages.forEach((message) => {
        expect(inferIssueType(message)).toBe('other');
      });
    });
  });
});
