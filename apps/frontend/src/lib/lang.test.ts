import { describe, expect, test } from 'vitest';
import { pageLang, partLang } from './lang';

describe('pageLang', () => {
  test('nynorsk pages get nn, everything else nb', () => {
    expect(pageLang(true)).toBe('nn');
    expect(pageLang(false)).toBe('nb');
    expect(pageLang(undefined)).toBe('nb');
  });
});

describe('partLang', () => {
  test('marks a nynorsk card on a bokmål page', () => {
    expect(partLang(true, 'nb')).toBe('nn');
  });
  test('marks a bokmål card on a nynorsk page', () => {
    expect(partLang(false, 'nn')).toBe('nb');
  });
  test('leaves a card in the page language unmarked', () => {
    expect(partLang(false, 'nb')).toBeUndefined();
    expect(partLang(true, 'nn')).toBeUndefined();
  });
  test('leaves a card of unknown language unmarked', () => {
    expect(partLang(undefined, 'nb')).toBeUndefined();
    expect(partLang(undefined, 'nn')).toBeUndefined();
  });
  test('defaults the page to bokmål', () => {
    expect(partLang(true)).toBe('nn');
    expect(partLang(false)).toBeUndefined();
  });
});
