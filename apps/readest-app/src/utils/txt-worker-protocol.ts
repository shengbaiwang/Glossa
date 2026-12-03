export interface TxtConverterWorkerRequest {
  type: 'convert' | 'reading';
  payload: {
    file: File;
    author?: string;
    language?: string;
  };
}

export interface TxtConverterWorkerSuccess {
  type: 'success';
  payload: {
    epubBuffer: ArrayBuffer;
    name: string;
    bookTitle: string;
    chapterCount: number;
    language: string;
  };
}

export interface TxtConverterWorkerError {
  type: 'error';
  payload: {
    message: string;
  };
}

export type TxtReadingEntries = { type: 'reading'; entries: Map<string, Blob> };
export type TxtConverterWorkerResponse =
  | TxtConverterWorkerSuccess
  | TxtReadingEntries
  | TxtConverterWorkerError;
