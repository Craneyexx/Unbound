export interface R2ObjectLike {
  readonly body: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string | null;
  readonly httpMetadata?: { contentType?: string };
}

export interface R2BucketLike {
  head(key: string): Promise<unknown | null>;
  get(key: string): Promise<R2ObjectLike | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string | null,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export interface UnboundR2WorkerEnv {
  UNBOUND_BUCKET?: R2BucketLike;
  SYNC_TOKEN?: string;
}

declare const worker: {
  fetch(request: Request, env: UnboundR2WorkerEnv): Promise<Response>;
};

export default worker;
