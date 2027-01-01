import { defineModule } from '@cde/sdk';

/** Test-only module that records which user every extension point sees, and extends and references User. */
export default defineModule({
  name: 'probe',
  server: './server.ts',
  extends: {
    User: { fields: { team: { type: 'string', searchable: 'filter' } } },
    Car: {
      fields: { rep: { type: 'reference', ref: 'User', searchable: 'filter' }, a: { type: 'int' }, b: { type: 'int' } },
      filters: { any: { type: 'bool' } },
    },
  },
});
