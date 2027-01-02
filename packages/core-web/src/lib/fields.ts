import { setFieldValue, type EntityRecord, type RegistryField } from '@cde/sdk';

/** A copy of the record with one field changed: FieldDisplay renders from a record, not a bare value. */
export function withValue(record: Partial<EntityRecord>, field: RegistryField, value: unknown): EntityRecord {
  const copy = JSON.parse(JSON.stringify(record)) as EntityRecord;
  setFieldValue(copy, field, value);
  return copy;
}
