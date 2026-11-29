import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const cli = path.resolve(__dirname, '../../dist/cli.js');

function createMiniappProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-lens-cli-ux-'));
  fs.writeFileSync(path.join(root, 'app.json'), JSON.stringify({ pages: ['pages/index/index'] }));
  fs.writeFileSync(path.join(root, 'app.js'), 'App({});');
  fs.mkdirSync(path.join(root, 'pages/index'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pages/index/index.json'), '{}');
  fs.writeFileSync(path.join(root, 'pages/index/index.wxml'), '<view>ok</view>');
  fs.writeFileSync(path.join(root, 'pages/index/index.js'), 'Page({});');
  fs.mkdirSync(path.join(root, 'unused'), { recursive: true });
  fs.writeFileSync(path.join(root, 'unused/dead.js'), 'module.exports = 1;');
  fs.writeFileSync(path.join(root, 'extra.js'), 'module.exports = 2;');
  return root;
}

function runCli(args: string[]) {
  return spawnSync(process.execPath, [cli, '--telemetry=false', ...args], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, CI: 'true' },
  });
}

describe('CLI positional project and exclude options', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = createMiniappProject();
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('supports positional [project] on graph command', () => {
    const outFile = path.join(tempRoot, 'graph.json');
    const result = runCli(['graph', tempRoot, '-f', 'json', '-o', outFile]);
    expect(result.status).toBe(0);
    expect(fs.existsSync(outFile)).toBe(true);
    const data = JSON.parse(fs.readFileSync(outFile, 'utf-8'));
    expect(Array.isArray(data.nodes)).toBe(true);
  });

  it('supports positional [project] and comma-separated --exclude on clean command', () => {
    const result = runCli(['--exclude', 'node_modules/**,unused/**', 'clean', tempRoot, '--write']);
    expect(result.status).toBe(0);
    // unused/dead.js was excluded, while extra.js was deleted
    expect(fs.existsSync(path.join(tempRoot, 'unused/dead.js'))).toBe(true);
    expect(fs.existsSync(path.join(tempRoot, 'extra.js'))).toBe(false);
  });

  it('rejects specifying both -p/--project and positional [project]', () => {
    const result = runCli(['-p', tempRoot, 'clean', tempRoot]);
    expect(result.status).toBe(1);
    expect(result.stderr + result.stdout).toContain('不能同时指定 --project/-p 选项和位置路径参数');
  });
});
