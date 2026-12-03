import { TxtToEpubConverter } from './txt';
import { getOSPlatform } from './misc';
import { TxtConverterWorkerRequest, TxtConverterWorkerResponse } from './txt-worker-protocol';

interface ConvertTxtToEpubOptions {
  file: File;
  author?: string;
  language?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const LARGE_TXT_WORKER_BYPASS_BYTES = 16 * 1024 * 1024;

const convertTxtToEpubOnMainThread = async (options: ConvertTxtToEpubOptions) => {
  const converter = new TxtToEpubConverter();
  return converter.convert(options);
};

const runTxtWorker = async (
  type: TxtConverterWorkerRequest['type'],
  options: ConvertTxtToEpubOptions,
) => {
  if (typeof Worker === 'undefined') {
    throw new Error('Worker is not supported in current environment');
  }

  const { file, author, language, timeoutMs = DEFAULT_TIMEOUT_MS } = options;

  // Structured clone would copy the empty underlying Blob of a NativeFile/RemoteFile.
  const input =
    Object.getPrototypeOf(file) === File.prototype
      ? file
      : new File([await new Response(file.stream()).blob()], file.name, { type: file.type });
  return await new Promise<Exclude<TxtConverterWorkerResponse, { type: 'error' }>>(
    (resolve, reject) => {
      const worker = new Worker(new URL('../workers/txt-converter.worker.ts', import.meta.url), {
        type: 'module',
      });

      const cleanup = () => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`TXT conversion worker timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      worker.onmessage = (event: MessageEvent<TxtConverterWorkerResponse>) => {
        clearTimeout(timer);

        if (event.data.type === 'error') {
          cleanup();
          reject(new Error(event.data.payload.message));
          return;
        }

        cleanup();
        resolve(event.data);
      };

      worker.onerror = () => {
        clearTimeout(timer);
        cleanup();
        reject(new Error('TXT conversion worker failed'));
      };

      worker.onmessageerror = () => {
        clearTimeout(timer);
        cleanup();
        reject(new Error('TXT conversion worker message deserialization failed'));
      };

      const request: TxtConverterWorkerRequest = {
        type,
        payload: {
          file: input,
          author,
          language,
        },
      };
      try {
        worker.postMessage(request);
      } catch (error) {
        clearTimeout(timer);
        cleanup();
        reject(error);
      }
    },
  );
};

export const convertTxtToEpubWithFallback = async (options: ConvertTxtToEpubOptions) => {
  const os = typeof navigator !== 'undefined' ? getOSPlatform() : 'unknown';
  const shouldBypassWorker =
    (os === 'ios' && options.file.size > LARGE_TXT_WORKER_BYPASS_BYTES) ||
    typeof Worker === 'undefined';
  if (shouldBypassWorker) {
    return await convertTxtToEpubOnMainThread(options);
  }

  try {
    const response = await runTxtWorker('convert', options);
    if (response.type !== 'success') throw new Error('Unexpected TXT worker response');
    const { epubBuffer, name, bookTitle, chapterCount, language } = response.payload;
    return {
      file: new File([epubBuffer], name, { type: 'application/epub+zip' }),
      bookTitle,
      chapterCount,
      language,
    };
  } catch (error) {
    console.warn('TXT conversion worker failed, falling back to main thread:', error);
    return await convertTxtToEpubOnMainThread(options);
  }
};

export async function txtReadingLoader(file: File) {
  let entries: Map<string, Blob> | undefined;
  if (typeof Worker !== 'undefined') {
    try {
      const result = await runTxtWorker('reading', { file });
      if (result.type === 'reading') entries = result.entries;
    } catch (error) {
      console.warn('TXT reading worker failed, reading locally:', error);
    }
  }
  const files = entries ?? (await new TxtToEpubConverter().readingEntries(file));
  return {
    sha1: undefined,
    entries: Array.from(files.keys(), (filename) => ({ filename })),
    loadText: (name: string) => files.get(name)?.text() ?? null,
    loadBlob: (name: string) => files.get(name) ?? null,
    getSize: (name: string) => files.get(name)?.size ?? 0,
  };
}
