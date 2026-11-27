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

  it('maps release phrasing such as "new build" and "went live" to deploy', () => {
    expect(tokenize('The new build went live', { synonyms: true })).toEqual(['deploy', 'deploy']);
    expect(tokenize('since the new version went out', { synonyms: true })).toEqual(['deploy', 'deploy']);
  });

  it('maps browser and handshake certificate phrasing to cert, not to connection', () => {
    expect(tokenize('Your connection is not private', { synonyms: true })).toEqual(['cert']);
    expect(tokenize('cannot open a secure connection; handshake failures', { synonyms: true })).toEqual(['cannot', 'open', 'cert', 'cert', 'failure']);
  });

  it('maps validity-window phrasing to expire', () => {
    expect(tokenize('outside its validity dates, no longer valid, lapsed', { synonyms: true })).toEqual(['outside', 'expire', 'date', 'expire', 'expire']);
  });

  it('maps client-limit phrasing to one connection-limit concept', () => {
    expect(tokenize('too many clients already; at its client limit', { synonyms: true })).toEqual(['connlimit', 'already', 'connlimit']);
    expect(tokenize('remaining connection slots are reserved', { synonyms: true })).toEqual(['remain', 'connlimit', 'reserv']);
  });

  it('maps HTTP 5xx status codes together when synonyms are on', () => {
    expect(tokenize('502 and 503 errors', { synonyms: true })).toEqual(['5xx', '5xx', 'error']);
  });
});
