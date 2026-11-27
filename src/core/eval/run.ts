import { evaluate, renderTable } from './evaluate.ts';

const report = await evaluate();
console.log(`Incident Memory retrieval eval: ${report.cases} golden cases over fictional seed data\n`);
console.log(renderTable(report));
console.log('\nPer-case top results for incident-memory:');
for (const row of report.perCase.filter((r) => r.method === 'incident-memory')) {
  console.log(`- ${row.id}: similar=[${row.similar.join(', ')}] runbooks=[${row.runbooks.join(', ')}] changes=[${row.changes.join(', ')}]`);
}
