import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function declaredScopes(): string[] {
  const manifest = readFileSync(join(__dirname, '../../manifest.yml'), 'utf8');
  const block = manifest.split(/^permissions:\n\s+scopes:\n/m)[1] ?? '';
  return [...block.matchAll(/^\s+- (\S+)$/gm)].flatMap((m) => m[1] ?? []);
}

describe('manifest scopes', () => {
  it('declares the read, write and delete object scopes the graph:connector module requires', () => {
    expect(declaredScopes()).toEqual(expect.arrayContaining(['read:object:jira', 'write:object:jira', 'delete:object:jira']));
  });
});
