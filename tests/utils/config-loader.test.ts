import * as fs from 'fs';
import * as path from 'path';
import { ConfigFileOptions } from '../../src/types/command-options';
import { ConfigLoader } from '../../src/utils/config-loader';
import { logger } from '../../src/utils/debug-logger';
import { HandledError } from '../../src/utils/errors';
import { silenceLogger } from '../helpers/logger';

// Get actual path module *before* mocking
const actualPath = jest.requireActual('path');

// --- Mocks ---

// Mock fs module
jest.mock('fs', () => ({
  existsSync: jest.fn(),
  readFileSync: jest.fn(),
}));

// Mock path module
jest.mock('path', () => {
  const actual = jest.requireActual('path');
  return {
    resolve: jest.fn((...args) => actual.resolve(...args)),
    join: jest.fn((...args) => actual.join(...args)),
    extname: jest.fn((p) => actual.extname(p)),
    dirname: jest.fn((p) => actual.dirname(p)),
    relative: jest.fn((...args) => actual.relative(...args)),
    isAbsolute: jest.fn((p) => actual.isAbsolute(p)),
    normalize: jest.fn((p) => actual.normalize(p)), // Keep normalize for comparisons
  };
});

// Mock ts-node register function
const mockTsNodeRegister = jest.fn();
jest.mock(
  'ts-node',
  () => ({
    register: mockTsNodeRegister,
  }),
  { virtual: true },
);

// --- Test Constants ---
const projectRoot = actualPath.resolve('fake/project/root');
const mockConfig: ConfigFileOptions = {
  appJsonPath: './app.json',
  exclude: ['node_modules/**', 'dist/**'],
  aliases: { '@': './src' },
  miniappRoot: 'miniprogram',
};

// --- Test Suite ---

describe('ConfigLoader', () => {
  beforeEach(() => {
    jest.doMock(actualPath.resolve(projectRoot, 'my-config.js'), () => mockConfig, {
      virtual: true,
    });
    jest.doMock(
      actualPath.resolve(projectRoot, 'my-config-func.js'),
      () => jest.fn(() => Promise.resolve(mockConfig)),
      { virtual: true },
    );
    jest.doMock(
      actualPath.resolve(projectRoot, 'my-config-es.js'),
      () => ({ default: mockConfig }),
      { virtual: true },
    );
    jest.doMock(
      actualPath.resolve(projectRoot, 'my-config-es-func.js'),
      () => ({ default: jest.fn(() => Promise.resolve(mockConfig)) }),
      { virtual: true },
    );
    jest.doMock(actualPath.resolve(projectRoot, 'my-config.ts'), () => mockConfig, {
      virtual: true,
    });
    jest.doMock(actualPath.resolve(projectRoot, 'mp-lens.config.js'), () => mockConfig, {
      virtual: true,
    });
    jest.doMock(actualPath.resolve(projectRoot, 'mp-lens.config.ts'), () => mockConfig, {
      virtual: true,
    });
    jest.doMock(
      actualPath.resolve(projectRoot, 'error.js'),
      () => {
        throw new Error('Mocked Syntax Error in JS');
      },
      { virtual: true },
    );

    // Reset general mocks
    jest.clearAllMocks();
    (fs.existsSync as jest.Mock).mockReset();
    (fs.readFileSync as jest.Mock).mockReset();
    // Clear path mocks but keep implementation
    (path.resolve as jest.Mock).mockClear();
    (path.join as jest.Mock).mockClear();
    (path.extname as jest.Mock).mockClear();
    (path.normalize as jest.Mock).mockClear();
    // Reset ts-node spy
    mockTsNodeRegister.mockClear();

    // Re-apply default path mock implementations (important after jest.clearAllMocks)
    (path.resolve as jest.Mock).mockImplementation((...args) => actualPath.resolve(...args));
    (path.join as jest.Mock).mockImplementation((...args) => actualPath.join(...args));
    (path.extname as jest.Mock).mockImplementation((p) => actualPath.extname(p));
    (path.normalize as jest.Mock).mockImplementation((p) => actualPath.normalize(p)); // Ensure normalize is mocked

    // Default mock behaviors for fs
    const existingExplicitConfigs = new Set([
      actualPath.normalize(actualPath.resolve(projectRoot, 'my-config.json')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'my-config.js')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'my-config-func.js')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'my-config-es.js')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'my-config-es-func.js')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'my-config.ts')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'invalid.json')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'error.js')),
      actualPath.normalize(actualPath.resolve(projectRoot, 'my-config.yaml')),
    ]);
    (fs.existsSync as jest.Mock).mockImplementation((filePath: string) =>
      existingExplicitConfigs.has(actualPath.normalize(filePath)),
    );
    (fs.readFileSync as jest.Mock).mockImplementation((filePath) => {
      const normalizedPath = actualPath.normalize(filePath); // Normalize path for comparison
      // Handle JSON specifically
      if (
        normalizedPath ===
          actualPath.normalize(actualPath.resolve(projectRoot, 'my-config.json')) ||
        normalizedPath === actualPath.normalize(actualPath.join(projectRoot, 'mp-lens.config.json'))
      ) {
        return JSON.stringify(mockConfig);
      }
      if (
        normalizedPath === actualPath.normalize(actualPath.resolve(projectRoot, 'invalid.json'))
      ) {
        return 'invalid json{';
      }
      // Let actual require handle mocked JS/TS files via jest.mock, throw otherwise for readFileSync
      throw new Error(
        `Mock fs.readFileSync: ENOENT: no such file or directory, open '${filePath}'`,
      );
    });
  });

  afterEach(() => {
    // Reset modules potentially modified by tests (like error.js mock override)
    jest.resetModules();
  });

  // --- Test cases ---

  it('should load config from a specified JSON file path', async () => {
    const configPath = 'my-config.json';
    const fullConfigPath = actualPath.resolve(projectRoot, configPath);
    // Note: readFileSync mock is handled in beforeEach

    const loadedConfig = await ConfigLoader.loadConfig(configPath, projectRoot);

    expect(fs.readFileSync).toHaveBeenCalledWith(fullConfigPath, 'utf-8');
    expect(loadedConfig).toEqual(mockConfig);
    expect(mockTsNodeRegister).not.toHaveBeenCalled(); // Should not be called for JSON
  });

  it('should load config from a specified JS file path (object export)', async () => {
    const configPath = 'my-config.js';
    // ConfigLoader resolves the path internally and require uses the mock
    const loadedConfig = await ConfigLoader.loadConfig(configPath, projectRoot);

    expect(loadedConfig).toEqual(mockConfig);
    expect(mockTsNodeRegister).not.toHaveBeenCalled();
    expect(fs.readFileSync).not.toHaveBeenCalled(); // Should not be called for JS
  });

  it('should load config from a specified JS file path (function export)', async () => {
    const configPath = 'my-config-func.js';
    const loadedConfig = await ConfigLoader.loadConfig(configPath, projectRoot);

    expect(loadedConfig).toEqual(mockConfig); // Loader awaits the promise from the mock
    expect(mockTsNodeRegister).not.toHaveBeenCalled();
    expect(fs.readFileSync).not.toHaveBeenCalled();
  });

  it('should load config from a specified JS file path (ES module default object export)', async () => {
    const configPath = 'my-config-es.js';
    const loadedConfig = await ConfigLoader.loadConfig(configPath, projectRoot);

    expect(loadedConfig).toEqual(mockConfig); // Default export is handled by require/mock
    expect(mockTsNodeRegister).not.toHaveBeenCalled();
    expect(fs.readFileSync).not.toHaveBeenCalled();
  });

  it('should load config from a specified JS file path (ES module default function export)', async () => {
    const configPath = 'my-config-es-func.js';
    const loadedConfig = await ConfigLoader.loadConfig(configPath, projectRoot);

    expect(loadedConfig).toEqual(mockConfig); // Default export function handled by require/mock
    expect(mockTsNodeRegister).not.toHaveBeenCalled();
    expect(fs.readFileSync).not.toHaveBeenCalled();
  });

  it('should load config from a specified TS file path', async () => {
    const configPath = 'my-config.ts';
    const loadedConfig = await ConfigLoader.loadConfig(configPath, projectRoot);

    expect(mockTsNodeRegister).toHaveBeenCalledTimes(1); // ts-node should be registered
    expect(loadedConfig).toEqual(mockConfig); // Comes from the jest.mock
    expect(fs.readFileSync).not.toHaveBeenCalled(); // Should not be called for TS
  });

  it('should auto-find and load mp-lens.config.js if exists', async () => {
    const jsConfigPath = actualPath.resolve(projectRoot, 'mp-lens.config.js'); // Calculate for assertion
    (fs.existsSync as jest.Mock).mockImplementation(
      (p) => actualPath.normalize(p) === actualPath.normalize(jsConfigPath),
    );

    const loadedConfig = await ConfigLoader.loadConfig(undefined, projectRoot);

    expect(fs.existsSync).toHaveBeenCalledWith(jsConfigPath);
    expect(loadedConfig).toEqual(mockConfig); // Comes from the jest.mock
    expect(mockTsNodeRegister).not.toHaveBeenCalled();
  });

  it('should auto-find and load mp-lens.config.ts if .js doesnt exist', async () => {
    const jsConfigPath = actualPath.resolve(projectRoot, 'mp-lens.config.js'); // Calculate for assertion
    const tsConfigPath = actualPath.resolve(projectRoot, 'mp-lens.config.ts'); // Calculate for assertion
    (fs.existsSync as jest.Mock).mockImplementation(
      (p) => actualPath.normalize(p) === actualPath.normalize(tsConfigPath),
    ); // Only TS exists

    const loadedConfig = await ConfigLoader.loadConfig(undefined, projectRoot);

    expect(fs.existsSync).toHaveBeenCalledWith(jsConfigPath); // Checked first
    expect(fs.existsSync).toHaveBeenCalledWith(tsConfigPath);
    expect(mockTsNodeRegister).toHaveBeenCalledTimes(1); // Called for TS
    expect(loadedConfig).toEqual(mockConfig); // Comes from the jest.mock
  });

  it('should auto-find and load mp-lens.config.json if .js and .ts dont exist', async () => {
    const jsConfigPath = actualPath.resolve(projectRoot, 'mp-lens.config.js'); // Calculate for assertion
    const tsConfigPath = actualPath.resolve(projectRoot, 'mp-lens.config.ts'); // Calculate for assertion
    const jsonConfigPath = actualPath.join(projectRoot, 'mp-lens.config.json'); // Calculate for assertion

    (fs.existsSync as jest.Mock).mockImplementation(
      (p) => actualPath.normalize(p) === actualPath.normalize(jsonConfigPath),
    ); // Only JSON exists
    // readFileSync mock for JSON is handled in beforeEach

    const loadedConfig = await ConfigLoader.loadConfig(undefined, projectRoot);

    expect(fs.existsSync).toHaveBeenCalledWith(jsConfigPath);
    expect(fs.existsSync).toHaveBeenCalledWith(tsConfigPath);
    expect(fs.existsSync).toHaveBeenCalledWith(jsonConfigPath);
    expect(fs.readFileSync).toHaveBeenCalledWith(jsonConfigPath, 'utf-8');
    expect(mockTsNodeRegister).not.toHaveBeenCalled();
    expect(loadedConfig).toEqual(mockConfig);
  });

  it('should throw HandledError if specified config path does not exist', async () => {
    const configPath = 'nonexistent.json';
    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
    expect(fs.readFileSync).not.toHaveBeenCalled();
  });

  it('should throw HandledError if specified config path reading fails', async () => {
    const configPath = 'my-config.json';
    const fullConfigPath = actualPath.resolve(projectRoot, configPath);
    (fs.readFileSync as jest.Mock).mockImplementation((filePath) => {
      if (actualPath.normalize(filePath) === actualPath.normalize(fullConfigPath)) {
        throw new Error('Read Error');
      }
      throw new Error('Unexpected readFileSync call');
    });

    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
    expect(fs.readFileSync).toHaveBeenCalledWith(fullConfigPath, 'utf-8');
    expect(logger.error).toHaveBeenCalled();
  });

  it('should return null if no config file is found during auto-search', async () => {
    // existsSync mock already returns false for default config names in beforeEach
    const loadedConfig = await ConfigLoader.loadConfig(undefined, projectRoot);
    expect(loadedConfig).toBeNull();
    // Check that default paths were checked using the absolute paths
    expect(fs.existsSync).toHaveBeenCalledWith(
      actualPath.resolve(projectRoot, 'mp-lens.config.js'),
    );
    expect(fs.existsSync).toHaveBeenCalledWith(
      actualPath.resolve(projectRoot, 'mp-lens.config.ts'),
    );
    expect(fs.existsSync).toHaveBeenCalledWith(actualPath.join(projectRoot, 'mp-lens.config.json'));
  });

  it('should throw HandledError and log error if JSON parsing fails', async () => {
    const configPath = 'invalid.json';
    const fullConfigPath = actualPath.resolve(projectRoot, configPath);

    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
    expect(fs.readFileSync).toHaveBeenCalledWith(fullConfigPath, 'utf-8');
    expect(logger.error).toHaveBeenCalled();
  });

  it('should throw HandledError and log error if JS loading fails (require throws)', async () => {
    const configPath = 'error.js';

    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
    expect(logger.error).toHaveBeenCalled();
    expect(mockTsNodeRegister).not.toHaveBeenCalled();
  });

  it('should throw HandledError and log error if TS loading fails because ts-node require fails', async () => {
    const configPath = 'my-config.ts';
    const requireError = new Error('TS Require Error');

    // Temporarily override the globally mocked module *for this test*
    jest.doMock(
      actualPath.resolve(projectRoot, 'my-config.ts'),
      () => {
        throw requireError;
      },
      { virtual: true },
    );

    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
    expect(mockTsNodeRegister).toHaveBeenCalledTimes(1); // Registration happens before require
    expect(logger.error).toHaveBeenCalled();
  });

  it('should throw HandledError and log error if TS loading fails because ts-node registration fails', async () => {
    const configPath = 'my-config.ts';
    const registrationError = new Error('ts-node registration failed');

    // Make the ts-node mock itself throw
    jest.doMock(
      'ts-node',
      () => ({
        register: jest.fn(() => {
          throw registrationError;
        }),
      }),
      { virtual: true },
    );
    // Need to reset modules to pick up the new ts-node mock
    jest.resetModules();
    const reloadedFs = await import('fs');
    (reloadedFs.existsSync as jest.Mock).mockReturnValue(true);
    const { ConfigLoader: ReloadedConfigLoader } = await import('../../src/utils/config-loader');
    const { HandledError: ReloadedHandledError } = await import('../../src/utils/errors');
    const { logger: reloadedLogger } = await import('../../src/utils/debug-logger');
    const reloadedLoggerSpies = silenceLogger(reloadedLogger);

    await expect(ReloadedConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(
      ReloadedHandledError,
    );
    expect(reloadedLoggerSpies.error).toHaveBeenCalled();
  });

  it('should throw HandledError for unsupported config file extensions', async () => {
    const configPath = 'my-config.yaml';

    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
  });

  it.each(['null', '[]', '"hello"'])(
    'should throw HandledError when JSON config resolves to non-object (%s)',
    async (rawContent) => {
      const configPath = 'non-object.json';
      const fullConfigPath = actualPath.resolve(projectRoot, configPath);
      (fs.existsSync as jest.Mock).mockImplementation(
        (p: string) => actualPath.normalize(p) === actualPath.normalize(fullConfigPath),
      );
      (fs.readFileSync as jest.Mock).mockImplementation((p: string) => {
        if (actualPath.normalize(p) === actualPath.normalize(fullConfigPath)) {
          return rawContent;
        }
        throw new Error('Unexpected read');
      });

      await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
    },
  );

  it('should throw HandledError when JS config exports non-object', async () => {
    const configPath = 'non-object.js';
    const fullConfigPath = actualPath.resolve(projectRoot, configPath);
    jest.doMock(fullConfigPath, () => ['bad-array'], { virtual: true });
    (fs.existsSync as jest.Mock).mockImplementation(
      (p: string) => actualPath.normalize(p) === actualPath.normalize(fullConfigPath),
    );

    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
  });

  it.each([
    { exclude: 'dist/**' },
    { aliases: [] },
    { miniappRoot: 123 },
    { includeAssets: 'yes' },
    { appJsonContent: { pages: 'pages/index' } },
    { appJsonContent: { pages: [], subPackages: [{ root: 'sub', pages: [1] }] } },
  ])('should throw HandledError when known config field has invalid type: %j', async (badObj) => {
    const configPath = 'bad-fields.json';
    const fullConfigPath = actualPath.resolve(projectRoot, configPath);
    (fs.existsSync as jest.Mock).mockImplementation(
      (p: string) => actualPath.normalize(p) === actualPath.normalize(fullConfigPath),
    );
    (fs.readFileSync as jest.Mock).mockImplementation((p: string) => {
      if (actualPath.normalize(p) === actualPath.normalize(fullConfigPath)) {
        return JSON.stringify(badObj);
      }
      throw new Error('Unexpected read');
    });

    await expect(ConfigLoader.loadConfig(configPath, projectRoot)).rejects.toThrow(HandledError);
  });
});
