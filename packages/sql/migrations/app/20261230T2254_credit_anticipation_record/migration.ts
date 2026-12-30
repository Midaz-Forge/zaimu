#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/abc7370023d5d480415f89a0eec11758a48eee96be06e79beb9fa2fe48ef2a52/contract';
import endContract from '../../snapshots/abc7370023d5d480415f89a0eec11758a48eee96be06e79beb9fa2fe48ef2a52/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c4b6bd05c1e816f21490817b5a8d6f42523fa9c258f9e6deaa82a437c0956b30/contract';
import startContract from '../../snapshots/c4b6bd05c1e816f21490817b5a8d6f42523fa9c258f9e6deaa82a437c0956b30/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, rawSql, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        columns: [
          col('anticipationDate', 'date', {
            notNull: true,
            codecRef: { codecId: 'pg/date-string@1' },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('externalId', 'character varying(200)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('installments', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('purchaseId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('refundId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('statementId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'], { name: 'CreditAnticipationRecord_pkey' })],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        constraint: 'CreditAnticipationRecord_externalId_key',
        columns: ['externalId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        index: 'CreditAnticipationRecord_purchaseId_idx',
        columns: ['purchaseId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        index: 'CreditAnticipationRecord_refundId_idx',
        columns: ['refundId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        index: 'CreditAnticipationRecord_statementId_idx',
        columns: ['statementId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        foreignKey: {
          name: 'CreditAnticipationRecord_purchaseId_fkey',
          columns: ['purchaseId'],
          references: { schema: 'public', table: 'CreditPurchaseRecord', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        foreignKey: {
          name: 'CreditAnticipationRecord_refundId_fkey',
          columns: ['refundId'],
          references: { schema: 'public', table: 'CreditRefundRecord', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CreditAnticipationRecord',
        foreignKey: {
          name: 'CreditAnticipationRecord_statementId_fkey',
          columns: ['statementId'],
          references: { schema: 'public', table: 'CreditCardStatement', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      rawSql({
        id: 'creditAnticipation.ownershipGuard',
        label: 'Guard anticipations by the owner of their purchase',
        operationClass: 'additive', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Attach the ownership guard', sql: `CREATE TRIGGER zaimu_ownership_guard BEFORE INSERT OR UPDATE OR DELETE ON public."CreditAnticipationRecord" FOR EACH ROW EXECUTE FUNCTION public.zaimu_ownership_guard()` }],
        postcheck: [{ description: 'The guard is attached', sql: `SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'zaimu_ownership_guard' AND tgrelid = 'public."CreditAnticipationRecord"'::regclass) AS result` }],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
