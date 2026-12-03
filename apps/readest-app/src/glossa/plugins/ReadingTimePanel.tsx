import { Button } from '@/components/ui/button';
import { useEffect, useRef, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import { getReadingSession } from './readingActivity';
import { getReadingTimeClient } from './readingTime';

function ReadingDuration({ durationMs, active }: { durationMs: number; active: boolean }) {
  const _ = useTranslation();
  const minutes = Math.floor(durationMs / 60_000);
  if (minutes === 0 && (durationMs > 0 || active)) return <>{_('Less than 1 min')}</>;
  if (minutes < 60) return <>{_('{{minutes}} min', { minutes })}</>;
  return (
    <>
      {_('{{hours}} h {{minutes}} min', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })}
    </>
  );
}

export default function ReadingTimePanel({ bookKey }: { bookKey?: string }) {
  const _ = useTranslation();
  const { appService } = useEnv();
  const library = useLibraryStore((s) => s.library);
  const bookHash = useBookDataStore((state) =>
    bookKey ? state.getBookData(bookKey)?.book?.hash : undefined,
  );
  const [summary, setSummary] =
    useState<Awaited<ReturnType<StatisticsDb['getReadingTimeSummary']>>>();
  const [detail, setDetail] = useState({ bookMs: 0, sessionMs: 0, active: false });
  const [extraTitles, setExtraTitles] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryRead = useRef<() => void>(undefined);

  useEffect(() => {
    setLoaded(false);
    setError(false);
    setRetrying(false);
    if (!appService?.isMacOSApp || (bookKey && !bookHash)) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const client = getReadingTimeClient(appService);
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      clearTimeout(timer);
      try {
        // Flush completed slices before reading the durable totals.
        await client.refresh();
        const status = client.getSnapshot();
        const db = await StatisticsDb.open(appService);
        if (bookKey && bookHash) {
          const sessionId = getReadingSession(bookKey)?.sessionId ?? '';
          const totals = await db.getBookReadingTime(bookHash, sessionId, status.activeSpan);
          const active = !!sessionId && status.activeSessionId === sessionId;
          if (alive) setDetail({ ...totals, active });
        } else {
          const next = await db.getReadingTimeSummary(new Date(), status.activeSpan);
          if (alive) setSummary(next);
        }
        if (alive) {
          setLoaded(true);
          setError(status.error);
        }
      } catch {
        if (alive) setError(true);
      } finally {
        reading = false;
        if (alive) {
          setRetrying(false);
          timer = setTimeout(() => void read(), bookKey ? 1500 : 5000);
        }
      }
    };
    retryRead.current = () => {
      setRetrying(true);
      void read();
    };
    void read();
    return () => {
      retryRead.current = undefined;
      alive = false;
      clearTimeout(timer);
    };
  }, [appService, bookKey, bookHash]);

  useEffect(() => {
    if (!appService || !summary?.books.length) return;
    let alive = true;
    const missing = summary.books
      .filter(
        ({ bookHash }) => !extraTitles[bookHash] && !library.some(({ hash }) => hash === bookHash),
      )
      .map(({ bookHash }) => bookHash);
    if (missing.length)
      void appService
        .loadLibraryBooks(missing)
        .then((books) => {
          if (!alive) return;
          const titles = Object.fromEntries(
            missing.map((hash) => [
              hash,
              books.find((book) => book.hash === hash)?.title ?? _('Unavailable book'),
            ]),
          );
          setExtraTitles((previous) => ({ ...previous, ...titles }));
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [appService, summary, extraTitles, library, _]);

  if (!appService?.isMacOSApp) return null;
  const row = (label: string, durationMs: number, active = false) => (
    <div className='flex items-baseline justify-between gap-5 py-1'>
      <dt className='min-w-0 break-words'>{label}</dt>
      <dd className='shrink-0 tabular-nums'>
        <ReadingDuration durationMs={durationMs} active={active} />
      </dd>
    </div>
  );
  return (
    <div className={bookKey ? 'min-w-44 px-3 py-2 text-sm' : 'space-y-4 text-sm'}>
      {loaded &&
        (bookKey ? (
          <>
            <p className='glossa-supporting-text pb-2'>
              {_(detail.active ? 'Timing' : 'Timing paused')}
            </p>
            <dl>
              {row(_('This session'), detail.sessionMs, detail.active)}
              {row(_('This book'), detail.bookMs, detail.active)}
            </dl>
          </>
        ) : (
          summary && (
            <>
              <p className='glossa-supporting-text'>
                {_('Estimated from reading activity on this Mac.')}
              </p>
              <dl className='glossa-group-card eink-bordered p-4'>
                {row(_('Today'), summary.todayMs)}
                {row(_('All time'), summary.totalMs)}
              </dl>
              {summary.books.length ? (
                <dl className='glossa-group-card eink-bordered p-4'>
                  {summary.books.map(({ bookHash, durationMs }) => (
                    <div key={bookHash}>
                      {row(
                        library.find((book) => book.hash === bookHash)?.title ??
                          extraTitles[bookHash] ??
                          _('Unavailable book'),
                        durationMs,
                      )}
                    </div>
                  ))}
                </dl>
              ) : (
                <p className='glossa-supporting-text'>{_('No reading time recorded yet.')}</p>
              )}
            </>
          )
        ))}
      {!loaded && !error && <p role='status'>{_('Loading...')}</p>}
      {error && (
        <div className='mt-2 space-y-2'>
          <p role='alert' className='glossa-supporting-text'>
            {_('Could not save or load reading time.')}
          </p>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='eink-bordered'
            disabled={retrying}
            aria-busy={retrying}
            onClick={() => retryRead.current?.()}
          >
            {_('Retry')}
          </Button>
        </div>
      )}
    </div>
  );
}
