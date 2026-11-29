import { isTelemetryEnabled } from './config';
import { sanitizeErrorMeta, TelemetryEvent } from './events';
import { sendToPostHog } from './posthog';
import { getOrCreateUserId } from './user';

class TelemetryService {
  private enabled = false;
  private userId: string = '';

  init(options: { telemetry?: boolean | string }): void {
    this.enabled = isTelemetryEnabled(options.telemetry);
    this.userId = this.enabled ? getOrCreateUserId() : '';
  }

  capture(event: TelemetryEvent): void {
    if (!this.enabled) return;

    // Explicitly allow only the analytics fields we intend to send.
    const postHogProperties: Record<string, string | number> = {
      command: event.command,
      version: event.version,
      timestamp: Date.now(),
      userId: this.userId,
    };

    if (event.event === 'user-issue') {
      postHogProperties.issueType = event.issueType;
    } else if (event.event === 'error') {
      const safeMeta = sanitizeErrorMeta(event);
      if (safeMeta.errorName) {
        postHogProperties.errorName = safeMeta.errorName;
      }
      if (safeMeta.errorCode) {
        postHogProperties.errorCode = safeMeta.errorCode;
      }
      if (safeMeta.errorOrigin) {
        postHogProperties.errorOrigin = safeMeta.errorOrigin;
      }
    }

    try {
      sendToPostHog({
        event: event.event, // This is the event name like 'command' or 'error'
        distinctId: this.userId,
        properties: postHogProperties,
      });
    } catch (e) {
      // Log the error instead of failing silently
      console.error('Telemetry capture error:', e);
    }
  }
}

export const telemetry = new TelemetryService();
