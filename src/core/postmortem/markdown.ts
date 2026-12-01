import type { Claim, PostmortemStructure } from './types';

const NONE = '_Nothing citable was found._';

const cite = (c: Claim): string => `${c.text} ${c.citations.map((id) => `[${id}]`).join('')}`;

const bullets = (items: string[]): string => (items.length === 0 ? NONE : items.map((i) => `- ${i}`).join('\n'));

/** Renders the validated structure. Every claim carries its citation, and ticket text is sanitised before it gets here so it cannot imitate one. */
export function renderMarkdown(draft: PostmortemStructure): string {
  const hypotheses = draft.hypotheses.map((h, i) => `${i + 1}. ${cite(h)} (confidence ${h.confidence.toFixed(2)})`);
  return [
    `# Postmortem draft: ${draft.issueKey}`,
    '',
    '## Summary',
    bullets(draft.summary.map(cite)),
    '',
    '## Timeline',
    bullets(draft.timeline.map((t) => `${t.at ? `${t.at} ` : 'time unknown '}- ${cite(t)}`)),
    '',
    '## Contributing factors',
    bullets(draft.contributingFactors.map(cite)),
    '',
    '## Hypotheses (ranked)',
    hypotheses.length === 0 ? NONE : hypotheses.join('\n'),
    '',
    '## Remediation',
    bullets(draft.remediation.map(cite)),
    '',
    '## Follow-up actions',
    bullets(draft.followUps.map(cite)),
    '',
  ].join('\n');
}
