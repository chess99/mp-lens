import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { splitExcludePatterns } from '../../src/utils/cli-args';
import { resolveCommandTargetPath } from '../../src/utils/target-path';

describe('CLI arg and target path helpers', () => {
  describe('splitExcludePatterns', () => {
    it('splits comma-separated patterns while preserving brace expansions', () => {
      expect(splitExcludePatterns('node_modules/**, dist/**, **/*.{png,jpg}, tmp/**')).toEqual([
        'node_modules/**',
        'dist/**',
        '**/*.{png,jpg}',
        'tmp/**',
      ]);
    });

    it('drops empty fragments', () => {
      expect(splitExcludePatterns(' , dist/** ,, ')).toEqual(['dist/**']);
    });
  });

  describe('resolveCommandTargetPath', () => {
    let projectRoot: string;
    let miniappRoot: string;

    beforeEach(() => {
      projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-lens-target-'));
      miniappRoot = path.join(projectRoot, 'miniprogram');
      fs.mkdirSync(path.join(miniappRoot, 'pages/index'), { recursive: true });
      fs.writeFileSync(path.join(miniappRoot, 'pages/index/index.wxss'), '.a{}');
      fs.mkdirSync(path.join(projectRoot, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(projectRoot, 'docs/note.txt'), 'hi');
    });

    afterEach(() => {
      fs.rmSync(projectRoot, { recursive: true, force: true });
    });

    it('resolves projectRoot-relative, miniappRoot-relative, and /-prefixed paths', () => {
      expect(resolveCommandTargetPath('docs/note.txt', projectRoot, miniappRoot)).toBe(
        path.join(projectRoot, 'docs/note.txt'),
      );
      expect(resolveCommandTargetPath('pages/index/index.wxss', projectRoot, miniappRoot)).toBe(
        path.join(miniappRoot, 'pages/index/index.wxss'),
      );
      expect(resolveCommandTargetPath('/pages/index/index.wxss', projectRoot, miniappRoot)).toBe(
        path.join(miniappRoot, 'pages/index/index.wxss'),
      );
    });

    it('returns null for missing paths', () => {
      expect(
        resolveCommandTargetPath('/nonexistent/file.wxss', projectRoot, miniappRoot),
      ).toBeNull();
      expect(resolveCommandTargetPath('missing/file.wxml', projectRoot, miniappRoot)).toBeNull();
    });
  });
});
