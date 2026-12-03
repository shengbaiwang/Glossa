import { expect, it } from 'vitest';
import 'foliate-js/view.js';
import { DocumentLoader } from '@/libs/document';
import type { FoliateView } from '@/types/view';
import { scrollBook, settle } from '../fixtures/scroll-book';

it.each([
  'epub',
  'txt',
  'md',
])('restores the CFI and search highlight after a distant %s seek', async (format) => {
  const chapters = Array.from({ length: 48 }, (_, i) => {
    const heading = 'Chapter ' + (i + 1) + ': River travel';
    const lines = Array.from(
      { length: 16 },
      (_, n) => 'Travelling through chapter ' + i + ', paragraph ' + n + '.',
    );
    return (format === 'md' ? '# ' : '') + heading + '\n\n' + lines.join('\n\n');
  });
  const file =
    format === 'epub'
      ? scrollBook()
      : new File([chapters.join('\n'.repeat(8))], 'reading.' + format);
  const open = async () => {
    const { book } = await new DocumentLoader(file).open();
    const view = document.createElement('foliate-view') as FoliateView;
    view.style.cssText = 'display:block;width:800px;height:600px';
    document.body.append(view);
    await view.open(book);
    view.renderer.setAttribute('flow', 'scrolled');
    return { book, view };
  };
  let { book, view } = await open();
  try {
    await view.renderer.goTo({ index: 1 });
    await settle();
    const bar = view.renderer.shadowRoot!.querySelector<HTMLInputElement>('#book-progress')!;
    bar.value = '0.85';
    bar.dispatchEvent(new Event('input'));
    await expect
      .poll(() => view.lastLocation?.cfi && view.renderer.primaryIndex)
      .toBeGreaterThan(32);
    await settle();
    const saved = view.lastLocation!.cfi!;
    const { index, anchor } = view.resolveCFI(saved);
    const active = view.renderer.getContents().find((c) => c.index === index)!;
    const quote = anchor(active.doc).toString();
    expect(quote.trim().length).toBeGreaterThan(0);
    view.close();
    view.remove();
    await book.destroy?.();
    ({ book, view } = await open());
    await view.init({ lastLocation: saved });
    await settle();
    const content = view.renderer.getContents().find((c) => c.index === index)!;
    const range = view.resolveCFI(saved).anchor(content.doc);
    expect(range.toString()).toBe(quote);
    const first = range.getClientRects()[0]!;
    const frame = content.doc.defaultView!.frameElement!.getBoundingClientRect();
    const bounds = view.getBoundingClientRect();
    expect(frame.top + first.bottom).toBeGreaterThan(bounds.top - 2);
    expect(frame.top + first.top).toBeLessThan(bounds.bottom);
    await view.setSearchMatchActive(saved);
    expect(
      (content.overlayer as { element: SVGElement }).element.querySelector('path'),
    ).toBeTruthy();
  } finally {
    view.close();
    view.remove();
    await book.destroy?.();
  }
}, 15000);
