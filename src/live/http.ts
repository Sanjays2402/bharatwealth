import { isTauri } from '../db/database';
import hosts from './hosts.json';

export class HttpError extends Error { constructor(readonly status: number, readonly retryAfterMs: number | null, host: string) { super(`${host} answered ${status}`); } }
export type HttpGet = (url: string) => Promise<string>;

/**
 * The only way the app reaches the network. Requests carry nothing about the user beyond the
 * instrument codes being priced, and only go to the hosts listed in hosts.json.
 */
export const httpGet: HttpGet = async (url) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !hosts.includes(u.host)) throw new Error(`Blocked request to ${u.host}`);
  let res: Response;
  const signal = AbortSignal.timeout(45_000);
  if (isTauri()) {
    const { fetch: nativeFetch } = await import('@tauri-apps/plugin-http');
    res = await nativeFetch(url, { signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) BharatWealth' } });
  } else if (typeof window !== 'undefined') res = await fetch(`/proxy/${u.host}${u.pathname}${u.search}`, { signal });
  else res = await fetch(url, { signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) {
    const ra = Number(res.headers.get('retry-after'));
    throw new HttpError(res.status, ra > 0 ? ra * 1000 : null, u.host);
  }
  return res.text();
};
