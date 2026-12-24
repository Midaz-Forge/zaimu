#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/49ee8b3725f5f7b589220a1ff4bc18a0b4abae9dcb184b29ee8c589649027bc9/contract';
import endContract from '../../snapshots/49ee8b3725f5f7b589220a1ff4bc18a0b4abae9dcb184b29ee8c589649027bc9/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d3f591773e3a3e594bca19770730c2d1b228ba359729ad15b11fec393e8eea17/contract';
import startContract from '../../snapshots/d3f591773e3a3e594bca19770730c2d1b228ba359729ad15b11fec393e8eea17/contract.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { Migration, MigrationCLI, col, lit, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.setDefault({
        schema: 'public',
        table: 'MonthlyBudget',
        column: col('amount', 'numeric(20,6)', {
          default: lit('0.000000'),
          codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 20, scale: 6 } },
        }),
      }),
      rawSql({
        id: 'monthlyBudget.zeroAmounts',
        label: 'Allow zero planned amounts on every monthly budget',
        operationClass: 'widening', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Replace the MonthlyBudget values check', sql: readFileSync(new URL('./values-check.sql', import.meta.url), 'utf8') }],
        postcheck: [{ description: 'The values check accepts zero', sql: `SELECT pg_get_constraintdef(oid) NOT LIKE '%amount > %' AS result FROM pg_constraint WHERE conname = 'MonthlyBudget_values_check'` }],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
