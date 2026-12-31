export type RequestObservation = {
  response(): void;
  parsed(): void;
  finish(outcome: 'success' | 'empty' | 'rejected' | 'invalid' | 'timedOut' | 'aborted'): void;
};

type RequestObserver = {
  claim(signal?: AbortSignal | null): RequestObservation | undefined;
  catalog(): RequestObservation | undefined;
};

let requestObserver: RequestObserver | undefined;

export function registerRequestObserver(observer: RequestObserver) {
  requestObserver = observer;
  return () => {
    if (requestObserver === observer) requestObserver = undefined;
  };
}

export function observeCatalogRead() {
  return requestObserver?.catalog();
}

/**
 * Resolve the API base URL.
 *
 * Local Expo starts load localhost from .env. EAS preview and production builds
 * supply the hosted URL from their build profiles. On Android, the start script
 * forwards the device's localhost:3000 to the development machine with ADB.
 */
export function resolveApiBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, '');

  return 'http://localhost:3000';
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Fetch wrapper with a default 15 s timeout via AbortController.
 * Drop-in replacement for global fetch — same signature, just adds timeout.
 */
export function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit & { timeoutMs?: number; feedRead?: RequestObservation; traceHttpBody?: boolean },
): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, feedRead: explicitRead, traceHttpBody, ...fetchInit } = init ?? {};

  const controller = new AbortController();
  const externalSignal = fetchInit.signal;
  const feedRead = explicitRead ?? (!fetchInit.method || fetchInit.method === 'GET' ? requestObserver?.claim(externalSignal) : undefined);
  const forwardAbort = () => {
    feedRead?.finish('aborted');
    controller.abort();
  };
  // Respect an existing signal, including one that was aborted before this call.
  if (externalSignal?.aborted) {
    forwardAbort();
  } else if (externalSignal) {
    externalSignal.addEventListener('abort', forwardAbort, { once: true });
  }

  const timer = setTimeout(() => {
    feedRead?.finish('timedOut');
    controller.abort();
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', forwardAbort);
  };
  try {
    const request = fetch(input, { ...fetchInit, signal: controller.signal });
    if (!feedRead) return request.finally(cleanup);
    return request.then(response => {
      feedRead.response();
      if (!response.ok && !traceHttpBody) feedRead.finish('rejected');
      return response;
    }, error => {
      feedRead.finish('rejected');
      throw error;
    }).finally(cleanup);
  } catch (error) {
    cleanup();
    feedRead?.finish('rejected');
    throw error;
  }
}
