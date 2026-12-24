#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/20c9a73064cb785eb43d55095590386cf2f75c9e3b2b28c66f1805c7e18bb3a6/contract';
import startContract from '../../snapshots/20c9a73064cb785eb43d55095590386cf2f75c9e3b2b28c66f1805c7e18bb3a6/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d3f591773e3a3e594bca19770730c2d1b228ba359729ad15b11fec393e8eea17/contract';
import endContract from '../../snapshots/d3f591773e3a3e594bca19770730c2d1b228ba359729ad15b11fec393e8eea17/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CreditCardStatement',
        column: col('hasCustomDates', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
