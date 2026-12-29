import type { PreferenceStorage } from './market-chart.preference-store';

type Method = 'get' | 'set' | 'remove';
export const key = (...ids: string[]) => JSON.stringify(['market-chart', 2, ...ids]);
export const record = (fields: object) => JSON.stringify({ version: 2, ...fields });

export class Disk implements PreferenceStorage {
  readonly calls: [Method, string, string?][] = [];
  private waits = new Map<string, Promise<void>[]>();
  constructor(readonly bytes = new Map<string, string>()) {}
  restart() { return new Disk(this.bytes); }
  count(method: Method, key?: string) {
    return this.calls.filter(([op, k]) => method === op && (!key || key === k)).length;
  }
  delay(method: Method, key: string) {
    let release!: () => void;
    let reject!: (error: Error) => void;
    const wait = new Promise<void>((resolve, fail) => { release = resolve; reject = fail; });
    const queue = this.waits.get(method + key) ?? [];
    queue.push(wait);
    this.waits.set(method + key, queue);
    return { release, fail: () => reject(Error('Storage full')) };
  }
  async getItem(key: string) {
    this.calls.push(['get', key]);
    const value = this.bytes.get(key) ?? null;
    await this.waits.get('get' + key)?.shift();
    return value;
  }
  async setItem(key: string, value: string) {
    this.calls.push(['set', key, value]);
    await this.waits.get('set' + key)?.shift();
    this.bytes.set(key, value);
  }
  async removeItem(key: string) {
    this.calls.push(['remove', key]);
    await this.waits.get('remove' + key)?.shift();
    this.bytes.delete(key);
  }
}
