import { afterEach, expect, it } from 'vitest';
import 'foliate-js/view.js';
import { Overlayer } from 'foliate-js/overlayer.js';
import { DocumentLoader, type BookDoc } from '@/libs/document';
import type { FoliateView } from '@/types/view';

let book: BookDoc;
let view: FoliateView;
async function open() {
  view = document.createElement('foliate-view') as FoliateView;
  view.style.cssText = 'display:block;width:600px;height:400px';
  document.body.append(view);
  const bytes = await fetch('/src/__tests__/fixtures/data/glossa-reading-sample.epub').then((r) =>
    r.arrayBuffer(),
  );
  book = (await new DocumentLoader(new File([bytes], 'sample.epub')).open()).book;
  await view.open(book);
  view.renderer.setAttribute('no-preload', '');
  view.renderer.setAttribute('max-column-count', '1');
}
afterEach(async () => {
  view.close();
  view.remove();
  await book.destroy?.();
});

it('rebuilds an inert pixel-aligned loupe after style and viewport changes', async () => {
  await open();
  await view.goTo(0);
  const renderer = view.renderer;
  const doc = renderer.getContents()[0]!.doc;
  const sample = doc.querySelector('p')!;
  const range = doc.createRange();
  range.setStart(sample.firstChild!, 2);
  range.setEnd(sample.firstChild!, 3);
  const cfi = view.getCFI(0, range);
  const inspect = () => {
    const box = range.getBoundingClientRect();
    const frame = doc.defaultView!.frameElement!.getBoundingClientRect();
    const x = box.left + box.width / 2,
      y = box.top + box.height / 2;
    renderer.showLoupe!(frame.x + x, frame.y + y, {
      isVertical: false,
      color: 'black',
      gap: 4,
      margin: 4,
      radius: 32,
      magnification: 2,
    });
    const loupe = doc.documentElement.querySelector<HTMLElement>(':scope > [cfi-inert]:has(body)');
    expect(loupe).toBeTruthy();
    const clone = loupe!.querySelector('p')!;
    const copy = doc.createRange();
    copy.setStart(clone.firstChild!, 2);
    copy.setEnd(clone.firstChild!, 3);
    const rect = copy.getBoundingClientRect();
    const shell = loupe!.getBoundingClientRect();
    expect(Math.abs(rect.left + rect.width / 2 - (shell.left + shell.width / 2))).toBeLessThan(1);
    expect(Math.abs(rect.top + rect.height / 2 - (shell.top + shell.height / 2))).toBeLessThan(1);
    expect(Math.abs(rect.width / 2 - box.width)).toBeLessThan(1);
    expect(getComputedStyle(clone).color).toBe(getComputedStyle(sample).color);
    expect(view.getCFI(0, range)).toBe(cfi);
    expect(view.resolveCFI(cfi).anchor(doc).startContainer).toBe(sample.firstChild);
    renderer.hideLoupe!();
    return loupe!;
  };
  let prior = inspect();
  for (const style of [
    'p { font-size: 24px; line-height: 1.8 }',
    'body { color: rgb(22, 66, 90) }',
  ]) {
    renderer.setStyles!(style);
    expect(prior.isConnected).toBe(false);
    prior = inspect();
  }
  view.style.width = '480px';
  await expect.poll(() => prior.isConnected).toBe(false);
  inspect();
});

it('publishes attached overlays and draws saved chapter ranges through navigation and immediate close', async () => {
  await open();
  const ready: number[] = [],
    drawn: number[] = [];
  const work: Promise<unknown>[] = [];
  view.addEventListener('draw-annotation', (e) => {
    const { draw, doc } = (e as CustomEvent).detail;
    drawn.push(Number(doc.querySelector('section').id.slice(-1)));
    draw(Overlayer.highlight, { color: 'yellow' });
  });
  view.addEventListener('create-overlay', (e) => {
    const { index } = (e as CustomEvent).detail;
    const current = view.renderer.getContents().find((c) => c.index === index);
    if (!(current?.overlayer as Overlayer)?.element.isConnected) return;
    ready.push(index);
    const range = current!.doc.createRange();
    range.selectNodeContents(current!.doc.querySelector('p')!.firstChild!);
    const cfi = view.getCFI(index, range);
    work.push(
      Promise.resolve(
        view.addAnnotation({ value: cfi } as Parameters<FoliateView['addAnnotation']>[0]),
      ),
    );
  });
  for (const i of [0, 1, 2, 0]) {
    await view.goTo(i);
    expect(ready).toContain(i);
    await Promise.all(work);
    const item = view.renderer.getContents().find((c) => c.index === i)!;
    expect((item.overlayer as Overlayer).element.querySelector('g[fill="yellow"]')).toBeTruthy();
  }
  const item = view.renderer.getContents()[0]!;
  const range = item.doc.createRange();
  range.selectNodeContents(item.doc.querySelector('p')!);
  const cfi = view.getCFI(item.index!, range);
  const resolved = view.resolveCFI(cfi);
  let finish!: () => void;
  const originalResolve = view.resolveNavigation;
  view.resolveNavigation = () =>
    new Promise((resolve) => {
      finish = () => resolve(resolved);
    });
  const pending = view.addAnnotation({ value: cfi } as Parameters<FoliateView['addAnnotation']>[0]);
  view.resolveNavigation = originalResolve;
  view.close();
  await view.open(book);
  await view.goTo(0);
  const count = drawn.length;
  finish();
  await pending;
  expect(drawn).toHaveLength(count);
});
