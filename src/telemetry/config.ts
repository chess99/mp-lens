import { isCIEnvironment, isDoNotTrackEnabled } from '../utils/env';

/**
 * 判断是否启用遥测
 * 默认启用，除非
 * 1. 函数入参 `enabled` 为 `false` 或字符串 `'false'` / `'0'` / `'no'`
 * 2. 环境变量 `MP_LENS_TELEMETRY_DISABLED` 设置为 `true`
 * 3. 环境变量 `ANONYMIZED_TELEMETRY` 设置为 `false`
 * 4. 环境变量 `DO_NOT_TRACK` 设置为 `1` 或 `true`
 * 5. 当前处于 CI 环境中
 * @param enabled 来自命令行或配置的开关
 */
export function isTelemetryEnabled(enabled?: boolean | string): boolean {
  if (enabled === false) {
    return false;
  }
  if (typeof enabled === 'string') {
    const normalized = enabled.trim().toLowerCase();
    if (normalized === 'false' || normalized === '0' || normalized === 'no') {
      return false;
    }
  }
  const disabledByEnv = process.env.MP_LENS_TELEMETRY_DISABLED;
  if (typeof disabledByEnv === 'string' && disabledByEnv.trim().toLowerCase() === 'true') {
    return false;
  }
  const env = process.env.ANONYMIZED_TELEMETRY;
  if (typeof env === 'string' && env.trim().toLowerCase() === 'false') {
    return false;
  }
  if (isDoNotTrackEnabled()) {
    return false;
  }
  if (isCIEnvironment()) {
    return false;
  }
  return true;
}
