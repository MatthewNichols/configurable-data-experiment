import type { EntityDef } from '@cde/sdk';

export interface CoreEntityDef extends EntityDef {
  name: string;
  pluralLabel: string;
  path: string;
  table: string;
  delegate: string;
}

/**
 * The "standard data" every install has. Columns here must match prisma/core.prisma.
 * Modules add to these entities; they never edit them.
 */
export const coreEntities: CoreEntityDef[] = [
  {
    name: 'Customer',
    label: 'Customer',
    pluralLabel: 'Customers',
    path: 'customers',
    table: 'Customer',
    delegate: 'customer',
    icon: 'pi pi-users',
    titleFields: ['firstName', 'lastName'],
    fields: {
      firstName: { type: 'string', label: 'First name', required: true, searchable: ['text', 'filter'], list: true },
      lastName: { type: 'string', label: 'Last name', required: true, searchable: ['text', 'filter'], list: true },
      email: { type: 'string', label: 'Email', searchable: ['text', 'filter'], list: true },
      phone: { type: 'string', label: 'Phone', searchable: 'text' },
      notes: { type: 'text', label: 'Notes', searchable: 'text' },
    },
  },
  {
    name: 'Car',
    label: 'Car',
    pluralLabel: 'Cars',
    path: 'cars',
    table: 'Car',
    delegate: 'car',
    icon: 'pi pi-car',
    titleFields: ['year', 'make', 'model'],
    fields: {
      vin: { type: 'string', label: 'VIN', required: true, maxLength: 17, searchable: ['text', 'filter'], list: true },
      make: { type: 'string', label: 'Make', required: true, searchable: ['text', 'filter'], list: true },
      model: { type: 'string', label: 'Model', required: true, searchable: ['text', 'filter'], list: true },
      year: { type: 'int', label: 'Year', required: true, min: 1900, max: 2100, searchable: ['filter', 'range'], list: true },
      color: { type: 'string', label: 'Colour', searchable: 'filter' },
      customerId: { type: 'reference', ref: 'Customer', label: 'Owner', searchable: 'filter', list: true },
    },
  },
  {
    name: 'User',
    label: 'User',
    pluralLabel: 'Users',
    path: 'users',
    table: 'User',
    delegate: 'user',
    icon: 'pi pi-user',
    titleFields: ['name'],
    fields: {
      name: { type: 'string', label: 'Name', required: true, searchable: ['text', 'filter'], list: true },
      email: { type: 'string', label: 'Email', required: true, searchable: ['text', 'filter'], list: true },
    },
  },
];
