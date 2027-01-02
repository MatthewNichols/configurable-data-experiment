import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChangeFeed } from '../src/changes.ts';

/** A connection that never reports closing, as behind a proxy that holds it open. */
class Held extends EventEmitter {
  destroyed = false;
  ended = false;
  text = '';
  writeHead() {}
  write(s: string) {
    if (this.ended) throw new Error('write after end');
    this.text += s;
  }
  end() {
    this.ended = true;
  }
  editors() {
    const last = this.text.split('event: editors\ndata: ').at(-1)!;
    return JSON.parse(last.split('\n')[0]).map((e: { clientId: string }) => e.clientId);
  }
}

let feed: ChangeFeed;
const join = (name?: string) => {
  const res = new Held();
  const editor = name ? { clientId: name, user: null } : undefined;
  feed.stream(res as any, { entity: 'Car', id: '1', editor, stream: name && `s-${name}` });
  return res;
};
beforeEach(() => {
  vi.useFakeTimers();
  feed = new ChangeFeed();
});
afterEach(() => {
  feed.shutdown();
  vi.useRealTimers();
});

it('drops an editor who says they left, though the connection stays open', () => {
  const [viewer, a, b] = [join(), join('a'), join('b')];
  expect(viewer.editors()).toEqual(['a', 'b']);
  feed.close(['s-a']);
  expect(a.ended).toBe(true);
  for (const r of [viewer, b]) expect(r.editors()).toEqual(['b']);
});

it('drops an editor who falls silent, and keeps one who reports in', () => {
  const [viewer, a, b] = [join(), join('a'), join('b')];
  for (let s = 0; s < 240; s += 60) {
    vi.advanceTimersByTime(60_000); // a slowed-down background tab
    feed.alive(['s-b']);
  }
  expect([a.ended, b.ended, viewer.ended]).toEqual([true, false, false]);
  expect(viewer.editors()).toEqual(['b']);
});

it('copes with closing before opening, and with reconnecting', () => {
  const viewer = join();
  feed.close(['s-a']);
  expect(join('a').ended).toBe(true);
  expect(viewer.editors()).toEqual([]);

  const first = join('a');
  const second = join('a');
  expect([first.ended, second.ended]).toEqual([true, false]);
  first.emit('close'); // the old connection dying late must not remove the new one
  expect(viewer.editors()).toEqual(['a']);
});
