#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/7f2d2bb5ab9482ab7457cc7fcc059b31c6ff1de8116cf65a0cac18202a971b82/contract';
import endContract from '../../snapshots/7f2d2bb5ab9482ab7457cc7fcc059b31c6ff1de8116cf65a0cac18202a971b82/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b33be682169022946624672cb8fe7e8d8f4ad320046536ea9a5a1fd59f1f6a2c/contract';
import startContract from '../../snapshots/b33be682169022946624672cb8fe7e8d8f4ad320046536ea9a5a1fd59f1f6a2c/contract.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

const file = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CreditStatementCharge',
        column: col('refundedChargeId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'CreditStatementCharge',
        index: 'CreditStatementCharge_refunded_charge_idx',
        columns: ['refundedChargeId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CreditStatementCharge',
        foreignKey: {
          name: 'CreditStatementCharge_refundedChargeId_fkey',
          columns: ['refundedChargeId'],
          references: { schema: 'public', table: 'CreditStatementCharge', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      rawSql({
        id: 'creditCharge.signedRefundAmounts',
        label: 'Only charge refunds are negative',
        operationClass: 'widening', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Replace the positive amount check with a sign check', sql: file('./charge-sign.sql') }],
        postcheck: [{ description: 'The sign check exists', sql: `SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CreditStatementCharge_amount_sign') AS result` }],
      }),
      rawSql({
        id: 'credit.entryViewWithChargeRefunds',
        label: 'Report charge refunds as refunds in CreditEntry',
        operationClass: 'widening', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Replace CreditEntry', sql: file('./credit-entry.sql') }],
        postcheck: [{ description: 'CreditEntry reads refundedChargeId', sql: `SELECT pg_get_viewdef('public."CreditEntry"') LIKE '%refundedChargeId%' AS result` }],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
