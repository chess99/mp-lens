import { inferIssueType, telemetry, TelemetryEvent } from '../../src/telemetry';
import { sendToPostHog } from '../../src/telemetry/posthog';
import { getOrCreateUserId } from '../../src/telemetry/user';

jest.mock('../../src/telemetry/posthog', () => ({ sendToPostHog: jest.fn() }));
jest.mock('../../src/telemetry/user', () => ({
  getOrCreateUserId: jest.fn(() => 'test-user-id'),
}));

describe('Telemetry payload', () => {
  beforeEach(() => {
    delete process.env.MP_LENS_TELEMETRY_DISABLED;
    delete process.env.ANONYMIZED_TELEMETRY;
  });

  const base = { command: 'graph', version: '1.0.0' };
  const events: TelemetryEvent[] = [
    { ...base, event: 'command' },
    { ...base, event: 'error' },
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
      },
    });
  });

  it('does not create an ID or send when disabled', () => {
    telemetry.init({ telemetry: false });
    telemetry.capture(events[0]);
    expect(getOrCreateUserId).not.toHaveBeenCalled();
    expect(sendToPostHog).not.toHaveBeenCalled();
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
