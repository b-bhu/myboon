import { setupRent } from './exits';

export async function checkExitSetup(
  owner: string,
  child: number,
  signal: AbortSignal,
  read: () => Promise<Response>,
  report = (detail: object) => console.info('Phoenix TP/SL setup failed', detail),
  delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  for (let attempt = 1; attempt <= 3 && !signal.aborted; attempt++) {
    const start = Date.now();
    let status: number | undefined;
    let code = 'NETWORK';
    try {
      const response = await read();
      status = response.status;
      code = 'INVALID_JSON';
      const data = await response.json();
      if (!response.ok) {
        code = typeof data?.code === 'string' && /^[A-Z_]{1,64}$/.test(data.code) ? data.code : 'HTTP_ERROR';
        throw Error();
      }
      code = 'INVALID_SETUP_RESPONSE';
      return setupRent(data, owner, child);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof Error && error.name === 'AbortError') code = 'TIMEOUT';
      report({ child, attempt, status, code, elapsedMs: Date.now() - start });
      const transient = !status || status === 408 || status === 429 || status >= 500;
      if (transient && attempt < 3) {
        await delay(600 * attempt);
        continue;
      }
      if (code === 'POSITION_CHANGED') throw Error('Reopen this position to check its size.');
      if (code === 'TIMEOUT') throw Error('The setup check timed out.');
      if (!status) throw Error('Check your connection.');
      if (status === 429) throw Error('Please wait a moment before retrying.');
      throw Error('Couldn’t verify TP/SL setup.');
    }
  }
}
