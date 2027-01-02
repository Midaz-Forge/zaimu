#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/6f54640529dcd67f2363ae38cc28ef9b68d765bab5b08f305de9de86968c55d2/contract';
import startContract from '../../snapshots/6f54640529dcd67f2363ae38cc28ef9b68d765bab5b08f305de9de86968c55d2/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/cb8801afd59695e239c0a3a4480369754abe445adc1acf645cba908c8bd62363/contract';
import endContract from '../../snapshots/cb8801afd59695e239c0a3a4480369754abe445adc1acf645cba908c8bd62363/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'DebtConnectionStatus',
        value: 'ENDED',
      }),
      this.addColumn({
        schema: 'public',
        table: 'Contact',
        column: col('directInviteById', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'DataShare',
        column: col('contactId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'DebtConnection',
        column: col('contactId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'DebtPerson',
        column: col('contactId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      rawSql({
        id: 'contacts.rootBackfill',
        invariantId: 'contacts.rootBackfill.v1',
        label: 'Link every share, debt connection and debt person to one Contact per pair',
        operationClass: 'data', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Create and link the root Contact rows', sql: readFileSync(new URL('./backfill.sql', import.meta.url), 'utf8') }],
        postcheck: [
          { description: 'Every share has a contact', sql: `SELECT NOT EXISTS (SELECT 1 FROM public."DataShare" WHERE "contactId" IS NULL) AS result` },
          { description: 'Every debt connection has a contact', sql: `SELECT NOT EXISTS (SELECT 1 FROM public."DebtConnection" WHERE "contactId" IS NULL) AS result` },
        ],
      }),
      this.setNotNull({ schema: 'public', table: 'DataShare', column: 'contactId' }),
      this.setNotNull({ schema: 'public', table: 'DebtConnection', column: 'contactId' }),
      this.createIndex({
        schema: 'public',
        table: 'DataShare',
        index: 'DataShare_contactId_idx',
        columns: ['contactId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DebtConnection',
        index: 'DebtConnection_contactId_key',
        columns: ['contactId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'DebtPerson',
        index: 'DebtPerson_contactId_idx',
        columns: ['contactId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DebtPerson',
        index: 'DebtPerson_userId_contactId_key',
        columns: ['userId', 'contactId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'DebtPerson',
        index: 'DebtPerson_userId_normalizedName_idx',
        columns: ['userId', 'normalizedName'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DataShare',
        foreignKey: {
          name: 'DataShare_contactId_fkey',
          columns: ['contactId'],
          references: { schema: 'public', table: 'Contact', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DebtConnection',
        foreignKey: {
          name: 'DebtConnection_contactId_fkey',
          columns: ['contactId'],
          references: { schema: 'public', table: 'Contact', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DebtPerson',
        foreignKey: {
          name: 'DebtPerson_contactId_fkey',
          columns: ['contactId'],
          references: { schema: 'public', table: 'Contact', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'DebtPerson',
        constraint: 'DebtPerson_connectionId_fkey',
        kind: 'foreignKey',
      }),
      this.dropIndex({
        schema: 'public',
        table: 'DebtPerson',
        index: 'DebtPerson_connectionId_idx',
      }),
      this.dropColumn({ schema: 'public', table: 'DebtPerson', column: 'connectionId' }),
      this.dropIndex({
        schema: 'public',
        table: 'DebtPerson',
        index: 'DebtPerson_userId_normalizedName_key',
      }),
      rawSql({
        id: 'contacts.rootGuards',
        invariantId: 'contacts.rootGuards.v1',
        label: 'Enforce the Contact root pair, local debt names and statuses',
        operationClass: 'additive', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Create pair indexes, status check and child guards', sql: readFileSync(new URL('./contact-root.sql', import.meta.url), 'utf8') }],
        postcheck: [
          { description: 'The child guard function is present', sql: `SELECT to_regprocedure('public.zaimu_contact_child_guard()') IS NOT NULL AS result` },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
