import { strToU8, zipSync } from 'fflate';
import type { Renderer } from '@/types/view';

export function scrollBook() {
  const files: Record<string, Uint8Array> = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ),
  };
  const ids = Array.from({ length: 48 }, (_, i) => 's' + i);
  for (const [i, id] of ids.entries()) {
    const rows = i % 11 === 0 ? 40 : 3 + (i % 6);
    files[id + '.xhtml'] = strToU8(
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${id}</title><style>p {margin:0;height:38px}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><circle cx="12" cy="12" r="10"/></svg>${Array.from({ length: rows }, (_, n) => `<p>${id} paragraph ${n}</p>`).join('')}</body></html>`,
    );
  }
  files['book.opf'] = strToU8(
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Scroll test</dc:title><dc:language>en</dc:language></metadata><manifest>${ids.map((id) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${ids.map((id) => `<itemref idref="${id}"/>`).join('')}</spine></package>`,
  );
  return new File([new Uint8Array(zipSync(files))], 'scroll.epub', {
    type: 'application/epub+zip',
  });
}

export const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
export const settle = () => new Promise((resolve) => setTimeout(resolve, 550));

export async function sampleScroll(reader: Renderer, direction: number) {
  const root = reader.shadowRoot!;
  const box = root.getElementById('container')!;
  const bar = root.querySelector<HTMLInputElement>('#book-progress');
  const progress = () =>
    bar
      ? bar.valueAsNumber / Number(bar.max)
      : box.scrollTop / (box.scrollHeight - box.clientHeight);
  let previous = progress();
  let reversals = 0,
    loads = 0,
    unloads = 0,
    peak = box.childElementCount;
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      loads += r.addedNodes.length;
      unloads += r.removedNodes.length;
    }
    peak = Math.max(peak, box.childElementCount);
  });
  observer.observe(box, { childList: true });
  try {
    for (let i = 0; i < 150; i++) {
      box.scrollTop += direction * 42;
      await frame();
      const next = progress();
      if ((next - previous) * direction < -0.00001) reversals++;
      previous = next;
    }
    await settle();
    return { reversals, loads, unloads, peak, index: reader.primaryIndex };
  } finally {
    observer.disconnect();
  }
}

export async function sampleExpansion(reader: Renderer) {
  reader.shadowRoot!.getElementById('container')!.style.overflowAnchor = 'none';
  reader.setAttribute('no-preload', '');
  const contents = reader.getContents();
  const active = contents.find((c) => c.index === reader.primaryIndex)!;
  const above = contents.find((c) => c.index === active.index! - 1)!;
  const frameTop = active.doc.defaultView!.frameElement!.getBoundingClientRect().top;
  const paragraph = Array.from(active.doc.querySelectorAll('p')).find(
    (node) => node.getBoundingClientRect().top + frameTop >= 0,
  )!;
  const upperFrame = above.doc.defaultView!.frameElement!;
  const initialHeight = upperFrame.getBoundingClientRect().height;
  let growth = 0;
  const position = () =>
    paragraph.getBoundingClientRect().top +
    active.doc.defaultView!.frameElement!.getBoundingClientRect().top;
  const start = position();
  let expected = start,
    drift = 0;
  const block = above.doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  for (const h of [187, 0, 283, 0]) {
    block.style.height = h + 'px';
    above.doc.body.append(block);
    for (let i = 0; i < 4; i++) {
      reader.containerPosition += 2;
      expected -= 2;
      await frame();
      growth = Math.max(growth, upperFrame.getBoundingClientRect().height - initialHeight);
      drift = Math.max(drift, Math.abs(position() - expected));
    }
  }
  block.remove();
  reader.removeAttribute('no-preload');
  if (growth < 280) throw new Error('Upper chapter grew only ' + growth + 'px');
  return drift;
}
