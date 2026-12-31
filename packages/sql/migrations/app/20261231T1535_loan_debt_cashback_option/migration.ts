#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/014538269f517259dcc38e9820216d7d22997bc7bc8f88aeca8cd2f40b0f0604/contract';
import endContract from '../../snapshots/014538269f517259dcc38e9820216d7d22997bc7bc8f88aeca8cd2f40b0f0604/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/16ae4af29b0907a0cabeb53fa1be44236f1316b6d592a95631c8d2f19015ceae/contract';
import startContract from '../../snapshots/16ae4af29b0907a0cabeb53fa1be44236f1316b6d592a95631c8d2f19015ceae/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Loan',
        column: col('deductCashbackFromDebt', 'bool', {
          notNull: true,
          default: lit(true),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
