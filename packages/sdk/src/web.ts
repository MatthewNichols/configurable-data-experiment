import type { ChangeEvent, EntityRecord, FieldConflicts, RecordEditor, Registry, RegistryEntity } from './registry.ts';

/**
 * Named slots the core UI renders. `<Entity>` is the entity name, e.g. `Car.detail.tabs`.
 *  - `app.dashboard`           widgets on the home page            props: { registry }
 *  - `<Entity>.detail.tabs`    extra tabs on the detail page        props: { entity, record, registry }
 *  - `<Entity>.detail.aside`   panels beside the detail fields      props: { entity, record, registry }
 *  - `<Entity>.list.actions`   buttons in the list toolbar          props: { entity, registry }
 */
export type SlotName = 'app.dashboard' | `${string}.detail.tabs` | `${string}.detail.aside` | `${string}.list.actions`;

export interface SlotProps {
  registry: Registry;
  entity?: RegistryEntity;
  record?: EntityRecord;
}

/**
 * Whole-page overrides, keyed `<Entity>.<kind>`, e.g. `Garage.detail`. The component replaces the
 * generic list / detail / form page for that entity and receives `PageProps`.
 * (`form` serves both /new and /:id/edit; `id` is absent when creating.)
 */
export type PageKind = 'list' | 'detail' | 'form';
export type PageName = `${string}.${PageKind}`;

export interface PageProps {
  entity: RegistryEntity;
  registry: Registry;
  id?: string;
}

export interface SlotContribution {
  id: string;
  title?: string;
  /** a Vue component (kept as unknown so the SDK has no Vue dependency) */
  component: unknown;
  order?: number;
}

export interface WebModule {
  slots?: Partial<Record<SlotName, SlotContribution[]>>;
  routes?: Array<{ path: string; name?: string; component: unknown; label?: string }>;
  nav?: Array<{ label: string; to: string; icon?: string }>;
  pages?: Partial<Record<PageName, unknown>>;
  /** Custom read-only renderers keyed by `<Entity>.<fieldKey>`, e.g. `Customer.loyalty.tier` */
  fieldRenderers?: Record<string, unknown>;
}

export function defineWebModule(mod: WebModule): WebModule {
  return mod;
}

/** Small JSON fetch helper for module UIs; throws `ApiError` with field errors on 4xx/5xx. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fieldErrors: Record<string, string> = {},
    /** set when a PATCH clashes with someone else's change */
    readonly conflicts?: FieldConflicts,
  ) {
    super(message);
  }
}

/** Identifies this page load. Not `crypto.randomUUID`, which plain-HTTP hosts other than localhost lack. */
const randomId = () => Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 10)).join('');
export const clientId = randomId();

export async function apiFetch<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers: { 'x-cde-client': clientId, ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText, data?.fieldErrors, data?.conflicts);
  return data as T;
}

/**
 * Streams this page has open. The server cannot rely on the connection to tell it we have gone (a proxy
 * may keep its half open), so we say when we close one, and report in meanwhile in case we never get to.
 */
const openStreams = new Set<string>();
let reporting: ReturnType<typeof setInterval> | undefined;
function tellServer(what: 'close' | 'alive', streams: string[]) {
  if (!streams.length) return;
  // keepalive lets it finish after the page is gone; a failure is covered by the server's own timeout
  void fetch(`/api/events/${what}`, {
    method: 'POST',
    keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ streams }),
  }).catch(() => {});
}
function startReporting() {
  if (reporting) return;
  reporting = setInterval(() => tellServer('alive', [...openStreams]), 30_000);
  // tab closed, reloaded or left; if the browser brings the page back, its streams reconnect
  window.addEventListener('pagehide', () => tellServer('close', [...openStreams]));
}

/**
 * Streams saved changes, optionally for one entity or record. The browser reconnects by itself but
 * events sent meanwhile are lost, so reload in `onOpen`, which runs on every (re)connection.
 * With an entity and id, `editors` gets everyone editing that record, this page included, on connecting
 * and whenever it changes; `editing` adds this page to that list until it unsubscribes.
 * Returns a function that unsubscribes. Browsers allow about six open streams per host over HTTP/1.1.
 */
export function subscribeToChanges(
  { editing, ...filter }: { entity?: string; id?: string; editing?: boolean },
  on: { change: (event: ChangeEvent) => void; open?: () => void; editors?: (editors: RecordEditor[]) => void },
): () => void {
  const stream = randomId();
  openStreams.add(stream);
  startReporting();
  const source = new EventSource(`/api/events?${new URLSearchParams({ ...filter, client: clientId, stream, ...(editing ? { editing: '1' } : {}) })}`);
  source.onmessage = (m) => on.change(JSON.parse(m.data));
  source.addEventListener('editors', (m) => on.editors?.(JSON.parse(m.data)));
  source.onopen = () => on.open?.();
  return () => {
    source.close();
    if (openStreams.delete(stream)) tellServer('close', [stream]);
  };
}
