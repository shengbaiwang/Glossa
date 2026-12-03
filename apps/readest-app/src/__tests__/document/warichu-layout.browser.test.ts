import { expect, it } from 'vitest';
import * as CFI from 'foliate-js/epubcfi.js';
import { getWarichuStyles } from '@/utils/style';
import { layoutWarichu, relayoutWarichu } from '@/utils/warichu';

it('preserves source ranges before, between, within and after wrapped warichu', () => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const text = '甲𠀀乙丙丁戊己庚辛壬癸'.repeat(8);
    const note = '<span class="warichu-pending" data-text="' + text + '">' + text + '</span>';
    doc.body.innerHTML =
      '<style>' +
      getWarichuStyles() +
      '</style><p>前文甲乙' +
      note +
      '中段丙丁' +
      note +
      '末段戊己</p>';
    const p = doc.querySelector('p')!;
    const ranges = [...p.childNodes].map((child) => {
      const node = child.nodeType === 3 ? child : child.firstChild!;
      const range = doc.createRange();
      range.setStart(node, 1);
      range.setEnd(node, 3);
      return { cfi: CFI.fromRange(range), quote: range.toString() };
    });
    (p.children[0] as HTMLElement).dataset['html'] = '<i lang="zh"><b>' + text + '</b></i>';
    layoutWarichu(doc);
    for (const [mode, width, font, zoom] of [
      ['horizontal-tb', 110, 18, 1],
      ['vertical-rl', 190, 23, 1.25],
      ['vertical-lr', 140, 16, 1.5],
      ['horizontal-tb', 300, 20, 1],
    ] as const) {
      doc.body.style.cssText = `writing-mode:${mode};width:${width}px;height:135px;font-size:${font}px;zoom:${zoom}`;
      relayoutWarichu(doc);
      expect(p.childNodes.length).toBe(5);
      expect(p.children[0]!.textContent).toBe(text);
      expect(p.children[0]!.querySelector('i[lang="zh"] > b')).toBeTruthy();
      for (const { cfi, quote } of ranges) {
        const range = CFI.toRange(doc, CFI.parse(cfi));
        expect(range?.toString()).toBe(quote);
        expect(CFI.fromRange(range!)).toBe(cfi);
      }
    }
    // A legacy layout inserted several sibling elements per note. Its
    // persisted endpoint can exceed the new paragraph's child count.
    const legacy = doc.createElement('span');
    p.insertBefore(legacy, p.lastChild);
    const range = doc.createRange();
    range.selectNodeContents(p.lastChild!);
    const old = CFI.fromRange(range);
    legacy.remove();
    expect(CFI.recoverWarichuRange(doc, old, '末段戊己', null)?.toString()).toBe('末段戊己');
    expect(CFI.recoverWarichuRange(doc, old, '乙丙', null)).toBeNull();
    const ruby = doc.createElement('ruby');
    ruby.innerHTML = '字<rt>じ</rt>';
    p.append(ruby, doc.createElement('br'), '下一行');
    const formatted = doc.createRange();
    formatted.setStartBefore(ruby);
    formatted.setEndAfter(p.lastChild!);
    const cfi = CFI.fromRange(formatted);
    expect(CFI.recoverWarichuRange(doc, cfi, '字\n下一行', formatted)).toBe(formatted);
  } finally {
    frame.remove();
  }
});
