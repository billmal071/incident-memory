import { TUNING_CASES, VALIDATION_CASES } from './cases.ts';
import { evaluate, renderTable } from './evaluate.ts';
import { TEST_CASES } from './test-cases.ts';

const SETS = { tuning: TUNING_CASES, validation: VALIDATION_CASES, test: TEST_CASES };
type SetName = keyof typeof SETS;

const flag = process.argv.indexOf('--set');
const requested = flag >= 0 ? process.argv[flag + 1] : 'all';
const names: SetName[] = requested === 'all' ? ['tuning', 'validation', 'test'] : [requested as SetName];
if (!names.every((n) => n in SETS)) {
  console.error(`unknown set "${requested}"; use tuning, validation, test or all`);
  process.exit(2);
}

console.log('Incident Memory retrieval eval over fictional seed data');
for (const name of names) {
  const report = await evaluate(SETS[name]);
  console.log(`\n## ${name} set (${report.cases} cases)\n`);
  console.log(renderTable(report));
  if (process.argv.includes('--per-case')) {
    for (const row of report.perCase.filter((r) => r.method === 'incident-memory')) {
      console.log(`- ${row.id}: similar=[${row.similar.join(', ')}] runbooks=[${row.runbooks.join(', ')}] changes=[${row.changes.join(', ')}]`);
    }
  }
}
