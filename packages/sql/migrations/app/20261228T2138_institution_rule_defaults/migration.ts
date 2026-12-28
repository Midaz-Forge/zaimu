#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4e192e8ce08f6dd760129e0cfe61d3942c0510c526853b127246768a4e826329/contract';
import startContract from '../../snapshots/4e192e8ce08f6dd760129e0cfe61d3942c0510c526853b127246768a4e826329/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6316e8753031b9f03a53c1431556a2fa993fec04c75daaebcee8900afefcfa51/contract';
import endContract from '../../snapshots/6316e8753031b9f03a53c1431556a2fa993fec04c75daaebcee8900afefcfa51/contract.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropDefault({ schema: 'public', table: 'FinancialInstitution', column: 'accountTypes' }),
      this.dropDefault({
        schema: 'public',
        table: 'FinancialInstitution',
        column: 'creditInstallmentRemainderOnFirst',
      }),
      this.dropDefault({
        schema: 'public',
        table: 'FinancialInstitution',
        column: 'creditStatementClosingInclusive',
      }),
      rawSql({
        id: 'financialInstitution.clearGuessedRules',
        invariantId: 'financialInstitution.clearGuessedRules.v1',
        label: 'Turn rules stored only because they are the default into "follows the default"',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Clear values equal to the default', sql: readFileSync(new URL('./backfill.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
