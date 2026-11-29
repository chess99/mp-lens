import { parseJsonc, stripJsonCommentsAndTrailingCommas } from '../../src/utils/jsonc';

describe('jsonc utilities', () => {
  it('strips UTF-8 BOM, line comments, block comments, and trailing commas', () => {
    const raw = `\uFEFF{
      // 单行注释
      "pages": [
        "pages/index/index", // 行尾注释
        /* 块注释 */
        "pages/logs/logs",
      ],
      /*
       * 多行块注释
       */
      "sitemapLocation": "sitemap.json",
    }`;

    const parsed = parseJsonc<{ pages: string[]; sitemapLocation: string }>(raw);
    expect(parsed).toEqual({
      pages: ['pages/index/index', 'pages/logs/logs'],
      sitemapLocation: 'sitemap.json',
    });
  });

  it('preserves comment-like sequences and commas inside string literals', () => {
    const raw = `{
      "url": "https://example.com/a/*b*/c?d=1,2",
      "escaped": "hello \\" // world, }",
    }`;

    const parsed = parseJsonc<{ url: string; escaped: string }>(raw);
    expect(parsed).toEqual({
      url: 'https://example.com/a/*b*/c?d=1,2',
      escaped: 'hello " // world, }',
    });
  });

  it('keeps invalid JSON throwing SyntaxError', () => {
    expect(() => parseJsonc('{ invalid json')).toThrow(SyntaxError);
    expect(stripJsonCommentsAndTrailingCommas('{"a": [1,]}')).toBe('{"a": [1]}');
  });

  it.each(['{"flag":true} /* missing end', '{"flag":tr/* comment */ue}', '{"items":[,]}'])(
    'rejects malformed JSONC: %s',
    (content) => expect(() => parseJsonc(content)).toThrow(SyntaxError),
  );
});
