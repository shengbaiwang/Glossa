import type { Locator, Page } from '@playwright/test';
import { BasePage } from './BasePage';

/**
 * The library page (`/library`, also rendered at `/`).
 */
export class LibraryPage extends BasePage {
  readonly container: Locator;
  readonly header: Locator;
  readonly bookshelf: Locator;
  readonly searchInput: Locator;
  readonly clearSearchButton: Locator;
  readonly emptyState: Locator;
  readonly emptyStateImportButton: Locator;
  readonly importMenu: Locator;
  readonly localFileImportItem: Locator;

  constructor(page: Page) {
    super(page);
    this.container = page.locator('[aria-label="Your Library"]');
    this.header = page.locator('.glossa-library-header');
    this.bookshelf = page.locator('[aria-label="Bookshelf"]');
    this.searchInput = page.locator('.search-input');
    this.clearSearchButton = page.locator('[aria-label="Clear Search"]');
    this.emptyState = page.getByRole('heading', { name: 'Start your library' });
    this.emptyStateImportButton = page.locator('.hero').getByRole('button', {
      name: 'Import Books',
    });
    this.importMenu = page.locator('.menu-container');
    this.localFileImportItem = this.importMenu.getByRole('menuitem', { name: 'Import files' });
  }

  async goto(): Promise<void> {
    await this.page.goto('/library');
    await this.container.waitFor({ state: 'visible' });
  }

  bookCards(): Locator {
    return this.bookshelf.locator('[data-book-hash]');
  }

  /**
   * Import through the header, which is available for both empty and populated shelves.
   *
   * The file `<input>` is created off-DOM (see `useFileSelector.selectFileWeb`),
   * so a `filechooser` event must be awaited rather than locating an
   * `<input type="file">`.
   */
  async importBook(filePath: string): Promise<void> {
    await this.header.getByRole('button', { name: 'Import Books' }).click();
    await this.localFileImportItem.waitFor({ state: 'visible' });

    const chooserPromise = this.page.waitForEvent('filechooser');
    await this.localFileImportItem.click();
    const chooser = await chooserPromise;
    await chooser.setFiles(filePath);
  }

  async openFirstBook(): Promise<void> {
    await this.bookCards().first().press('Enter');
  }
}
