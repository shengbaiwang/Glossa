import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReadingTimePanel from '@/glossa/plugins/ReadingTimePanel';
import { useBookDataStore, type BookData } from '@/store/bookDataStore';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import { NodeDatabaseService } from '@/services/database/nodeDatabaseService';
import { migrate } from '@/services/database/migrate';
import { getMigrations } from '@/services/database/migrations';

const mock = vi.hoisted(() => ({
  app: { isMacOSApp: true, loadLibraryBooks: async () => [{ hash: 'book', title: 'Live book' }] },
  refresh: vi.fn(),
  activeSessionId: 'session' as string | null,
  hasActiveSpan: true,
  span: { sessionId: 'session', bookHash: 'book', startMs: 10_000, durationMs: 0 },
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: mock.app }) }));
vi.mock('@/glossa/plugins/readingActivity', () => ({
  getReadingSession: () => ({ sessionId: 'session' }),
}));
vi.mock('@/glossa/plugins/readingTime', () => ({
  getReadingTimeClient: () => ({
    refresh: mock.refresh,
    getSnapshot: () => ({
      activeSessionId: mock.activeSessionId,
      activeSpan: mock.hasActiveSpan ? mock.span : null,
      error: false,
    }),
  }),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, args?: { minutes: number }) =>
    key.replace('{{minutes}}', String(args?.minutes)),
}));

let stats: StatisticsDb;
const loadBook = () =>
  useBookDataStore.setState({ booksData: { book: { book: { hash: 'book' } } as BookData } });
beforeEach(async () => {
  mock.refresh.mockReset();
  mock.activeSessionId = 'session';
  mock.hasActiveSpan = true;
  mock.span.startMs = Date.now();
  mock.span.durationMs = 0;
  useBookDataStore.setState({ booksData: {} });
  const db = await NodeDatabaseService.open(':memory:');
  await migrate(db, getMigrations('statistics'));
  stats = StatisticsDb.from(db);
  vi.spyOn(StatisticsDb, 'open').mockResolvedValue(stats);
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await stats.close();
});

it('waits for book data, then displays a live first second even at zero milliseconds', async () => {
  const summary = vi.spyOn(stats, 'getReadingTimeSummary');
  render(<ReadingTimePanel bookKey='book-0' />);
  await act(async () => {});
  expect(summary).not.toHaveBeenCalled();
  expect(screen.queryByText('This book')).toBeNull();
  act(loadBook);
  expect(await screen.findByText('Timing')).toBeTruthy();
  expect(screen.getAllByText('Less than 1 min')).toHaveLength(2);
});

it('includes the live tail at a minute boundary', async () => {
  loadBook();
  await stats.appendReadingIntervals([
    { ...mock.span, startMs: mock.span.startMs - 59000, durationMs: 59000, id: 'previous' },
  ]);
  mock.span.durationMs = 1000;
  render(<ReadingTimePanel bookKey='book-0' />);
  expect(await screen.findAllByText('1 min')).toHaveLength(2);
});

it('disables the outlined retry until the read succeeds', async () => {
  loadBook();
  mock.refresh.mockRejectedValueOnce(new Error('busy'));
  let release!: () => void;
  mock.refresh.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  render(<ReadingTimePanel bookKey='book-0' />);
  const retry = await screen.findByRole<HTMLButtonElement>('button', { name: 'Retry' });
  expect(retry.classList.contains('border')).toBe(true);
  expect(retry.classList.contains('eink-bordered')).toBe(true);
  fireEvent.click(retry);
  expect(retry.disabled).toBe(true);
  fireEvent.click(retry);
  expect(mock.refresh).toHaveBeenCalledTimes(2);
  await act(async () => release());
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Timing')).toBeTruthy();
});

it('keeps zero minutes for an empty paused session', async () => {
  mock.activeSessionId = null;
  mock.hasActiveSpan = false;
  loadBook();
  render(<ReadingTimePanel bookKey='book-0' />);
  expect(await screen.findByText('Timing paused')).toBeTruthy();
  expect(screen.getAllByText('0 min')).toHaveLength(2);
});

it('lists live time in plugin settings when another window owns the session', async () => {
  mock.activeSessionId = null;
  mock.span.durationMs = 1000;
  render(<ReadingTimePanel />);
  expect(await screen.findByText('Live book')).toBeTruthy();
  expect(screen.getAllByText('Less than 1 min')).toHaveLength(3);
});
