import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { expect, it } from 'vitest';
import { TxtToEpubConverter } from '@/utils/txt';

for (const language of ['zh', 'en']) {
  it.each([false, true])(
    'round-trips ' + language + ' TXT headings through XHTML and NCX (streaming %s)',
    async (large) => {
      const headings = (language === 'zh' ? ['第一卷', '第一章'] : ['Volume 1', 'Chapter 1']).map(
        (prefix) => prefix + ' A&B <甲> "C" \'D\'',
      );
      const padding = large ? ('<!--' + 'x'.repeat(65536) + '-->\n\n\n\n\n\n\n\n').repeat(128) : '';
      const preface = `序 & <A> "'`;
      const titles = [preface, ...headings];
      const source = new File(
        [padding, preface + '\nIntro\n', headings.map((title) => title + '\nBody').join('\n')],
        'test.txt',
      );
      expect(source.size > 8 * 1024 * 1024).toBe(large);
      const { file } = await new TxtToEpubConverter().convert({ file: source, language });
      const reader = new ZipReader(new BlobReader(file));
      try {
        const entries = await reader.getEntries();
        const read = async (path: string) => {
          const entry = entries.find((e) => e.filename === path);
          if (!entry || entry.directory) throw new Error(path);
          const doc = new DOMParser().parseFromString(
            await entry.getData(new TextWriter()),
            'application/xhtml+xml',
          );
          expect(doc.querySelector('parsererror')?.textContent).toBeUndefined();
          return doc;
        };
        const toc = await read('toc.ncx');
        expect([...toc.querySelectorAll('navLabel text')].map((el) => el.textContent)).toEqual(
          titles,
        );
        for (const [i, link] of [...toc.querySelectorAll('navPoint > content')].entries()) {
          const doc = await read(link.getAttribute('src')!.replace('./', ''));
          expect(doc.querySelector(['h3', 'h1', 'h2'][i]!)?.textContent).toBe(titles[i]);
          expect(doc.title).toBe(titles[i]);
          if (i === 0) expect(doc.body.querySelector('p')?.textContent).toBe('Intro');
        }
      } finally {
        await reader.close();
      }
    },
  );
}
