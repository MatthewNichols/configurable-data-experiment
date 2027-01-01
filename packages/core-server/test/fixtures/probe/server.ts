import { defineServerModule, type RequestContext } from '@cde/sdk/server';

export default defineServerModule({
  register({ hooks, enrich, search, router }) {
    let seen: [string, string | null][] = [];
    const see = (point: string, request: RequestContext) => void seen.push([point, request.user?.name ?? null]);

    hooks.beforeSave('Car', (ctx) => see(`beforeSave:${ctx.op}`, ctx.request));
    hooks.afterSave('Car', (_car, ctx) => see(`afterSave:${ctx.op}`, ctx.request));
    hooks.beforeDelete('Car', (_car, request) => see('beforeDelete', request));
    enrich('Car', (_cars, request) => see('enrich', request));
    search.extend('Car', (qb, _filters, ctx) => {
      see('search', ctx.request);
      return qb;
    });

    /** what was seen since the last call */
    router.get('/seen', (req, res) => {
      res.json({ seen, route: req.cde.user });
      seen = [];
    });
  },
});
