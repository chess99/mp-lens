import { isTelemetryEnabled } from './config';
import { TelemetryEvent } from './events';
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
      if (event.errorName) {
        postHogProperties.errorName = event.errorName;
      }
      if (event.errorCode) {
        postHogProperties.errorCode = event.errorCode;
      }
      if (event.errorOrigin) {
        postHogProperties.errorOrigin = event.errorOrigin;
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
