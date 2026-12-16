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

describe('manifest app.rovo metadata', () => {
  const manifest = readFileSync(join(__dirname, '../../manifest.yml'), 'utf8');
  const rovo = manifest.match(/^app:\n(?:[ ]{2}.*\n)*?[ ]{2}rovo:\n((?:[ ]{4}.*\n)+)/m)?.[1] ?? '';
  const tag = rovo.match(/^ {4}tag: (\S+)$/m)?.[1] ?? '';
  const description = rovo.match(/^ {4}description: (.+)$/m)?.[1]?.replace(/^"|"$/g, '') ?? '';
  const keywords = [...(rovo.split(/^ {4}keywords:\n/m)[1] ?? '').matchAll(/^ {6}- (\S+)$/gm)].flatMap((m) => m[1] ?? []);

  it('is declared because the manifest uses rovo:mcp (required from 5 Jan 2027)', () => {
    expect(manifest).toMatch(/^ {2}rovo:mcp:$/m);
    expect(tag).not.toBe('');
  });

  it('respects the documented limits: tag 8, description 100, keywords 50 combined', () => {
    expect(tag.length).toBeLessThanOrEqual(8);
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(100);
    expect(keywords.length).toBeGreaterThan(0);
    expect(keywords.join('').length).toBeLessThanOrEqual(50);
  });
});
