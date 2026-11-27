import { describe, expect, it } from 'vitest';
import { adfDoc } from './fakes';
import { adfToText, storageToText } from './text';

describe('adfToText', () => {
  it('joins paragraphs with newlines and inline text without separators', () => {
    const doc = adfDoc('Checkout 5xx after deploy', 'Rolled back');
    doc.content[0]!.content.push({ type: 'text', text: ' to v2' });
    expect(adfToText(doc)).toBe('Checkout 5xx after deploy to v2\nRolled back');
  });

  it('renders hard breaks, list items and code blocks as separate lines', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'c' }] }] }] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'd' }] },
      ],
    };
    expect(adfToText(doc)).toBe('a\nb\nc\nd');
  });

  it('returns plain strings unchanged and empty text for null or unknown shapes', () => {
    expect(adfToText('plain')).toBe('plain');
    expect(adfToText(null)).toBe('');
    expect(adfToText({ nope: 1 })).toBe('');
  });
});

describe('storageToText', () => {
  it('strips tags, turns block ends into newlines and decodes common entities', () => {
    expect(storageToText('<h2>Steps</h2><ol><li>Check &amp; renew</li><li>Reload&nbsp;LB</li></ol><p>&lt;done&gt;</p>')).toBe(
      'Steps\nCheck & renew\nReload LB\n<done>',
    );
  });
});
