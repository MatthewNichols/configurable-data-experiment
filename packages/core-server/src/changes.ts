import type { Response } from 'express';
import type { ChangeEvent, RecordEditor } from '@cde/sdk';

export interface Subscription {
  entity?: string;
  id?: string;
  /** set when the page has the record open in its edit form */
  editor?: RecordEditor;
  /** the page's private name for this stream, for `close` and `alive`; such a stream must keep reporting in */
  stream?: string;
}

/**
 * Fans saved changes out to connected browsers as server-sent events. In memory, which is enough
 * while an install is one Node process; several would need something like Postgres LISTEN/NOTIFY.
 *
 * A dropped connection is not a reliable sign that a page has gone: proxies (VS Code's port forwarding,
 * for one) can hold our side open after the browser closed its own. So pages also say when they close a
 * stream, and report in while they are open, which covers crashes and lost networks.
 */
export class ChangeFeed {
  private streams = new Map<Response, Subscription & { seen: number }>();
  /** closed before they were opened: the two requests can overtake each other */
  private closedEarly = new Set<string>();
  private heartbeat: NodeJS.Timeout;

  /** Pages report every 30s, but browsers slow background tabs to about once a minute. */
  constructor({ heartbeatMs = 25_000, silentMs = 150_000 } = {}) {
    this.heartbeat = setInterval(() => {
      this.closedEarly.clear();
      const now = Date.now();
      for (const [res, s] of this.streams) {
        // a page that is there after all reconnects by itself
        if (s.stream && now - s.seen > silentMs) this.drop(res);
        else res.write(':\n\n'); // keeps proxies from closing idle streams
      }
    }, heartbeatMs).unref();
  }

  publish(event: ChangeEvent) {
    const message = `data: ${JSON.stringify(event)}\n\n`;
    for (const [res, want] of this.streams)
      if ((!want.entity || want.entity === event.entity) && (!want.id || want.id === event.id)) res.write(message);
  }

  /** Tells pages on one record who is editing it. */
  private announceEditors({ entity, id }: Subscription, only?: Response) {
    const here = [...this.streams].filter(([, s]) => s.entity === entity && s.id === id);
    const message = `event: editors\ndata: ${JSON.stringify(here.flatMap(([, s]) => s.editor ?? []))}\n\n`;
    for (const res of only ? [only] : here.map(([r]) => r)) res.write(message);
  }

  private drop(res: Response) {
    const s = this.streams.get(res);
    if (!s) return;
    this.streams.delete(res);
    res.end();
    if (s.editor) this.announceEditors(s);
  }

  stream(res: Response, want: Subscription) {
    if (res.destroyed) return; // left before we got here, so 'close' would never fire
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
    res.write(':\n\n');
    if (want.stream && this.closedEarly.delete(want.stream)) return void res.end();
    if (want.stream) this.close([want.stream], false); // a reconnect replaces the connection it lost
    this.streams.set(res, { ...want, seen: Date.now() });
    res.on('close', () => this.drop(res));
    if (want.entity && want.id) this.announceEditors(want, want.editor ? undefined : res);
  }

  /** The page is done with these streams. */
  close(ids: string[], remember = true) {
    for (const id of ids) {
      const open = [...this.streams].filter(([, s]) => s.stream === id);
      for (const [res] of open) this.drop(res);
      if (!open.length && remember) this.closedEarly.add(id);
    }
  }

  /** The page still has these streams open. */
  alive(ids: string[]) {
    for (const s of this.streams.values()) if (s.stream && ids.includes(s.stream)) s.seen = Date.now();
  }

  shutdown() {
    clearInterval(this.heartbeat);
    const open = [...this.streams.keys()];
    this.streams.clear(); // so nobody is told about the others leaving
    for (const res of open) res.end();
  }
}
