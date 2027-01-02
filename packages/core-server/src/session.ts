import { Router, type CookieOptions, type Request } from 'express';
import type { Registry } from '@cde/sdk';
import { ANONYMOUS, ValidationError, type RequestContext } from '@cde/sdk/server';
import type { EntityService } from './entities/service.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CLIENT = /^[\w-]{1,64}$/;
// No `secure`: the demo stacks are served over plain HTTP.
const COOKIE: CookieOptions = { httpOnly: true, sameSite: 'lax', path: '/' };
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export const parseClientId = (v: unknown) => (typeof v === 'string' && CLIENT.test(v) ? v : null);

/**
 * Sets `req.cde` for every route mounted after it, and serves /session. A user is picked, not
 * authenticated: requests without a valid session continue anonymously.
 */
export function sessionRouter(registry: Registry, prisma: any, service: EntityService): Router {
  // Cookies ignore ports, so installs sharing a host need distinct names.
  const cookieName = `cde_session_${registry.customer.name.replace(/[^\w-]/g, '_')}`;
  const router = Router();

  const load = async (id: string | undefined): Promise<Omit<RequestContext, 'clientId'>> => {
    if (!id || !UUID.test(id)) return ANONYMOUS;
    const session = await prisma.session.findUnique({ where: { id }, include: { user: true } });
    if (!session) return ANONYMOUS;
    return { sessionId: session.id, user: service.toRecord(service.entity('User'), session.user) as RequestContext['user'] };
  };
  const end = async (req: Request) => {
    if (req.cde.sessionId) await prisma.session.deleteMany({ where: { id: req.cde.sessionId } });
  };

  router.use(async (req, _res, next) => {
    req.cde = { ...(await load(readCookie(req, cookieName))), clientId: parseClientId(req.get('x-cde-client')) };
    next();
  });

  router.get('/session', (req, res) => {
    res.json({ user: req.cde.user });
  });
  router.post('/session', async (req, res) => {
    const userId = req.body?.userId;
    const user = typeof userId === 'string' && UUID.test(userId) && (await prisma.user.findUnique({ where: { id: userId } }));
    if (!user) throw new ValidationError('Validation failed', { userId: 'User not found' });
    await end(req);
    const session = await prisma.session.create({ data: { userId: user.id } });
    res.cookie(cookieName, session.id, { ...COOKIE, maxAge: MAX_AGE });
    res.status(201).json({ user: service.toRecord(service.entity('User'), user) });
  });
  router.delete('/session', async (req, res) => {
    await end(req);
    res.clearCookie(cookieName, COOKIE);
    res.status(204).end();
  });
  return router;
}
