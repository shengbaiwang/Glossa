import { expect, it, vi } from 'vitest';
import { commands, page } from 'vitest/browser';
import 'foliate-js/view.js';
import { DocumentLoader } from '@/libs/document';
import { wrappedFoliateView, type FoliateView } from '@/types/view';

import type { Book, BookProgress } from '@/types/book';
import { WebAppService } from '@/services/webAppService';
import { TxtToEpubConverter } from '@/utils/txt';
import { initDayjs } from '@/utils/time';

import { createRoot } from 'react-dom/client';
import { createElement, Fragment } from 'react';
import { flushSync } from 'react-dom';
import Annotator from '@/app/reader/components/annotator/Annotator';
import Notebook from '@/app/reader/components/notebook/Notebook';
import { useSettingsStore } from '@/store/settingsStore';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { setBookProgress } from '@/store/readerProgressStore';
import { useNotebookStore } from '@/store/notebookStore';
vi.mock('@/context/EnvContext', async () => {
  const { WebAppService } = await import('@/services/webAppService');
  const appService = new WebAppService();
  return { useEnv: () => ({ appService, envConfig: { getAppService: async () => appService } }) };
});
vi.mock('@/app/reader/hooks/useNotesSync', () => ({ useNotesSync: () => {} }));
function visibleGlyphs(doc: Document, bounds: DOMRect, stride: number) {
  const frame = doc.defaultView!.frameElement!.getBoundingClientRect();
  const words: { x: number; y: number; node: Text; offset: number }[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text; node; node = walker.nextNode() as Text) {
    if (!node.data.includes('village')) continue;
    for (let i = 1; i <= node.length; i += stride) {
      const range = doc.createRange();
      range.setStart(node, i - 1);
      range.setEnd(node, i);
      const rect = range.getBoundingClientRect();
      const x = frame.left + rect.left + rect.width / 2,
        y = frame.top + rect.top + rect.height / 2;
      if (
        rect.width &&
        x > bounds.left + 8 &&
        x < bounds.right - 8 &&
        y > bounds.top + 8 &&
        y < bounds.bottom - 8
      )
        words.push({ x, y, node, offset: i - 1 });
    }
  }
  return words;
}

it.each([
  'epub',
  'txt',
  'md',
])('saves a cross-page %s selection through the annotation toolbar and notebook', async (ext) => {
  initDayjs('en');
  const line = 'Across the valley the river passes through the village. ';
  const lines = Array.from({ length: 100 }, (_, n) => line.repeat(2) + n);
  const text = new File([lines.join('\n\n')], 'sample.' + ext, {
    type: ext === 'md' ? 'text/markdown' : 'text/plain',
  });
  const file =
    ext === 'epub'
      ? (
          await new TxtToEpubConverter().convert({
            file: new File([text], 'sample.txt'),
            language: 'en',
          })
        ).file
      : text;
  const { book } = await new DocumentLoader(file).open();
  const service = new WebAppService();
  const record = {
    hash: crypto.randomUUID().replaceAll('-', ''),
    title: 'Fixture',
    format: ext.toUpperCase(),
  } as Book;
  const view = document.createElement('foliate-view') as FoliateView;
  await page.viewport(850, 720);
  view.style.cssText = 'display:block;position:absolute;top:0;left:0;width:600px;height:480px';
  const key = record.hash + '-1';
  const grid = document.createElement('div');
  grid.id = 'gridcell-' + key;
  grid.style.cssText = 'position:relative;width:600px;height:480px';
  grid.append(view);
  const surface = document.createElement('div');
  document.body.append(grid, surface);
  const root = createRoot(surface);
  const settings = await service.loadSettings();
  settings.globalReadSettings.highlightStyle = 'underline';
  useSettingsStore.setState({ settings });
  const config = await service.loadBookConfig(record, settings);
  useBookDataStore.setState({
    booksData: {
      [record.hash]: {
        id: record.hash,
        book: record,
        bookDoc: book,
        file,
        config,
        isFixedLayout: false,
      },
    },
  });
  useReaderStore.setState({
    viewStates: {
      [key]: {
        key,
        view: wrappedFoliateView(view),
        viewSettings: {
          ...settings.globalViewSettings,
          annotationToolbarItems: ['copy', 'highlight', 'annotate'],
        },
      },
    } as ReturnType<typeof useReaderStore.getState>['viewStates'],
  });
  useLibraryStore.getState().setLibrary([record]);
  useSidebarStore.getState().setSideBarBookKey(key);
  useNotebookStore.getState().setNotebookActiveTab('notes');
  setBookProgress(key, {
    sectionHref: '',
    section: { current: 0, total: 1 },
    location: 'epubcfi(/6/2!/4/2)',
  } as BookProgress);

  try {
    const index = book.sections!.findIndex((s) => s.linear !== 'no');
    let target = index;
    while (!(await book.sections![target]!.createDocument()).body.textContent?.includes('village'))
      target++;
    await view.open(book);
    const renderer = view.renderer;
    renderer.setAttribute('max-column-count', '1');
    renderer.setAttribute('no-preload', '');
    flushSync(() =>
      root.render(
        createElement(
          Fragment,
          null,
          createElement(Annotator, {
            bookKey: key,
            contentInsets: { top: 0, bottom: 0, left: 0, right: 0 },
          }),
          createElement(Notebook),
        ),
      ),
    );
    await view.goTo(target);
    const { doc } = renderer.getContents().find((s) => s.index === target)!;
    const bounds = renderer.shadowRoot!.querySelector('#container')!.getBoundingClientRect();
    const words = visibleGlyphs(doc, bounds, 4);
    expect(words.length).toBeGreaterThan(10);
    const from = words[Math.floor(words.length / 3)]!;
    const edge = { x: bounds.right - 5, y: bounds.bottom - 7 };
    const start = renderer.containerPosition;
    await commands.dragPDFText(from, edge, 650, words.at(-3)!);
    expect(renderer.didTurnSelection?.(doc)).toBe(true);
    expect(renderer.containerPosition - start).toBe(renderer.size);
    const range = doc.getSelection()!.getRangeAt(0);
    expect(range.toString().length).toBeGreaterThan(30);
    const selectedText = range.toString();
    const cfi = view.getCFI(target, range);
    const original = await book.sections![target]!.createDocument();
    expect(String(view.resolveCFI(cfi).anchor(original))).toBe(range.toString());
    const annotate = page.getByRole('button', { name: /Annotate|笔记|批注/i }).first();
    await expect
      .poll(() => document.querySelector('.selection-popup') !== null, { timeout: 2500 })
      .toBe(true);
    await annotate.click();
    const noteBody = 'A note spanning both pages';
    const field = page.getByPlaceholder(/Add your notes|笔记/i);
    await field.fill(noteBody);
    await page.getByRole('button', { name: /^Save$|^保存$/ }).click();
    await expect
      .poll(async () => (await service.loadBookConfig(record, settings)).booknotes?.[0]?.note)
      .toBe(noteBody);
    const saved = (await new WebAppService().loadBookConfig(record, settings)).booknotes![0]!;
    expect(saved.cfi).toBe(cfi);
    expect(saved.style).toBe('underline');
    expect(saved.text?.replace(/\s/g, '')).toBe(selectedText.replace(/\s/g, ''));
    const overlay = renderer.getContents().find((s) => s.index === target)!.overlayer as {
      element: SVGElement;
    };
    await expect.poll(() => overlay.element.querySelectorAll('path').length).toBeGreaterThan(1);
    renderer.setAttribute('native-selection-bridge', '');
    expect(renderer.handlesSelectionEdges).toBe(false);
  } finally {
    root.unmount();
    useReaderStore.getState().clearViewState(key);
    useBookDataStore.setState({ booksData: {} });
    useLibraryStore.getState().setLibrary([]);
    useNotebookStore.getState().setNotebookVisible(false);
    grid.remove();
    surface.remove();
    view.close();
    view.remove();
    await book.destroy?.();
    await service.fs.removeFile(record.hash + '/config.json', 'Books');
  }
});

it.each([
  { backwards: false, crossed: false },
  { backwards: true, crossed: false },
  { backwards: false, crossed: true },
  { backwards: true, crossed: true },
])('turns with a native handle, backwards=$backwards crossed=$crossed', async ({
  backwards,
  crossed,
}) => {
  const file = new File(
    [
      Array.from({ length: 100 }, (_, i) => 'The village by the river. '.repeat(5) + i).join(
        '\n\n',
      ),
    ],
    'handles.md',
  );
  const { book } = await new DocumentLoader(file).open();
  const view = document.createElement('foliate-view') as FoliateView;
  view.style.cssText = 'display:block;width:600px;height:480px';
  document.body.append(view);
  try {
    await view.open(book);
    const renderer = view.renderer;
    renderer.setAttribute('max-column-count', '1');
    renderer.setAttribute('no-preload', '');
    await view.goTo(0);
    if (backwards) await renderer.next();
    const doc = renderer.getContents()[0]!.doc;
    const bounds = renderer.shadowRoot!.querySelector('#container')!.getBoundingClientRect();
    const glyphs = visibleGlyphs(doc, bounds, 1);
    const middle = glyphs[Math.floor(glyphs.length / 2)]!;
    const edge = backwards ? glyphs[0]! : glyphs.at(-1)!;
    const sel = doc.getSelection()!;
    sel.setBaseAndExtent(middle.node, middle.offset, middle.node, middle.offset + 1);
    const finger = new Touch({
      identifier: 1,
      target: doc.body,
      clientX: middle.x,
      clientY: middle.y,
    });
    const start = renderer.containerPosition;
    doc.dispatchEvent(
      new TouchEvent('touchstart', { touches: [finger], changedTouches: [finger] }),
    );
    // iOS can report only a forward DOM range, including when its leading
    // handle moves. No touchmove or pointermove is supplied by this fixture.
    const fixed = middle.offset + Number(backwards !== crossed);
    if (backwards) sel.setBaseAndExtent(edge.node, edge.offset, middle.node, fixed);
    else sel.setBaseAndExtent(middle.node, fixed, edge.node, edge.offset + 1);
    await expect.poll(() => renderer.didTurnSelection?.(doc), { timeout: 3000 }).toBe(true);
    doc.dispatchEvent(new TouchEvent('touchend', { changedTouches: [finger] }));
    expect(renderer.containerPosition - start).toBe((backwards ? -1 : 1) * renderer.size);
      const selected = sel.getRangeAt(0);
      const includesGlyph = ({ node, offset }: { node: Text; offset: number }) =>
        !!node.data[offset]?.trim() &&
        selected.comparePoint(node, offset) === 0 &&
        selected.comparePoint(node, offset + 1) === 0;
      expect(glyphs.some(includesGlyph)).toBe(true);
      expect(visibleGlyphs(doc, bounds, 1).some(includesGlyph)).toBe(true);
  } finally {
    view.close();
    view.remove();
    await book.destroy?.();
  }
});
