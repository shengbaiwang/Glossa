import { expect, it } from 'vitest';
import { DocumentLoader } from '@/libs/document';
import { TxtToEpubConverter } from '@/utils/txt';

it('opens raw TXT with the same spine, CFI, chapter bytes and TOC as its managed EPUB', async () => {
  const file = new File(['序\nIntro\n第一卷 A&B\n卷首\n第一章 <甲>\n正文'], '试读.txt');
  const packed = await new TxtToEpubConverter().convert({ file });
  const direct = await new DocumentLoader(file).open();
  const saved = await new DocumentLoader(packed.file).open();
  try {
    expect(direct.format).toBe(saved.format);
    expect(direct.book.toc).toEqual(saved.book.toc);
    expect(direct.book.metadata).toEqual(saved.book.metadata);
    const sections = (book: typeof direct.book) =>
      Promise.all(
        book.sections.map(async (s) => ({
          id: s.id,
          cfi: s.cfi,
          size: s.size,
          xhtml: await s.loadText!(),
        })),
      );
    expect(await sections(direct.book)).toEqual(await sections(saved.book));
  } finally {
    await direct.book.destroy?.();
    await saved.book.destroy?.();
  }
});
