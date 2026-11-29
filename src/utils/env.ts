export const CI_ENV_VARS = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'CIRCLECI',
  'TRAVIS',
  'JENKINS_URL',
  'BUILDKITE',
  'TF_BUILD',
] as const;

/**
 * 判断当前是否处于 CI 环境中
 */
export function isCIEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return CI_ENV_VARS.some((key) => {
    const raw = env[key];
    if (typeof raw !== 'string') {
      return false;
    }
    const normalized = raw.trim().toLowerCase();
    return normalized !== '' && normalized !== 'false' && normalized !== '0';
  });
}

/**
 * 判断是否启用了通用 DO_NOT_TRACK 环境变量
 */
export function isDoNotTrackEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.DO_NOT_TRACK;
  if (typeof raw !== 'string') {
    return false;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}
