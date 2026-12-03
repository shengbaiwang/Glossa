import { commands, page } from 'vitest/browser';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DocumentLoader } from '@/libs/document';
import type { BookDoc } from '@/libs/document';
import type { Renderer } from '@/types/view';
import { sampleExpansion, sampleScroll, scrollBook, settle } from '../fixtures/scroll-book';

let reader: Renderer;
let book: BookDoc;
beforeEach(async () => {
  await page.viewport(850, 720);
  await import('foliate-js/paginator.js');
  book = (await new DocumentLoader(scrollBook()).open()).book;
  reader = document.createElement('foliate-paginator') as Renderer;
  reader.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
  document.body.append(reader);
  reader.open(book);
  reader.setAttribute('flow', 'scrolled');
  await reader.goTo({ index: 11, anchor: 0.12 });
  await settle();
});
afterEach(() => {
  reader.destroy();
  reader.remove();
  book.destroy?.();
});

it('keeps moving text anchored during delayed expansion and contraction above it', async () => {
  expect(await sampleExpansion(reader)).toBe(0);
});

it('keeps the current position when layout settings repeat or viewport height changes', async () => {
  reader.containerPosition += 173;
  const box = reader.shadowRoot!.getElementById('container')!;
  const before = box.scrollTop;
  reader.setAttribute('flow', 'scrolled');
  expect(box.scrollTop).toBe(before);
  reader.style.height = '580px';
  await settle();
  expect(box.scrollTop).toBe(before);
});

it('keeps the thumb monotone and the resident window bounded in both directions', async () => {
  const forward = await sampleScroll(reader, 1);
  const backward = await sampleScroll(reader, -1);
  expect(forward.index).toBeGreaterThan(19);
  expect(backward.index).toBeLessThan(forward.index - 8);
  for (const sample of [forward, backward]) {
    expect(sample.reversals).toBe(0);
    expect(sample.peak).toBeLessThanOrEqual(8);
    expect(sample.loads).toBeLessThan(32);
    expect(sample.unloads).toBeGreaterThan(0);
  }
}, 30000);

it('drags directly to a distant chapter', async () => {
  const bar = reader.shadowRoot!.querySelector<HTMLInputElement>('#book-progress')!;
  const rect = bar.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = (f: number) => rect.top + 12 + f * (rect.height - 24);
  const box = reader.shadowRoot!.getElementById('container')!;
  const leading = () => {
    const top = box.getBoundingClientRect().top;
    for (const { doc, index } of reader.getContents()) {
      const r = doc.defaultView?.frameElement?.getBoundingClientRect();
      if (r && r.top <= top && r.bottom > top) return index! + (top - r.top) / r.height;
    }
    return null;
  };
  let last = leading()!;
  let reversals = 0,
    blank = 0,
    peak = 0,
    timer = 0;
  const sample = () => {
    const fraction = leading();
    if (fraction === null || Number(getComputedStyle(box).opacity) < 0.95) blank++;
    else {
      if (fraction < last - 0.00001) reversals++;
      last = fraction;
    }
    peak = Math.max(peak, box.querySelectorAll('iframe').length);
    timer = requestAnimationFrame(sample);
  };
  sample();
  try {
    await commands.dragPDFText({ x, y: y(bar.valueAsNumber / Number(bar.max)) }, { x, y: y(0.88) });
    await expect.poll(() => reader.primaryIndex).toBeGreaterThan(36);
    await settle();
    expect(bar.valueAsNumber / Number(bar.max)).toBeCloseTo(0.88, 2);
    expect({ reversals, blank }).toEqual({ reversals: 0, blank: 0 });
    expect(peak).toBeLessThanOrEqual(8);
  } finally {
    cancelAnimationFrame(timer);
  }
});

it('preserves in-flight scroll steps while a previous chapter is being acquired and inserted', async () => {
  const section = book.sections![9]! as (typeof book.sections)[number] & {
    load(): Promise<string>;
  };
  const load = section.load.bind(section);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  section.load = async () => {
    started = true;
    await gate;
    return load();
  };
  const box = reader.shadowRoot!.getElementById('container')!;
  const doc = reader.getContents().find((c) => c.index === 11)!.doc;
  const frameTop = () => doc.defaultView!.frameElement!.getBoundingClientRect().top;
  let error = 0;
  try {
    box.scrollTop -= 4;
    await expect.poll(() => started).toBe(true);
    const before = frameTop();
    for (let i = 1; i <= 16; i++) {
      box.scrollTop -= 3;
      if (i === 5) release();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      error = Math.max(error, Math.abs(frameTop() - (before + 3 * i)));
    }
    expect(reader.getContents().some((c) => c.index === 9)).toBe(true);
    expect(error).toBe(0);
  } finally {
    release();
    section.load = load;
  }
});

it('uses the reader scrollbar preference, discrete mode and keyboard access', async () => {
  const bar = reader.shadowRoot!.querySelector<HTMLInputElement>('#book-progress')!;
  reader.setAttribute('eink', '');
  reader.setAttribute('hide-scrollbar', '');
  expect(getComputedStyle(bar).display).toBe('none');
  reader.removeAttribute('hide-scrollbar');
  reader.setAttribute('no-continuous-scroll', '');
  expect(getComputedStyle(bar).display).toBe('none');
  expect(reader.getContents()).toHaveLength(1);
  reader.removeAttribute('no-continuous-scroll');
  expect(bar.getBoundingClientRect().height).toBeGreaterThan(500);
  bar.focus();
  await commands.pressPDFSelectionKey('End');
  await expect.poll(() => reader.atEnd).toBe(true);
  await commands.pressPDFSelectionKey('Home');
  await expect.poll(() => reader.atStart).toBe(true);
});

it('keeps a later navigation when a distant drag target finishes loading', async () => {
  const bar = reader.shadowRoot!.querySelector<HTMLInputElement>('#book-progress')!;
  let started!: () => void, resume!: () => void;
  const acquiring = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const restore: Array<() => void> = [];
  for (const entry of book.sections.slice(36)) {
    const section = entry as typeof entry & { load(): Promise<string> };
    const load = section.load;
    section.load = async () => {
      started();
      await gate;
      return load.call(section);
    };
    restore.push(() => {
      section.load = load;
    });
  }
  try {
    bar.value = '0.9';
    bar.dispatchEvent(new Event('input'));
    await acquiring;
    await reader.goTo({ index: 5, anchor: 0.2 });
    resume();
    await settle();
    expect(reader.primaryIndex).toBe(5);
    expect(reader.getContents().every(({ index }) => index! < 36)).toBe(true);
    expect(bar.valueAsNumber).toBeLessThan(0.3);
  } finally {
    resume();
    for (const reset of restore) reset();
  }
});

it.each(['horizontal-tb', 'vertical-rl'])('tracks RTL content in %s writing mode', async (mode) => {
  reader.addEventListener('load', (e) => {
    const { doc } = (e as CustomEvent<{ doc: Document }>).detail;
    doc.documentElement.dir = 'rtl';
    doc.body.style.writingMode = mode;
    if (mode === 'vertical-rl') {
      for (const p of doc.querySelectorAll('p')) p.style.cssText = 'height:auto;width:52px';
    }
  });
  await reader.goTo({ index: 33, anchor: 0.12 });
  await settle();
  const vertical = mode === 'vertical-rl';
  expect(reader.scrollProp).toBe(vertical ? 'scrollLeft' : 'scrollTop');
  const bar = reader.shadowRoot!.querySelector<HTMLInputElement>('#book-progress')!;
  const initial = bar.valueAsNumber;
  let previous = initial;
  for (let i = 0; i < 90; i++) {
    reader.containerPosition += vertical ? -70 : 70;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(bar.valueAsNumber).toBeGreaterThanOrEqual(previous - 0.000001);
    previous = bar.valueAsNumber;
  }
  await settle();
  expect(reader.primaryIndex).toBeGreaterThan(38);
  expect(bar.valueAsNumber).toBeGreaterThan(initial);
}, 15000);
