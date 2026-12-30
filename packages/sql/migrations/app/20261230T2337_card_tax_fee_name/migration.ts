#!/usr/bin/env -S node
import { readFileSync } from 'node:fs';
import type { Contract as Start } from '../../snapshots/abc7370023d5d480415f89a0eec11758a48eee96be06e79beb9fa2fe48ef2a52/contract';
import startContract from '../../snapshots/abc7370023d5d480415f89a0eec11758a48eee96be06e79beb9fa2fe48ef2a52/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d53381607d07f7cba4f27b55721ea3a81e393c28c3536236b018a69d2b8c1433/contract';
import endContract from '../../snapshots/d53381607d07f7cba4f27b55721ea3a81e393c28c3536236b018a69d2b8c1433/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CardTaxRule',
        column: col('feeName', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
      rawSql({
        id: 'cardTaxRule.brazilIofFeeName',
        invariantId: 'cardTaxRule.brazilIofFeeName.v1',
        label: 'Name the fee of the Brazilian IOF international purchase rule',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Set the standard fee name when absent', sql: readFileSync(new URL('./name-brazil-iof.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
