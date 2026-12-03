import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ReadingTimePanel from '@/glossa/plugins/ReadingTimePanel';
import { useBookDataStore, type BookData } from '@/store/bookDataStore';
import '@/styles/globals.css';
import '@/styles/glossa.css';
import '@/styles/glossa-reader.css';

vi.mock('@/context/EnvContext', () => {
  const env = { appService: { isMacOSApp: true } };
  return { useEnv: () => env };
});
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/glossa/plugins/readingTime', () => ({
  getReadingTimeClient: () => ({
    refresh: () => Promise.reject(new Error('read failed')),
  }),
}));

afterEach(() => {
  cleanup();
  useBookDataStore.setState({ booksData: {} });
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-eink');
});

it.each([
  ['default-light', 'false'],
  ['default-dark', 'false'],
  ['default-light', 'true'],
])('aligns and outlines Retry with theme %s and e-ink %s', async (theme, eink) => {
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-eink', eink);
  useBookDataStore.setState({ booksData: { book: { book: { hash: 'book' } } as BookData } });
  render(
    <div className='glossa-menu-surface'>
      <ReadingTimePanel bookKey='book-0' />
    </div>,
  );
  const alert = await screen.findByRole('alert');
  const button = screen.getByRole('button', { name: 'Retry' });
  const style = getComputedStyle(button);
  expect(button.getBoundingClientRect().left).toBeCloseTo(alert.getBoundingClientRect().left, 1);
  expect(parseFloat(style.borderLeftWidth)).toBeGreaterThanOrEqual(1);
  expect(style.borderLeftStyle).toBe('solid');
  expect(style.borderLeftColor).not.toBe('rgba(0, 0, 0, 0)');
});
