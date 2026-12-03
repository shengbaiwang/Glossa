import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdir, remove } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';
import { migrate } from '@/services/database/migrate';
import { getMigrations } from '@/services/database/migrations';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import { NativeDatabaseService } from '@/services/database/nativeDatabaseService';

// Nested under the webdriver capability's allowed fs scope
// (**/.readest-test-sandbox-tauri/**), in a subdir of our own so cleanup
// cannot collide with other test files using the same sandbox root.
const SANDBOX_DIR = `${process.env['CWD']}/.readest-test-sandbox-tauri/db-close-isolation`;

describe('NativeDatabaseService (native Tauri)', () => {
  beforeAll(async () => {
    await mkdir(SANDBOX_DIR, { recursive: true });
  });

  afterAll(async () => {
    await remove(SANDBOX_DIR, { recursive: true });
  });

  it('checkpoints a written statistics file through the native row-returning API', async () => {
    expect(await invoke('get_app_identifier')).toBe('com.bilingify.readest.webdriver-test');
    const file = `sqlite:${SANDBOX_DIR}/checkpoint.db`;
    const db = await NativeDatabaseService.open(file);
    const stats = StatisticsDb.from(db);
    const interval = {
      id: crypto.randomUUID(),
      bookHash: 'test-clock',
      sessionId: crypto.randomUUID(),
      startMs: Date.now(),
      durationMs: 3000,
    };
    try {
      await migrate(db, getMigrations('statistics'));
      await stats.appendReadingIntervals([interval]);
      await expect(stats.checkpoint()).resolves.toBeUndefined();
    } finally {
      await db.close();
    }
    const reopened = await NativeDatabaseService.open(file);
    try {
      expect(
        await StatisticsDb.from(reopened).getBookReadingTime(interval.bookHash, interval.sessionId),
      ).toEqual({ bookMs: 3000, sessionMs: 3000 });
    } finally {
      await reopened.close();
    }
  });

  // The plugin's arg-less close() drains every open connection app-wide, so a
  // service closing "its own" database must pass its path or it kills every
  // other database too (statistics.db "database ... not loaded", READEST-6).
  it('closing one database leaves other connections loaded', async () => {
    const a = await NativeDatabaseService.open(`sqlite:${SANDBOX_DIR}/close-isolation-a.db`);
    const b = await NativeDatabaseService.open(`sqlite:${SANDBOX_DIR}/close-isolation-b.db`);
    try {
      await b.close();
      await expect(a.select<{ one: number }>('SELECT 1 AS one')).resolves.toEqual([{ one: 1 }]);
    } finally {
      await a.close().catch(() => {});
    }
  });
});
