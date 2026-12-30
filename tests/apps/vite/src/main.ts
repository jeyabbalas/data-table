import { createDataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

// No `await` at the top level: Vite 5's default build target refuses it.
void createDataTable({
  container: document.getElementById('table')!,
  source: '/data/trips.csv',
}).then((table) =>
  // Its header has the button that opens the column's edit panel.
  table.actions.addDerivedColumn({
    kind: 'expression',
    name: 'double_fare',
    expression: 'fare * 2',
  }),
);
