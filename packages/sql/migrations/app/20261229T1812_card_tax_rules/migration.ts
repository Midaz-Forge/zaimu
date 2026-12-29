#!/usr/bin/env -S node
import { readFileSync } from 'node:fs';
import type { Contract as End } from '../../snapshots/2f50c5dc1793ad753e55bcd97353074f582b994f78dd2789d1c275dc9dc63320/contract';
import endContract from '../../snapshots/2f50c5dc1793ad753e55bcd97353074f582b994f78dd2789d1c275dc9dc63320/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6c5e61138f12d9e80c52f1b11fd3b16ff03781ea4706bf97e3a476ef52f9aa3c/contract';
import startContract from '../../snapshots/6c5e61138f12d9e80c52f1b11fd3b16ff03781ea4706bf97e3a476ef52f9aa3c/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'CardTaxRule',
        columns: [
          col('code', 'character varying(40)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 40 } },
          }),
          col('countryCode', 'character varying(2)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 2 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'character varying(3)', {
            notNull: true,
            default: lit('BRL'),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 3 } },
          }),
          col('descriptionPattern', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('exclusionPattern', 'character varying(200)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('isActive', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('name', 'character varying(100)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('ratePercent', 'numeric(9,4)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 9, scale: 4 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CardTaxRule',
        constraint: 'CardTaxRule_countryCode_currency_code_key',
        columns: ['countryCode', 'currency', 'code'],
      }),
      rawSql({
        id: 'cardTaxRule.brazilIofInternational',
        invariantId: 'cardTaxRule.brazilIofInternational.v1',
        label: 'Seed the Brazilian IOF international purchase rule',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Insert the Brazilian IOF rule when absent', sql: readFileSync(new URL('./seed-brazil-iof.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
