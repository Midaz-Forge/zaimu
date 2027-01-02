#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/45b5e2512dba6328f64a93c268c93a2df9f7aa92dad56e8cf26ba3a888e473b7/contract';
import startContract from '../../snapshots/45b5e2512dba6328f64a93c268c93a2df9f7aa92dad56e8cf26ba3a888e473b7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6d0f3b36c1c3dd4eb63eeeb2dec27e15c3bd8a0b6f42c74b08e792722ed67876/contract';
import endContract from '../../snapshots/6d0f3b36c1c3dd4eb63eeeb2dec27e15c3bd8a0b6f42c74b08e792722ed67876/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CashbackReward',
        column: col('international', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CashbackReward',
        column: col('yieldFixedRate', 'numeric(7,4)', {
          codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 7, scale: 4 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CashbackReward',
        column: col('yieldPeriod', '"CashbackYieldPeriod"', {
          codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'CashbackYieldPeriod' } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
