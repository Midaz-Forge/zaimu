#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/248348f98b17e374dc6c23eb26ec872c7793896f461e619dba21a4377edc706b/contract';
import startContract from '../../snapshots/248348f98b17e374dc6c23eb26ec872c7793896f461e619dba21a4377edc706b/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d1a535ebf61faa4a9fc6cfd8f5546211a0bf53944f4baa742a55bc914139bc8d/contract';
import endContract from '../../snapshots/d1a535ebf61faa4a9fc6cfd8f5546211a0bf53944f4baa742a55bc914139bc8d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Contact',
        column: col('recipientAlias', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Contact',
        column: col('requesterAlias', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
      rawSql({
        id: 'contacts.backfillAliases',
        invariantId: 'contacts.backfillAliases.v1',
        label: 'Copy debt person nicknames into existing contacts',
        operationClass: 'data', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Fill contact aliases from accepted debt people', sql: readFileSync(new URL('./backfill.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
