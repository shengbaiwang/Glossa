import { expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { tryNativePrefetchEpub } from '@/utils/tauriEpubBridge';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => true }));

it('retains the exact native OPF entry in the synthetic XML container', async () => {
  const opfPath = '甲 #50% & "one" <two>/book.opf';
  vi.mocked(invoke).mockResolvedValue({ entries: [], opfPath, opfBytes: [65] });
  const data = await tryNativePrefetchEpub('book.epub');
  const xml = data!.textCache.get('META-INF/container.xml')!;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  expect(doc.querySelector('rootfile')?.getAttribute('full-path')).toBe(opfPath);
  expect(data!.textCache.get(opfPath)).toBe('A');
});
