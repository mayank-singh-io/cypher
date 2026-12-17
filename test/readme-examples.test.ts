import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import * as api from 'india-pii';

/**
 * The package README is documentation people paste from, so every example in it is run
 * here and its stated output compared with what actually happens.
 *
 * Two conventions in the README make that possible:
 *   - a comment at the start of a line, after a console.log, is the expected output;
 *   - a trailing `// true` or `// false` after a statement is the expected value of it.
 * An example that follows neither is only run, not compared, which is why the final test insists
 * on a minimum number of checked examples: a README rewrite that quietly dropped the
 * convention would otherwise pass with nothing tested.
 */
// A Windows checkout may have turned the README's line endings into CRLF, and every pattern
// below assumes LF. Without this, a clone on Windows finds no examples at all.
const README = readFileSync(new URL('../packages/detect/README.md', import.meta.url), 'utf8').replace(
  /\r\n/g,
  '\n',
);
const blocks = [...README.matchAll(/```(?:ts|js)\n([\s\S]*?)```/g)].map((m) => m[1]!);

/** `import { a, type B } from 'india-pii'` becomes a destructure of the real module. */
function stripImports(code: string): string {
  return code.replace(/import \{([^}]*)\} from 'india-pii';\n?/g, (_, names: string) => {
    const kept = names
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n && !n.startsWith('type '));
    return kept.length > 0 ? `const { ${kept.join(', ')} } = api;\n` : '';
  });
}

const names = Object.keys(api);
const values = Object.values(api);
const evaluate = (expr: string): unknown => new Function(...names, `return (${expr});`)(...values);

let checked = 0;

describe('README examples', () => {
  blocks.forEach((block, i) => {
    const expectedOutput = block
      .split('\n')
      .filter((l) => l.startsWith('//'))
      .map((l) => l.replace(/^\/\/ ?/, ''));
    const hasLog = /console\.log\(/.test(block);
    const inline = [...block.matchAll(/^(.+?);\s*\/\/\s*(true|false)\b.*$/gm)].map((m) => ({
      expr: m[1]!,
      want: m[2] === 'true',
    }));

    if (hasLog || /require\(/.test(block)) {
      it(`block ${i + 1}: runs, and prints what the README says it prints`, () => {
        const out: string[] = [];
        const fakeConsole = {
          log: (...args: unknown[]) =>
            out.push(args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' ')),
        };
        const require = (id: string) => {
          if (id !== 'india-pii') throw new Error(`README requires ${id}`);
          return api;
        };
        new Function('api', 'console', 'require', stripImports(block))(api, fakeConsole, require);
        expect(out.length > 0 ? out.join('\n').split('\n') : []).toEqual(hasLog ? expectedOutput : []);
        checked++;
      });
    }

    for (const { expr, want } of inline) {
      it(`block ${i + 1}: ${expr} is ${want}`, () => {
        expect(evaluate(expr)).toBe(want);
        checked++;
      });
    }
  });

  it('still checks a meaningful number of examples', () => {
    // 3 output blocks (detect, redact, CommonJS) and 8 inline validate lines.
    expect(checked).toBeGreaterThanOrEqual(11);
  });
});
