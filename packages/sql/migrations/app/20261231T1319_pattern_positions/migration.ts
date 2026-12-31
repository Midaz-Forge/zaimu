#!/usr/bin/env -S node
import { readFileSync } from 'node:fs';
import type { Contract as End } from '../../snapshots/16ae4af29b0907a0cabeb53fa1be44236f1316b6d592a95631c8d2f19015ceae/contract';
import endContract from '../../snapshots/16ae4af29b0907a0cabeb53fa1be44236f1316b6d592a95631c8d2f19015ceae/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/4a115524060a9252e62d7686b0088f53dda6ace83d44aeb29e3b5aed7e72056b/contract';
import startContract from '../../snapshots/4a115524060a9252e62d7686b0088f53dda6ace83d44aeb29e3b5aed7e72056b/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CardTaxRule',
        column: col('descriptionPosition', 'character varying(16)', {
          notNull: true,
          default: lit('CONTAINS'),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CardTaxRule',
        column: col('exclusionPosition', 'character varying(16)', {
          notNull: true,
          default: lit('CONTAINS'),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'StorePattern',
        column: col('position', 'character varying(16)', {
          notNull: true,
          default: lit('CONTAINS'),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'StoreRule',
        column: col('position', 'character varying(16)', {
          notNull: true,
          default: lit('CONTAINS'),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
        }),
      }),
      rawSql({
        id: 'patternPositions.backfill',
        invariantId: 'patternPositions.backfill.v1',
        label: 'Backfill match positions of store rules, patterns and proposals',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Keep existing store rules and patterns matching as before', sql: readFileSync(new URL('./backfill-pattern-positions.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
      this.dropColumn({ schema: 'public', table: 'StoreRule', column: 'prefix' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
