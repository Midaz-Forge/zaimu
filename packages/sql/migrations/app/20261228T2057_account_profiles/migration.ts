#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4e192e8ce08f6dd760129e0cfe61d3942c0510c526853b127246768a4e826329/contract';
import endContract from '../../snapshots/4e192e8ce08f6dd760129e0cfe61d3942c0510c526853b127246768a4e826329/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/916ca86b980a18ef12892c46f574ba6e321b5642054fdc71a39d9b6cfd668900/contract';
import startContract from '../../snapshots/916ca86b980a18ef12892c46f574ba6e321b5642054fdc71a39d9b6cfd668900/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      rawSql({
        id: 'institutions.profileRuleOverrides',
        invariantId: 'institutions.profileRuleOverrides.v1',
        label: 'Keep in each institution profile only the rules that differ, where not done yet',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Reduce complete profile rules to their differences once', sql: readFileSync(new URL('./profile-rule-overrides.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
      this.createTable({
        schema: 'public',
        table: 'FinancialAccountProfileChange',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('effectiveDate', 'date', {
            notNull: true,
            codecRef: { codecId: 'pg/date-string@1' },
          }),
          col('financialAccountId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('institutionProfileId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('yieldProfileId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'YieldProfile',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('institutionId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('name', 'character varying(100)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('yieldFixedRate', 'numeric(7,4)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 7, scale: 4 } },
          }),
          col('yieldPeriod', '"FinancialAccountYieldPeriod"', {
            codecRef: {
              codecId: 'pg/enum@1',
              typeParams: { typeName: 'FinancialAccountYieldPeriod' },
            },
          }),
          col('yieldReferencePercentage', 'numeric(7,4)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 7, scale: 4 } },
          }),
          col('yieldReferenceType', '"ReferenceRateType"', {
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'ReferenceRateType' } },
          }),
          col('yieldTaxIds', 'character varying(36)[]', {
            notNull: true,
            default: lit([]),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 }, many: true },
          }),
          col('yieldTaxModes', 'json', { codecRef: { codecId: 'pg/json@1' } }),
          col('yieldTaxRate', 'numeric(5,2)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 5, scale: 2 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'YieldProfile_yieldTaxIds_elem_not_null_6844033d',
            sql`array_position("yieldTaxIds", NULL) IS NULL`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'FinancialAccountProfileChange',
        constraint: 'FinancialAccountProfileChange_financialAccountId_effectiveDate_',
        columns: ['financialAccountId', 'effectiveDate'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'YieldProfile',
        constraint: 'YieldProfile_userId_name_key',
        columns: ['userId', 'name'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'FinancialAccountProfileChange',
        index: 'FinancialAccountProfileChange_institutionProfileId_idx_01e4e62a',
        columns: ['institutionProfileId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'FinancialAccountProfileChange',
        index: 'FinancialAccountProfileChange_yieldProfileId_idx_f7796e44',
        columns: ['yieldProfileId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'YieldProfile',
        index: 'YieldProfile_institutionId_idx_bab0e331',
        columns: ['institutionId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'FinancialAccountProfileChange',
        foreignKey: {
          name: 'FinancialAccountProfileChange_financialAccountId_fkey',
          columns: ['financialAccountId'],
          references: { schema: 'public', table: 'FinancialAccount', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'FinancialAccountProfileChange',
        foreignKey: {
          name: 'FinancialAccountProfileChange_institutionProfileId_fkey',
          columns: ['institutionProfileId'],
          references: { schema: 'public', table: 'FinancialInstitutionProfile', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'FinancialAccountProfileChange',
        foreignKey: {
          name: 'FinancialAccountProfileChange_yieldProfileId_fkey',
          columns: ['yieldProfileId'],
          references: { schema: 'public', table: 'YieldProfile', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'YieldProfile',
        foreignKey: {
          name: 'YieldProfile_institutionId_fkey',
          columns: ['institutionId'],
          references: { schema: 'public', table: 'FinancialInstitution', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'YieldProfile',
        foreignKey: {
          name: 'YieldProfile_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
