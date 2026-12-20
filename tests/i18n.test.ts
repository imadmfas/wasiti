import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ar from '../src/i18n/locales/ar.json';
import { num, t } from '../src/i18n';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const sources = sourceFiles('src').map((path) => ({ path, text: readFileSync(path, 'utf8') }));

describe('locale file', () => {
  it('defines every key the code asks for', () => {
    const keys = new Set(Object.keys(ar));
    const missing: string[] = [];
    for (const { path, text } of sources) {
      for (const m of text.matchAll(/\bt\(\s*'([^']+)'/g)) {
        if (!keys.has(m[1]!)) missing.push(`${path}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('has no unused keys', () => {
    const all = sources.map((s) => s.text).join('\n');
    const unused = Object.keys(ar).filter((key) => !all.includes(`'${key}'`) && !all.includes(`"${key}"`));
    expect(unused).toEqual([]);
  });

  it('keeps Arabic text out of the source code', () => {
    const offenders = sources.filter((s) => /[\u0600-\u06FF]/.test(s.text)).map((s) => s.path);
    expect(offenders).toEqual([]);
  });

  it('uses Western digits only', () => {
    for (const [key, value] of Object.entries(ar)) {
      expect(/[\u0660-\u0669\u06F0-\u06F9]/.test(value), key).toBe(false);
    }
  });
});

describe('formatting', () => {
  it('fills placeholders', () => {
    expect(t('unit.percent', { value: 40 })).toBe('40%');
  });
  it('formats numbers with Western digits', () => {
    expect(num(12.345, 1)).toBe('12.3');
    expect(num(Number.NaN)).toBe('–');
  });
});
