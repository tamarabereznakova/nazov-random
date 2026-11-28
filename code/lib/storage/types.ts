export interface StoredObject {
  key: string;
  sizeBytes: number;
  checksum: string;
}

export interface StorageAdapter {
  /** Persist bytes and return the key needed to read them back. */
  put(key: string, data: Buffer, contentType: string): Promise<StoredObject>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}
