import { describe, expect, it } from 'vitest';
import { stem, tokenize } from './text.ts';

describe('stem', () => {
  it('strips common English suffixes', () => {
    expect(stem('failures')).toBe('failure');
    expect(stem('failing')).toBe('fail');
    expect(stem('expired')).toBe('expir');
    expect(stem('queries')).toBe('query');
  });

  it('leaves short words and double-s endings alone', () => {
    expect(stem('dns')).toBe('dns');
    expect(stem('access')).toBe('access');
  });
});

describe('tokenize', () => {
  it('lowercases, splits on punctuation and drops stopwords', () => {
    expect(tokenize('The Checkout-API is DOWN!')).toEqual(['checkout', 'api', 'down']);
  });

  it('keeps alphanumeric tokens such as 5xx and version numbers split on dots', () => {
    expect(tokenize('5xx after v2.14')).toEqual(['5xx', 'v2', '14']);
  });

  it('stems words by default', () => {
    expect(tokenize('requests failing')).toEqual(['request', 'fail']);
  });

  it('maps synonyms to one canonical term only when asked', () => {
    expect(tokenize('TLS cert expired', { synonyms: true })).toEqual(['cert', 'cert', 'expire']);
    expect(tokenize('TLS cert expired')).toEqual(['tls', 'cert', 'expir']);
  });

  it('joins split phrases such as "roll back" and "timed out" when synonyms are on', () => {
    expect(tokenize('Rolled back, requests timed out on sign-in', { synonyms: true })).toEqual(['rollback', 'request', 'timeout', 'login']);
  });

  it('maps HTTP 5xx status codes together when synonyms are on', () => {
    expect(tokenize('502 and 503 errors', { synonyms: true })).toEqual(['5xx', '5xx', 'error']);
  });
});
