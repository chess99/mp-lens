import { isCIEnvironment, isDoNotTrackEnabled } from '../../src/utils/env';

describe('env helpers', () => {
  it('detects CI environments cleanly', () => {
    expect(isCIEnvironment({})).toBe(false);
    expect(isCIEnvironment({ CI: '' })).toBe(false);
    expect(isCIEnvironment({ CI: 'false' })).toBe(false);
    expect(isCIEnvironment({ CI: '0' })).toBe(false);
    expect(isCIEnvironment({ CI: 'true' })).toBe(true);
    expect(isCIEnvironment({ GITHUB_ACTIONS: 'true' })).toBe(true);
    expect(isCIEnvironment({ JENKINS_URL: 'https://ci.example.com' })).toBe(true);
  });

  it('detects DO_NOT_TRACK flag', () => {
    expect(isDoNotTrackEnabled({})).toBe(false);
    expect(isDoNotTrackEnabled({ DO_NOT_TRACK: '0' })).toBe(false);
    expect(isDoNotTrackEnabled({ DO_NOT_TRACK: 'false' })).toBe(false);
    expect(isDoNotTrackEnabled({ DO_NOT_TRACK: '1' })).toBe(true);
    expect(isDoNotTrackEnabled({ DO_NOT_TRACK: 'true' })).toBe(true);
    expect(isDoNotTrackEnabled({ DO_NOT_TRACK: ' TRUE ' })).toBe(true);
  });
});
