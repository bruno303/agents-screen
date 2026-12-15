import { describe, expect, it } from 'vitest';
import { basename, isInside, shortenHome, trimTrailingSlashes } from '../../src/domain/paths';

describe('paths', () => {
  it('trims trailing slashes but keeps root', () => {
    expect(trimTrailingSlashes('/a/b///')).toBe('/a/b');
    expect(trimTrailingSlashes('/')).toBe('/');
    expect(trimTrailingSlashes('//')).toBe('/');
    expect(trimTrailingSlashes('a')).toBe('a');
  });
  it('basename', () => {
    expect(basename('/a/b')).toBe('b');
    expect(basename('/a/b/')).toBe('b');
    expect(basename('/')).toBe('');
  });
  it('isInside boundaries', () => {
    expect(isInside('/a/b', '/a/b')).toBe(true);
    expect(isInside('/a/b', '/a/b/c')).toBe(true);
    expect(isInside('/a/b', '/a/bc')).toBe(false);
    expect(isInside('/a/b/', '/a/b/c')).toBe(true);
    expect(isInside('/a/b', '/a/b/')).toBe(true);
    expect(isInside('/', '/anything')).toBe(true);
    expect(isInside('/a/b', '/a')).toBe(false);
  });
  it('shortenHome', () => {
    expect(shortenHome('/home/x/y', '/home/x')).toBe('~/y');
    expect(shortenHome('/home/x', '/home/x')).toBe('~');
    expect(shortenHome('/home/xy/y', '/home/x')).toBe('/home/xy/y');
    expect(shortenHome('/etc', '/home/x')).toBe('/etc');
  });
});
