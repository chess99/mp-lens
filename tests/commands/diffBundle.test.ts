import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { diffBundle } from '../../src/commands/diffBundle';
import { GlobalCliOptions } from '../../src/types/command-options';
import { HandledError } from '../../src/utils/errors';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function createGitMiniappRepo(): string {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-lens-diff-'));
  git(repoDir, ['init']);
  git(repoDir, ['checkout', '-b', 'main']);
  git(repoDir, ['config', 'user.name', 'Test User']);
  git(repoDir, ['config', 'user.email', 'test@example.com']);
  git(repoDir, ['config', 'commit.gpgsign', 'false']);

  fs.writeFileSync(path.join(repoDir, 'app.json'), JSON.stringify({ pages: ['pages/index/index'] }));
  fs.writeFileSync(path.join(repoDir, 'app.js'), 'App({});');
  fs.mkdirSync(path.join(repoDir, 'pages/index'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'pages/index/index.json'), '{}');
  fs.writeFileSync(path.join(repoDir, 'pages/index/index.wxml'), '<view>hi</view>');
  fs.writeFileSync(path.join(repoDir, 'pages/index/index.js'), 'Page({});');
  git(repoDir, ['add', '.']);
  git(repoDir, ['commit', '-m', 'init']);

  git(repoDir, ['checkout', '-b', 'feature']);
  fs.writeFileSync(
    path.join(repoDir, 'pages/index/index.js'),
    'Page({ data: { message: "updated feature payload" } });\n',
  );
  git(repoDir, ['add', '.']);
  git(repoDir, ['commit', '-m', 'feature change']);

  return repoDir;
}

describe('diffBundle command', () => {
  let tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs = [];
  });

  const cliOptions = (project: string): GlobalCliOptions => ({
    project,
    verbose: false,
    verboseLevel: 0,
  });

  it('compares branches in a clean repo and restores the original branch', async () => {
    const repoDir = createGitMiniappRepo();
    tempDirs.push(repoDir);
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation();

    try {
      await expect(
        diffBundle(cliOptions(repoDir), { base: 'main', target: 'HEAD' }),
      ).resolves.toBeUndefined();

      expect(git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('feature');
      const output = consoleSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('包大小差异对比结果');
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('throws HandledError before checkout when working tree is dirty and target is HEAD', async () => {
    const repoDir = createGitMiniappRepo();
    tempDirs.push(repoDir);

    const dirtyAppJs = path.join(repoDir, 'app.js');
    fs.writeFileSync(dirtyAppJs, 'App({ dirty: true });\n');

    await expect(diffBundle(cliOptions(repoDir), { base: 'main', target: 'HEAD' })).rejects.toThrow(
      HandledError,
    );

    expect(git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('feature');
    expect(fs.readFileSync(dirtyAppJs, 'utf8')).toBe('App({ dirty: true });\n');
  });

  it('throws HandledError when directory is not a Git repository', async () => {
    const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-lens-nongit-'));
    tempDirs.push(nonGitDir);

    await expect(diffBundle(cliOptions(nonGitDir), { base: 'main' })).rejects.toThrow(HandledError);
  });

  it('throws HandledError when base branch or commit does not exist', async () => {
    const repoDir = createGitMiniappRepo();
    tempDirs.push(repoDir);

    await expect(
      diffBundle(cliOptions(repoDir), { base: 'nonexistent-branch', target: 'HEAD' }),
    ).rejects.toThrow(HandledError);
  });

  it('restores exact commit SHA when started from a detached HEAD', async () => {
    const repoDir = createGitMiniappRepo();
    tempDirs.push(repoDir);
    const detachedSha = git(repoDir, ['rev-parse', 'HEAD']);
    git(repoDir, ['checkout', '--detach', 'HEAD']);

    const consoleSpy = jest.spyOn(console, 'log').mockImplementation();
    try {
      await expect(
        diffBundle(cliOptions(repoDir), { base: 'main', target: 'HEAD' }),
      ).resolves.toBeUndefined();

      expect(git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('HEAD');
      expect(git(repoDir, ['rev-parse', 'HEAD'])).toBe(detachedSha);
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('resolves the base HEAD before checking out a different target', async () => {
    const repoDir = createGitMiniappRepo();
    tempDirs.push(repoDir);
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation();
    try {
      await diffBundle(cliOptions(repoDir), { base: 'HEAD', target: 'main' });
      const output = consoleSpy.mock.calls.map((call) => call.join(' ')).join('\n');
      expect(output.replace(/\\/g, '/')).toContain('pages/index/index.js');
      expect(output).not.toContain('所有文件大小均未发生变化');
      expect(git(repoDir, ['branch', '--show-current'])).toBe('feature');
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('preserves a local ignored file that conflicts with the base tree', async () => {
    const repoDir = createGitMiniappRepo();
    tempDirs.push(repoDir);
    fs.writeFileSync(path.join(repoDir, '.gitignore'), 'generated.js\n');
    git(repoDir, ['add', '.gitignore']);
    git(repoDir, ['commit', '-m', 'ignore generated file']);

    const generatedFile = path.join(repoDir, 'generated.js');
    git(repoDir, ['checkout', '-b', 'with-generated']);
    fs.writeFileSync(generatedFile, 'tracked content');
    git(repoDir, ['add', '-f', 'generated.js']);
    git(repoDir, ['commit', '-m', 'track generated file']);
    git(repoDir, ['checkout', 'feature']);
    fs.writeFileSync(generatedFile, 'local content');

    expect(git(repoDir, ['status', '--porcelain'])).toBe('');
    await expect(diffBundle(cliOptions(repoDir), { base: 'with-generated' })).rejects.toThrow(
      HandledError,
    );
    expect(fs.readFileSync(generatedFile, 'utf8')).toBe('local content');
    expect(git(repoDir, ['branch', '--show-current'])).toBe('feature');
  });

  it('restores the original branch after a failing post-checkout hook', async () => {
    const repoDir = createGitMiniappRepo();
    tempDirs.push(repoDir);
    git(repoDir, ['config', 'core.hooksPath', '.git/hooks']);
    const baseCommit = git(repoDir, ['rev-parse', 'main']);
    const hook = path.join(repoDir, '.git/hooks/post-checkout');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, `#!/bin/sh\nif test "$2" = "${baseCommit}"; then exit 1; fi\n`, {
      mode: 0o755,
    });

    await expect(diffBundle(cliOptions(repoDir), { base: 'main' })).rejects.toThrow(HandledError);
    expect(git(repoDir, ['branch', '--show-current'])).toBe('feature');
  });
});
