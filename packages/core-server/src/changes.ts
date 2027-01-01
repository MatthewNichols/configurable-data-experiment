import type { Request, Response } from 'express';
import type { ChangeEvent } from '@cde/sdk';

const HEARTBEAT_MS = 25_000;

/**
 * Fans saved changes out to connected browsers as server-sent events. In memory, which is enough
 * while an install is one Node process; several would need something like Postgres LISTEN/NOTIFY.
 */
export class ChangeFeed {
  private streams = new Map<Response, { entity?: string; id?: string }>();
  private heartbeat = setInterval(() => {
    for (const res of this.streams.keys()) res.write(':\n\n'); // keeps proxies from closing idle streams
  }, HEARTBEAT_MS).unref();

  publish(event: ChangeEvent) {
    const message = `data: ${JSON.stringify(event)}\n\n`;
    for (const [res, want] of this.streams)
      if ((!want.entity || want.entity === event.entity) && (!want.id || want.id === event.id)) res.write(message);
  }

  stream(req: Request, res: Response, want: { entity?: string; id?: string }) {
    this.streams.set(res, want);
    res.on('close', () => this.streams.delete(res));
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
    res.write(':\n\n');
  }

  close() {
    clearInterval(this.heartbeat);
    for (const res of this.streams.keys()) res.end();
  }
}
