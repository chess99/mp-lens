import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import inquirer from 'inquirer';
import { clean } from '../../src/commands/clean';
import { GlobalCliOptions } from '../../src/types/command-options';
import { logger } from '../../src/utils/debug-logger';

jest.mock('inquirer', () => ({
  __esModule: true,
  default: {
    prompt: jest.fn(),
  },
}));

function createTempMiniapp(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-lens-clean-'));
  fs.writeFileSync(path.join(root, 'app.json'), JSON.stringify({ pages: ['pages/index/index'] }));
  fs.writeFileSync(path.join(root, 'app.js'), 'App({});');
  fs.mkdirSync(path.join(root, 'pages/index'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pages/index/index.json'), '{}');
  fs.writeFileSync(path.join(root, 'pages/index/index.wxml'), '<view>ok</view>');
  fs.writeFileSync(path.join(root, 'pages/index/index.js'), 'Page({});');
  fs.writeFileSync(path.join(root, 'unused.js'), 'module.exports = 1;');
  return root;
}

describe('clean command', () => {
  const mockedPrompt = inquirer.prompt as unknown as jest.Mock;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = createTempMiniapp();
    mockedPrompt.mockReset();
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  const cliOptions = (): GlobalCliOptions => ({
    project: tempRoot,
    miniappRoot: '.',
    verbose: false,
    verboseLevel: 0,
  });

  it('exits gracefully without throwing when user cancels prompt with SIGINT', async () => {
    const exitPromptErr = new Error('User force closed the prompt with SIGINT');
    exitPromptErr.name = 'ExitPromptError';
    mockedPrompt.mockRejectedValueOnce(exitPromptErr);
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation();
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation();

    await expect(clean(cliOptions(), { write: false })).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(tempRoot, 'unused.js'))).toBe(true);
    expect(infoSpy).toHaveBeenCalledWith('操作已取消。');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('cancels cleanly when user declines confirmation', async () => {
    mockedPrompt.mockResolvedValueOnce({ proceedConfirm: false });
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation();

    await expect(clean(cliOptions(), { write: false })).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(tempRoot, 'unused.js'))).toBe(true);
    expect(infoSpy).toHaveBeenCalledWith('操作已取消。');
  });

  it('deletes unused files without prompting when --write is set', async () => {
    await expect(clean(cliOptions(), { write: true })).resolves.toBeUndefined();

    expect(mockedPrompt).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(tempRoot, 'unused.js'))).toBe(false);
  });
});
