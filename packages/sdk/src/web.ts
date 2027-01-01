import type { ChangeEvent, EntityRecord, FieldConflicts, Registry, RegistryEntity } from './registry.ts';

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
export const clientId = Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 10)).join('');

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
 * Streams saved changes, optionally for one entity or record. The browser reconnects by itself but
 * events sent meanwhile are lost, so reload in `onOpen`, which runs on every (re)connection.
 * Returns a function that unsubscribes. Browsers allow about six open streams per host over HTTP/1.1.
 */
export function subscribeToChanges(
  filter: { entity?: string; id?: string },
  on: { change: (event: ChangeEvent) => void; open?: () => void },
): () => void {
  const source = new EventSource(`/api/events?${new URLSearchParams(filter as Record<string, string>)}`);
  source.onmessage = (m) => on.change(JSON.parse(m.data));
  source.onopen = () => on.open?.();
  return () => source.close();
}
