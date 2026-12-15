// Installed by Playwright before page scripts. This module is never in the app bundle.
export interface ProbeWindow extends Window {
  __cspDocumentBoundary(): Promise<void>;
  __cspJsonProof(id: string): Promise<void>;
  __cspReadWitness(id: string): string | undefined;
}

export function observeFixtureBodies({
  header,
  key,
  maxBytes,
}: {
  header: string;
  key: string;
  maxBytes: number;
}) {
  if (window.top !== window) return;
  const page = window as unknown as ProbeWindow;
  const boundary = page.__cspDocumentBoundary;
  void boundary();
  window.addEventListener('pagehide', () => void boundary());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void boundary();
  });

  // An exposed binding is callable by page code: it can wake the host but cannot
  // certify EOF. The host reads this immutable accessor in the issuing document.
  const witnesses: Record<string, string | undefined> = Object.create(null);
  const define = Object.defineProperty;
  define(window, '__cspReadWitness', { value: (id: string) => witnesses[id] });
  if (!window.isSecureContext) return; // Empty, immutable witness in the initial about:blank.
  const notify = page.__cspJsonProof;
  const nativeFetch = window.fetch.bind(window);
  const apply = Reflect.apply;
  const getBody = Object.getOwnPropertyDescriptor(Response.prototype, 'body')!.get!;
  const bodyUsed = Object.getOwnPropertyDescriptor(Response.prototype, 'bodyUsed')!.get!;
  const headers = Object.getOwnPropertyDescriptor(Response.prototype, 'headers')!.get!;
  const getHeader = Headers.prototype.get;
  const getReader = ReadableStream.prototype.getReader;
  const { read, cancel, releaseLock } = ReadableStreamDefaultReader.prototype;
  const getClosed = Object.getOwnPropertyDescriptor(
    ReadableStreamDefaultReader.prototype,
    'closed'
  )!.get!;
  const Bytes = Uint8Array;
  const Buffer = ArrayBuffer;
  const length = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(Bytes.prototype),
    'length'
  )!.get!;
  const set = Bytes.prototype.set;
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const observer = Symbol.for(key);
  window.fetch = async (input, init) => {
    const signal =
      init?.signal === undefined && input instanceof Request ? input.signal : init?.signal;
    const response = await nativeFetch(input, init);
    const id = apply(getHeader, apply(headers, response, []), [header]);
    if (!id) return response;
    const body = apply(getBody, response, []);
    const interrupt = () => {
      if (witnesses[id] === 'interrupted') return;
      witnesses[id] = 'interrupted';
      void notify(id);
    };
    if (!body || id in witnesses) {
      interrupt();
      return response;
    }
    witnesses[id] = 'pending';
    if (signal?.aborted) interrupt();
    else signal?.addEventListener('abort', interrupt, { once: true });

    // No clone, extra pull, tee, independent read or replacement body. Forward the
    // application's operations on its first pristine reader. Keep the native reader
    // private: cancel() closes a stream, so read().done AFTER cancel is not EOF.
    const buffer = new Buffer(maxBytes);
    const observed = new Bytes(buffer);
    let seen = 0,
      acquired = false,
      eof = false;
    define(body, 'getReader', {
      value(options?: ReadableStreamGetReaderOptions) {
        if (acquired || apply(bodyUsed, response, []) || options?.mode !== undefined) {
          interrupt();
          return apply(getReader, body, [options]);
        }
        acquired = true;
        const reader = apply(getReader, body, []);
        return {
          get closed() {
            return apply(getClosed, reader, []);
          },
          async read() {
            try {
              const result = await apply(read, reader, []);
              if (result.done) eof = true;
              else if (witnesses[id] === 'pending') {
                const size = apply(length, result.value, []);
                if (size > maxBytes - seen) interrupt();
                else {
                  apply(set, observed, [result.value, seen]);
                  seen += size;
                }
              }
              return result;
            } catch (error) {
              interrupt();
              throw error;
            }
          },
          cancel(reason?: unknown) {
            if (!eof) interrupt();
            return apply(cancel, reader, [reason]);
          },
          releaseLock() {
            if (!eof) interrupt();
            return apply(releaseLock, reader, []);
          },
        };
      },
    });
    // App validation and the native reader witness are independent requirements.
    define(response, observer, {
      value(purpose: string, bytes: Uint8Array<ArrayBuffer>) {
        if (!eof || signal?.aborted || witnesses[id] !== 'pending') {
          interrupt();
          return;
        }
        // Match the validation input to the native chunks before trusting the domain receipt.
        if (apply(length, bytes, []) !== seen) {
          interrupt();
          return;
        }
        for (let i = 0; i < seen; i++)
          if (bytes[i] !== observed[i]) {
            interrupt();
            return;
          }
        // Later owner cleanup is not an interruption of this completed body. Network
        // termination and the expected digest/status remain separate host obligations.
        signal?.removeEventListener('abort', interrupt);
        witnesses[id] = 'validating';
        void (async () => {
          const hash = new Bytes(await digest('SHA-256', new Bytes(buffer, 0, seen)));
          if (witnesses[id] !== 'validating') return;
          const digits = '0123456789abcdef';
          let hex = '';
          for (let i = 0; i < 32; i++) hex += digits[hash[i] >> 4] + digits[hash[i] & 15];
          witnesses[id] = `${purpose}:${hex}`;
          await notify(id);
        })();
      },
    });
    return response;
  };
}
