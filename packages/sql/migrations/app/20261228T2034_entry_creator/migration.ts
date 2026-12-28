#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/6ee8c1f231e39743c7615c87f08268012c1d15730736df37bf0cf9b8e5662320/contract';
import startContract from '../../snapshots/6ee8c1f231e39743c7615c87f08268012c1d15730736df37bf0cf9b8e5662320/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/916ca86b980a18ef12892c46f574ba6e321b5642054fdc71a39d9b6cfd668900/contract';
import endContract from '../../snapshots/916ca86b980a18ef12892c46f574ba6e321b5642054fdc71a39d9b6cfd668900/contract.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { Migration, MigrationCLI, col, fn, rawSql, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CreditPurchaseRecord',
        column: col('createdByUserId', 'character varying(36)', {
          default: fn(sql`NULLIF(current_setting('zaimu.request_user'::text, true), ''::text)`),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CreditRefundRecord',
        column: col('createdByUserId', 'character varying(36)', {
          default: fn(sql`NULLIF(current_setting('zaimu.request_user'::text, true), ''::text)`),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Transaction',
        column: col('createdByUserId', 'character varying(36)', {
          default: fn(sql`NULLIF(current_setting('zaimu.request_user'::text, true), ''::text)`),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      rawSql({
        id: 'transaction.backfillCreator',
        invariantId: 'transaction.backfillCreator.v1',
        label: 'Record who created the existing transfers between people',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Copy the linker of pairs created in one step', sql: readFileSync(new URL('./backfill.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
