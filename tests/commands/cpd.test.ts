import * as fs from 'fs';
import * as path from 'path';
import execa from 'execa';
import { cpd, resolveJscpdCommand } from '../../src/commands/cpd';
import { GlobalCliOptions } from '../../src/types/command-options';
import { HandledError } from '../../src/utils/errors';

jest.mock('execa', () => {
  const actual = jest.requireActual('execa');
  const mockFn = jest.fn((...args: any[]) => actual(...args));
  return {
    __esModule: true,
    default: mockFn,
  };
});

describe('cpd command', () => {
  const mockedExeca = execa as unknown as jest.Mock;
  const testProjectRoot = path.resolve(__dirname, '../../test-miniprogram');

  const baseCliOptions: GlobalCliOptions = {
    project: testProjectRoot,
    verbose: false,
    verboseLevel: 0,
  };

  beforeEach(() => {
    const actual = jest.requireActual('execa');
    mockedExeca.mockReset();
    mockedExeca.mockImplementation((...args: any[]) => actual(...args));
  });

  it('resolves bundled jscpd via process.execPath', () => {
    const resolved = resolveJscpdCommand(testProjectRoot);
    expect(resolved.command).toBe(process.execPath);
    expect(resolved.prefixArgs).toHaveLength(1);
    expect(resolved.prefixArgs[0]).toMatch(/jscpd/);
    expect(fs.existsSync(resolved.prefixArgs[0])).toBe(true);
    expect(resolved.displayName).toBe('jscpd (bundled)');
  });

  it('throws HandledError when execa reports ENOENT with exitCode undefined', async () => {
    mockedExeca.mockResolvedValueOnce({
      failed: true,
      exitCode: undefined,
      code: 'ENOENT',
      shortMessage: 'Command failed with ENOENT: jscpd',
    });

    await expect(cpd(baseCliOptions, { reporters: 'console' })).rejects.toThrow(HandledError);
  });

  it('includes shortMessage in Error when jscpd fails without stderr', async () => {
    mockedExeca.mockResolvedValueOnce({
      failed: true,
      exitCode: 1,
      shortMessage: 'Command failed with exit code 1: jscpd',
    });

    await expect(cpd(baseCliOptions, { reporters: 'console' })).rejects.toThrow(
      'Command failed with exit code 1: jscpd',
    );
  });

  it('executes bundled jscpd successfully on test-miniprogram', async () => {
    await expect(cpd(baseCliOptions, { reporters: 'console' })).resolves.toBeUndefined();
    expect(mockedExeca).toHaveBeenCalledWith(
      process.execPath,
      expect.arrayContaining([expect.stringContaining('jscpd'), '--reporters', 'console']),
      expect.objectContaining({ reject: false, stdio: 'inherit' }),
    );
  });
});
