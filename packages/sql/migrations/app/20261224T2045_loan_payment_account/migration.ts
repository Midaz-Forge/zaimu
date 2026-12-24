#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/49ee8b3725f5f7b589220a1ff4bc18a0b4abae9dcb184b29ee8c589649027bc9/contract';
import startContract from '../../snapshots/49ee8b3725f5f7b589220a1ff4bc18a0b4abae9dcb184b29ee8c589649027bc9/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ebdc5377c2c544ee52f45d928fc895088d9ac34649fe2be96c30bb3fc00e2bbb/contract';
import endContract from '../../snapshots/ebdc5377c2c544ee52f45d928fc895088d9ac34649fe2be96c30bb3fc00e2bbb/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Loan',
        column: col('paymentAccountId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'Loan',
        index: 'Loan_paymentAccountId_idx',
        columns: ['paymentAccountId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Loan',
        foreignKey: {
          name: 'Loan_paymentAccountId_fkey',
          columns: ['paymentAccountId'],
          references: { schema: 'public', table: 'FinancialAccount', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
