import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { expect, it } from 'vitest';
import 'foliate-js/view.js';
import { DocumentLoader } from '@/libs/document';
import { computeBookNav, hydrateBookNav } from '@/services/nav';
import { enrichTocFromNavElements } from '@/services/nav/enrichment';
import type { FoliateView } from '@/types/view';
import { escapeXml } from '@/utils/xml';

const dir = '书 #50%25 &';
const names = ['50%_off.xhtml', 'a#b & 甲.xhtml', 'a%23b & 甲.xhtml'];
const labels = names.map((_, i) => 'Chapter ' + (i + 1));
const href = (name: string) => encodeURIComponent(name) + '#id%23%25';
const nav =
  '<nav epub:type="toc"><ol>' +
  names.map((name, i) => `<li><a href="${href(name)}">${labels[i]}</a></li>`).join('') +
  '</ol></nav>';
const html = (body: string) =>
  '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>' +
  body +
  '</body></html>';

async function makeBook(format: 'nav' | 'ncx' | 'embedded', folder = dir) {
  const zip = new ZipWriter(new BlobWriter());
  const add = (name: string, content: string) => zip.add(name, new TextReader(content));
  const spine =
    format === 'embedded'
      ? [...names, ...Array.from({ length: 62 }, (_, i) => i + '.xhtml')]
      : names;
  await add('mimetype', 'application/epub+zip');
  await add(
    'META-INF/container.xml',
    `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${escapeXml(folder)}/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  const toc =
    format === 'nav'
      ? '<item id="toc" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>'
      : '<item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>';
  await add(
    folder + '/book.opf',
    `<package xmlns="http://www.idpf.org/2007/opf" version="${format === 'nav' ? '3.0' : '2.0'}" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Paths</dc:title><dc:language>en</dc:language><dc:identifier id="id">paths</dc:identifier></metadata><manifest>${toc}${spine.map((s, i) => `<item id="s${i}" href="${encodeURIComponent(s)}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine toc="toc">${spine.map((_, i) => `<itemref idref="s${i}"/>`).join('')}</spine></package>`,
  );
  if (format === 'nav') await add(folder + '/nav.xhtml', html(nav));
  else
    await add(
      folder + '/toc.ncx',
      `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${(format === 'embedded' ? names.slice(0, 1) : names).map((s, i) => `<navPoint><navLabel><text>${labels[i]}</text></navLabel><content src="${href(s)}"/></navPoint>`).join('')}</navMap></ncx>`,
    );
  for (const [i, name] of spine.entries()) {
    await add(
      folder + '/' + name,
      html(
        `<p id="id#%">${i}</p><a href="${href(names[(i + 1) % names.length]!)}">Next</a>` +
          (format === 'embedded' && i === 0 ? nav : ''),
      ),
    );
  }
  const { book } = await new DocumentLoader(new File([await zip.close()], 'paths.epub')).open();
  return book;
}

it.each([
  'nav',
  'ncx',
] as const)('follows %s entries and body links in a packed EPUB with ambiguous names', async (format) => {
  const book = await makeBook(format);
  const view = document.createElement('foliate-view') as FoliateView;
  view.style.cssText = 'display:block;width:600px;height:400px';
  document.body.append(view);
  try {
    await view.open(book);
    view.renderer.setAttribute('no-preload', '');
    expect(book.toc?.map((item) => item.label)).toEqual(labels);
    for (const [i, name] of names.entries()) {
      const item = book.toc![i]!;
      expect(book.splitTOCHref(item.href)).toEqual([dir + '/' + name, 'id#%']);
      await view.goTo(item.href);
      const doc = view.renderer.getContents().find((c) => c.index === i)!.doc;
      expect(doc.getElementById('id#%')?.textContent).toBe(String(i));
      const dest = await view.resolveNavigation(item.href);
      expect(dest?.anchor?.(doc)).toBe(doc.getElementById('id#%'));
      doc.querySelector('a')!.click();
      const next = (i + 1) % names.length;
      await expect.poll(() => view.renderer.primaryIndex).toBe(next);
      expect(
        view.renderer
          .getContents()
          .find((c) => c.index === next)
          ?.doc.querySelector('p')?.textContent,
      ).toBe(String(next));
    }
  } finally {
    view.close();
    view.remove();
    await book.destroy?.();
  }
});

it('resolves embedded navigation in a sparse book using the same archive paths', async () => {
  const book = await makeBook('embedded');
  try {
    const toc = [...book.toc!];
    expect(await enrichTocFromNavElements(book, toc)).toBe(true);
    expect(toc.map((item) => book.splitTOCHref(item.href)[0])).toEqual(
      names.map((name) => dir + '/' + name),
    );
  } finally {
    await book.destroy?.();
  }
});

it('binds cached chapter-start CFIs to the correct entry when a raw name equals another navigation href', async () => {
  const book = await makeBook('nav', 'Text');
  try {
    for (const item of book.toc!) item.href = item.href.split('#')[0]!;
    hydrateBookNav(book, await computeBookNav(book));
    expect(book.toc!.map((item) => item.cfi)).toEqual(book.sections.map((section) => section.cfi));
  } finally {
    await book.destroy?.();
  }
});

it('reads native byte ranges and preserves exact names in case collisions', async () => {
  const { nativeEpubLoader } = await import('@/utils/tauriEpubBridge');
  const file = new File(['aBc'], 'ranges.epub');
  const entries = ['X', 'x', 'Only'].map((filename, offset) => ({
    filename,
    size: 1,
    compressed: 1,
    deflated: false,
    offset,
  }));
  const loader = nativeEpubLoader(file, { entries, textCache: new Map() })!;
  expect(await loader.loadText('x')).toBe('B');
  expect(await loader.loadText('X')).toBe('a');
  expect(await loader.loadText('only')).toBe('c');
  expect(await loader.loadBlob('missing')).toBeNull();
  expect(
    nativeEpubLoader(file, { entries: [{ ...entries[0]!, offset: 100 }], textCache: new Map() }),
  ).toBeNull();
});
