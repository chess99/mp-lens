import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CI_ENV_VARS } from '../../src/utils/env';

const cli = resolve(__dirname, '../../dist/cli.js');
const privateMarker = 'synthetic-private-project';

function runCli(flags: string[], scenario: string, overrides: NodeJS.ProcessEnv = {}) {
  const home = mkdtempSync(join(tmpdir(), 'mp-lens-telemetry-'));
  try {
    const preload = join(home, 'stubs.cjs');
    writeFileSync(
      preload,
      `
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'posthog-node') return { PostHog: class {
    constructor() { console.log('SDK initialized'); }
    on() {}
    capture(event) { console.log('CAPTURE ' + JSON.stringify(event)); }
    async shutdown() {}
  }};
  if (parent?.filename === process.env.MP_LENS_TEST_CLI) {
    if (request === './utils/version-check') return { checkForUpdates: async () => null };
    if (request === './commands/graph') return { graph: async (opts) => {
      if (process.env.MP_LENS_TEST_SCENARIO === 'handled') {
        const { HandledError } = parent.require('./utils/errors');
        throw new HandledError('File not found: ' + opts.project);
      }
      if (process.env.MP_LENS_TEST_SCENARIO === 'unexpected') {
        throw new Error('Test failure at ' + opts.project);
      }
    }};
  }
  return load.call(this, request, parent, ...rest);
};
`,
    );
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
    delete env.MP_LENS_TELEMETRY_DISABLED;
    delete env.ANONYMIZED_TELEMETRY;
    delete env.DO_NOT_TRACK;
    for (const key of CI_ENV_VARS) {
      delete env[key];
    }
    const cliArgs = flags.includes('graph')
      ? ['--require', preload, cli, '--project', join(home, privateMarker), ...flags]
      : ['--require', preload, cli, ...flags, '--project', join(home, privateMarker), 'graph'];
    const result = spawnSync(process.execPath, cliArgs, {
      encoding: 'utf8',
      timeout: 10_000,
      env: { ...env, MP_LENS_TEST_CLI: cli, MP_LENS_TEST_SCENARIO: scenario, ...overrides },
    });
    if (result.error) throw result.error;
    const captures = result.stdout
      .split(/\r?\n/)
      .filter((line) => line.startsWith('CAPTURE '))
      .map((line) => JSON.parse(line.slice(8)));
    return {
      ...result,
      captures,
      initialized: result.stdout.includes('SDK initialized'),
      idCreated: existsSync(join(home, '.mp-lens', 'telemetry_user_id')),
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

describe('Built CLI telemetry', () => {
  it.each([
    { flags: ['--telemetry', 'false'], env: {} },
    { flags: ['--telemetry=false'], env: {} },
    { flags: ['graph', '--telemetry=false'], env: {} },
    { flags: ['graph', '--telemetry', 'false'], env: {} },
    { flags: ['--telemetry', 'true'], env: { MP_LENS_TELEMETRY_DISABLED: 'true' } },
    { flags: ['--telemetry', 'true'], env: { ANONYMIZED_TELEMETRY: 'false' } },
    { flags: ['--telemetry', 'true'], env: { DO_NOT_TRACK: '1' } },
    { flags: ['--telemetry', 'true'], env: { CI: 'true' } },
  ])('honors opt-out: %j', ({ flags, env }) => {
    const result = runCli(flags, 'unexpected', env);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(privateMarker);
    expect(result.captures).toEqual([]);
    expect(result.initialized).toBe(false);
    expect(result.idCreated).toBe(false);
  });

  it('rejects a non-boolean value without emitting telemetry', () => {
    const result = runCli(['--telemetry', 'flase'], 'success');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('仅接受 true 或 false');
    expect(result.captures).toEqual([]);
    expect(result.initialized).toBe(false);
    expect(result.idCreated).toBe(false);
  });

  it.each([
    { scenario: 'handled', flags: [], event: 'user-issue', category: 'file-not-found' },
    { scenario: 'unexpected', flags: ['--telemetry', 'true'], event: 'error', category: null },
  ])(
    'keeps $scenario errors local and emits only approved fields',
    ({ scenario, flags, event, category }) => {
      const result = runCli(['--trace', ...flags], scenario);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(privateMarker);
      expect(result.initialized).toBe(true);
      expect(result.idCreated).toBe(true);
      const distinctId = expect.any(String);
      const properties = {
        command: 'graph',
        version: expect.any(String),
        timestamp: expect.any(Number),
        userId: expect.any(String),
      };
      expect(result.captures).toEqual([
        { event: 'command', distinctId, properties },
        {
          event,
          distinctId,
          properties: {
            ...properties,
            ...(category ? { issueType: category } : {}),
            ...(event === 'error'
              ? { errorName: 'Error', errorOrigin: expect.stringMatching(/^cli\.js:\d+$/) }
              : {}),
          },
        },
      ]);
      expect(JSON.stringify(result.captures)).not.toContain(privateMarker);
    },
  );
});
