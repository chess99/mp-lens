import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import inquirer from 'inquirer';
import { clean } from '../../src/commands/clean';
import { GlobalCliOptions } from '../../src/types/command-options';
import { logger } from '../../src/utils/debug-logger';
import { HandledError } from '../../src/utils/errors';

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

  it('never lists or deletes source or sibling build files outside miniappRoot', async () => {
    const multiAppRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-lens-clean-scope-'));
    try {
      fs.writeFileSync(
        path.join(multiAppRoot, 'project.config.json'),
        JSON.stringify({ miniprogramRoot: 'dist/build/mp-weixin' }),
      );
      fs.mkdirSync(path.join(multiAppRoot, 'src/pages'), { recursive: true });
      fs.writeFileSync(path.join(multiAppRoot, 'src/pages/home.ts'), 'export const x = 1;');
      fs.mkdirSync(path.join(multiAppRoot, 'dist/build/h5'), { recursive: true });
      fs.writeFileSync(path.join(multiAppRoot, 'dist/build/h5/app.js'), 'console.log("h5");');

      const mpRoot = path.join(multiAppRoot, 'dist/build/mp-weixin');
      fs.mkdirSync(path.join(mpRoot, 'pages/index'), { recursive: true });
      fs.writeFileSync(path.join(mpRoot, 'app.json'), JSON.stringify({ pages: ['pages/index/index'] }));
      fs.writeFileSync(path.join(mpRoot, 'app.js'), 'App({});');
      fs.writeFileSync(path.join(mpRoot, 'pages/index/index.json'), '{}');
      fs.writeFileSync(path.join(mpRoot, 'pages/index/index.wxml'), '<view>ok</view>');
      fs.writeFileSync(path.join(mpRoot, 'pages/index/index.js'), 'Page({});');
      fs.writeFileSync(path.join(mpRoot, 'unused.js'), 'module.exports = 0;');

      await expect(
        clean({ project: multiAppRoot, verbose: false, verboseLevel: 0 }, { write: true }),
      ).resolves.toBeUndefined();

      expect(fs.existsSync(path.join(mpRoot, 'unused.js'))).toBe(false);
      expect(fs.existsSync(path.join(multiAppRoot, 'src/pages/home.ts'))).toBe(true);
      expect(fs.existsSync(path.join(multiAppRoot, 'dist/build/h5/app.js'))).toBe(true);
    } finally {
      fs.rmSync(multiAppRoot, { recursive: true, force: true });
    }
  });

  it('aborts with HandledError instead of deleting anything when multiple app.json entries exist', async () => {
    const ambiguousRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-lens-clean-ambiguous-'));
    try {
      fs.writeFileSync(
        path.join(ambiguousRoot, 'app.json'),
        JSON.stringify({ pages: ['pages/root/index'] }),
      );
      fs.mkdirSync(path.join(ambiguousRoot, 'pages/root'), { recursive: true });
      fs.writeFileSync(path.join(ambiguousRoot, 'pages/root/index.js'), 'Page({});');

      fs.mkdirSync(path.join(ambiguousRoot, 'src/pages/sub'), { recursive: true });
      fs.writeFileSync(
        path.join(ambiguousRoot, 'src/app.json'),
        JSON.stringify({ pages: ['pages/sub/index'] }),
      );
      fs.writeFileSync(path.join(ambiguousRoot, 'src/pages/sub/index.js'), 'Page({});');

      await expect(
        clean({ project: ambiguousRoot, verbose: false, verboseLevel: 0 }, { write: true }),
      ).rejects.toThrow(HandledError);

      expect(fs.existsSync(path.join(ambiguousRoot, 'src/pages/sub/index.js'))).toBe(true);
    } finally {
      fs.rmSync(ambiguousRoot, { recursive: true, force: true });
    }
  });

  it.each(['entry file', 'inline entry content'])('scopes cleanup with %s', async (selection) => {
    const miniapp = path.join(tempRoot, 'miniapp');
    fs.mkdirSync(miniapp);
    for (const name of ['app.json', 'app.js', 'pages', 'unused.js']) {
      fs.renameSync(path.join(tempRoot, name), path.join(miniapp, name));
    }
    const outsideFile = path.join(tempRoot, 'server.js');
    fs.writeFileSync(outsideFile, 'module.exports = 1;');

    const options = { ...cliOptions(), miniappRoot: undefined };
    if (selection === 'entry file') {
      options.entryFile = 'miniapp/app.json';
      fs.mkdirSync(path.join(tempRoot, 'other'));
      fs.writeFileSync(path.join(tempRoot, 'other/app.json'), '{"pages":[]}');
    } else {
      fs.writeFileSync(
        path.join(tempRoot, 'mp-lens.config.json'),
        JSON.stringify({ appJsonContent: { pages: ['pages/index/index'] } }),
      );
    }

    await clean(options, { write: true });
    expect(fs.existsSync(path.join(miniapp, 'unused.js'))).toBe(false);
    expect(fs.existsSync(path.join(miniapp, 'pages/index/index.js'))).toBe(true);
    expect(fs.existsSync(outsideFile)).toBe(true);
    if (selection === 'entry file') {
      expect(fs.existsSync(path.join(tempRoot, 'other/app.json'))).toBe(true);
    }
  });

  it.each(['relative path', 'junction'])('refuses an automatic root outside the project via %s', async (kind) => {
    const project = path.join(tempRoot, 'project');
    fs.mkdirSync(project);
    if (kind === 'junction') {
      fs.symlinkSync(tempRoot, path.join(project, 'linked'), 'junction');
    }
    fs.writeFileSync(
      path.join(project, 'project.config.json'),
      JSON.stringify({ miniprogramRoot: kind === 'junction' ? 'linked' : '..' }),
    );

    await expect(clean({ project }, { write: true })).rejects.toThrow('项目外部');
    expect(fs.existsSync(path.join(tempRoot, 'unused.js'))).toBe(true);
  });

  it('preserves excluded files even when an unused file imports them', async () => {
    const project = path.join(tempRoot, '[draft]{a,b}');
    fs.mkdirSync(path.join(project, 'protected'), { recursive: true });
    fs.mkdirSync(path.join(project, 'dist'));
    fs.writeFileSync(path.join(project, 'app.json'), '{"pages":[]}');
    fs.writeFileSync(path.join(project, 'unused.js'), 'require("./protected/keep");');
    const protectedFile = path.join(project, 'protected/keep.js');
    const buildFile = path.join(project, 'dist/keep.js');
    fs.writeFileSync(protectedFile, 'module.exports = 1;');
    fs.writeFileSync(buildFile, 'module.exports = 2;');

    await clean({ project, exclude: ['protected/**'] }, { write: true });
    expect(fs.existsSync(path.join(project, 'unused.js'))).toBe(false);
    expect(fs.existsSync(protectedFile)).toBe(true);
    expect(fs.existsSync(buildFile)).toBe(true);
  });

  it('refuses an invalid page list before deleting anything', async () => {
    fs.writeFileSync(path.join(tempRoot, 'app.json'), '{"pages":"pages/index/index"}');
    await expect(clean(cliOptions(), { write: true })).rejects.toThrow("'pages' 字段无效");
    expect(fs.existsSync(path.join(tempRoot, 'pages/index/index.js'))).toBe(true);
    expect(fs.existsSync(path.join(tempRoot, 'unused.js'))).toBe(true);
  });
});
