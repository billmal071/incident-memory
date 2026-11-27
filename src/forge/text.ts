const BLOCK_TYPES = new Set(['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'panel', 'tableRow', 'rule']);

export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node;
  return lines(node).join('\n').replace(/\n{2,}/g, '\n').trim();
}

function lines(node: unknown): string[] {
  if (typeof node !== 'object' || node === null) return [];
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === 'text') return [n.text ?? ''];
  if (n.type === 'hardBreak') return ['\n'];
  const inner = (n.content ?? []).flatMap(lines).join('');
  return BLOCK_TYPES.has(n.type ?? '') ? [`${inner}\n`] : [inner];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function storageToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|tr|div|pre|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => ENTITIES[name]!)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join('\n');
}
