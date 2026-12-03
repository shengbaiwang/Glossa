import { beforeEach, expect, it, vi } from 'vitest';
import { ReadingTimeClient } from '@/glossa/plugins/readingTime';
import type { AppService } from '@/types/system';

const { invoke, append, checkpoint, open } = vi.hoisted(() => ({
  invoke: vi.fn(),
  append: vi.fn(),
  open: vi.fn(),
  checkpoint: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@/services/statistics/statisticsDb', () => ({
  StatisticsDb: { open },
}));

const session = { bookHash: 'book-a', sessionId: 'session-a' };
const interval = { ...session, id: 'session-a:1', startMs: 1000, durationMs: 9000 };
const ack = ['reading_time', { activity: { type: 'ack', ids: [interval.id] } }];

beforeEach(() => {
  vi.resetAllMocks();
  open.mockResolvedValue({ appendReadingIntervals: append, checkpoint });
  checkpoint.mockResolvedValue(undefined);
  invoke.mockImplementation(async (_command, { activity }) => ({
    activeSessionId: null,
    intervals: activity.type === 'ack' ? [] : [interval],
  }));
});

it('keeps an interval unacknowledged on a failed write and retries with the same ID', async () => {
  append.mockRejectedValueOnce(new Error('disk busy'));
  const client = new ReadingTimeClient({} as AppService);
  await client.pause(session);
  expect(client.getSnapshot().error).toBe(true);
  expect(invoke).not.toHaveBeenCalledWith(...ack);

  await client.refresh();
  expect(append.mock.calls).toEqual([[[interval]], [[interval]]]);
  expect(invoke).toHaveBeenLastCalledWith(...ack);
  expect(client.getSnapshot().error).toBe(false);
});

it('sends the pause to the native clock even when an earlier write is pending', async () => {
  const client = new ReadingTimeClient({} as AppService);
  let release: () => void = () => {};
  append.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const first = client.refresh();
  await vi.waitFor(() => expect(append).toHaveBeenCalledTimes(1));
  const second = client.pause(session);
  expect(invoke).toHaveBeenLastCalledWith('reading_time', {
    activity: { type: 'pause', session },
  });
  release();
  await Promise.all([first, second]);
  expect(checkpoint).toHaveBeenCalledTimes(2);
  expect(client.getSnapshot().error).toBe(false);
});

it.each([
  'pause',
  'disable',
  'status',
])('commits and acknowledges the final slice on %s', async (action) => {
  const client = new ReadingTimeClient({} as AppService);
  await (action === 'pause'
    ? client.pause(session)
    : action === 'disable'
      ? client.setEnabled(false)
      : client.refresh());
  expect(append).toHaveBeenCalledWith([interval]);
  expect(invoke).toHaveBeenLastCalledWith(...ack);
  expect(checkpoint).toHaveBeenCalledTimes(1);
  expect(client.getSnapshot()).toEqual({ activeSessionId: null, activeSpan: null, error: false });
});

it('keeps an acknowledged write successful when WAL maintenance fails', async () => {
  checkpoint.mockRejectedValue(new Error('busy'));
  const client = new ReadingTimeClient({} as AppService);
  await client.pause(session);
  expect(invoke).toHaveBeenLastCalledWith(...ack);
  expect(client.getSnapshot().error).toBe(false);
  invoke.mockResolvedValue({ activeSessionId: null, intervals: [], activeSpan: interval });
  await client.refresh();
  expect(client.getSnapshot().activeSpan).toEqual(interval);
  expect(checkpoint).toHaveBeenCalledTimes(1);
});

it.each(['invoke', 'open', 'ack'])('recovers on refresh after a failed %s', async (failure) => {
  if (failure === 'open') open.mockRejectedValueOnce(new Error('busy'));
  else {
    if (failure === 'ack')
      invoke.mockResolvedValueOnce({ activeSessionId: null, intervals: [interval] });
    invoke.mockRejectedValueOnce(new Error('IPC failed'));
  }
  const client = new ReadingTimeClient({} as AppService);
  await client.pause(session);
  expect(client.getSnapshot().error).toBe(true);
  expect(checkpoint).not.toHaveBeenCalled();
  await client.refresh();
  expect(invoke).toHaveBeenLastCalledWith(...ack);
  expect(client.getSnapshot().error).toBe(false);
});
