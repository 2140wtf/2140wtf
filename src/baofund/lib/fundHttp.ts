/** BAO Fund's HTTP boundary. All callers use the base for the selected
 *  universe (demo or testnet - see fundNetwork.ts); mutations are single-shot. */
import { fundNetworkApiBase, isDemoNetwork } from './fundNetwork';

const DEFAULT_TIMEOUT_MS = 30_000;

/** Signs Nostr events (NIP-98); returns the raw signed event object. */
export interface FundHttpSigner {
  signEvent(event: {
    kind: number;
    created_at: number;
    tags: string[][];
    content: string;
  }): Promise<unknown>;
}

export class FundHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'FundHttpError';
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * NIP-98 (kind 27235) auth for the BAO Fund API: `u` = the request audience
 * (the actual request URL, or the canonical sign-origin URL when the browser
 * goes through the same-origin proxy), `method` uppercased, a `nonce` tag,
 * and - for body requests - a `payload` tag with the sha256 hex of the exact
 * body string. The API consumes the event id to prevent replays, so every
 * call signs fresh.
 */
async function nip98Header(
  signer: FundHttpSigner,
  url: string,
  method: string,
  body?: string,
): Promise<string> {
  const payloadHash = body === undefined ? undefined : await sha256Hex(body);
  const tags = [['u', url], ['method', method.toUpperCase()], ['nonce', crypto.randomUUID()]];
  if (payloadHash) tags.push(['payload', payloadHash]);
  const event = await signer.signEvent({
    kind: 27235,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: '',
  });
  return `Nostr ${btoa(JSON.stringify(event))}`;
}

/**
 * API origin WITHOUT /v1 (env override wins). Callers pass paths starting
 * with `/v1/...`; the request engine appends the suffix exactly once.
 */
export function fundApiOrigin(): string {
  return validateFundApiBase(fundNetworkApiBase());
}

/** True when the configured base is a same-origin path (e.g. `/fund-api`)
 *  rather than an absolute URL. Only relative bases use the sign origin. */
function isRelativeBase(base: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(base.trim());
}

/**
 * Canonical Fund API origin used ONLY for the NIP-98 `u` when the browser
 * reaches the API through the same-origin `/fund-api` proxy (dev, or a
 * self-hosted proxy). The API's NIP-98 allowlist validates the audience
 * against `app.bao.network` / `bao.fund`, so a localhost `u` is rejected
 * with `AUTH_AUDIENCE_MISMATCH`. Must be a bare https origin: no
 * credentials, path, query or fragment. Absent = legacy behavior (sign the
 * actual request URL).
 */
function fundApiSignOrigin(): string | undefined {
  const raw = (import.meta.env.VITE_BAO_FUND_API_SIGN_ORIGIN as string | undefined)?.trim();
  if (!raw) return undefined;
  let url: URL;
  try { url = new URL(raw); }
  catch { throw new FundHttpError('Configure a valid BAO Fund API sign origin', 0, 'fund_api_configuration'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      (url.pathname !== '/' && url.pathname !== '')) {
    throw new FundHttpError('BAO Fund API sign origin must be a bare https origin', 0, 'fund_api_configuration');
  }
  return url.origin;
}

/** NIP-98 audience for a request the browser sends to `url`: the canonical
 *  sign-origin URL when a same-origin proxy base is configured, otherwise
 *  the real request URL. Validation happens before any signing or fetch. */
function fundNip98Audience(url: string, base: string): string {
  if (!isRelativeBase(base)) return url;
  const signOrigin = fundApiSignOrigin();
  if (!signOrigin) return url;
  let parsed: URL;
  try { parsed = new URL(url); }
  catch { throw new FundHttpError('Configure a BAO Fund API URL', 0, 'fund_api_configuration'); }
  return `${signOrigin}${parsed.pathname}${parsed.search}`;
}

/** Reject legacy shared service paths, credentials and accidental /v1 bases.
 * NIP-98 needs the absolute URL, including for same-origin proxy requests. */
function validateFundApiBase(base: string): string {
  let url: URL;
  try { url = new URL(base, typeof location === 'undefined' ? undefined : location.origin); }
  catch { throw new FundHttpError('Configure a BAO Fund API URL', 0, 'fund_api_configuration'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // The demo universe legitimately lives on the shared demo host (`/bao-api`).
  // Testnet keeps rejecting shared/markets bases: its API is dedicated and
  // non-custodial, and mixing universes is exactly what this guard prevents.
  const demo = isDemoNetwork();
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.username || url.password || url.search || url.hash ||
      (!demo && /(?:^|\/)bao-api(?:\/|$)/.test(url.pathname)) || /\/v1\/?$/.test(url.pathname) ||
      (!demo && ['bao.markets', 'relay.bao.network'].includes(url.hostname))) {
    throw new FundHttpError('BAO Fund requires its own API base, without credentials or /v1 suffix', 0, 'fund_api_configuration');
  }
  return url.href.replace(/\/+$/, '');
}

export interface FundFetchOptions {
  method?: string;
  body?: unknown;
  /** When present, sends a fresh NIP-98 Authorization header per attempt. */
  signer?: FundHttpSigner;
  /** Per-attempt timeout; ignored when `signal` is provided. Default 30s. */
  timeoutMs?: number;
  /** External abort signal - wins over the timeout. */
  signal?: AbortSignal;
  /** Escape hatch for callers targeting a non-standard deployment. */
  base?: string;
}

interface WireError {
  error?: { code?: unknown; message?: unknown };
  message?: unknown;
}

function wireErrorMessage(json: unknown, status: number): string {
  const w = (json ?? {}) as WireError;
  if (typeof w.error?.message === 'string' && w.error.message) return w.error.message;
  if (typeof w.message === 'string' && w.message) return w.message;
  // Some failures (notably NIP-98 AUTH_AUDIENCE_MISMATCH / AUTH_REPLAY) carry
  // only a machine code. Collapsing those to a bare "HTTP 403" hides the one
  // actionable detail from the donor/operator — keep the code in the message.
  const code = wireErrorCode(json);
  return code ? `HTTP ${status} (${code})` : `HTTP ${status}`;
}

function wireErrorCode(json: unknown): string | undefined {
  const code = ((json ?? {}) as WireError)?.error?.code;
  return typeof code === 'string' && code ? code : undefined;
}

/**
 * NIP-98 transport header for one request. Same-origin calls ride
 * `X-Nostr-Auth` so the browser's Basic credentials for the access gate keep
 * the `Authorization` header. Cross-origin calls (the GitHub-Pages hub
 * calling `app.bao.network/fund-api`) MUST use the standard
 * `Authorization: Nostr …` form: the API's CORS preflight allowlist exposes
 * `Authorization` but not `X-Nostr-Auth`, so the custom header would be
 * blocked before the request leaves the browser.
 */
function nip98AuthHeaderName(url: string): 'Authorization' | 'X-Nostr-Auth' {
  try {
    return new URL(url).origin === globalThis.location?.origin ? 'X-Nostr-Auth' : 'Authorization';
  } catch {
    return 'Authorization';
  }
}

/** Transport + audience split: the header NAME follows the URL the browser
 *  actually fetches (same-origin rides X-Nostr-Auth), while the signed `u`
 *  may be the canonical sign-origin URL behind the proxy. */
async function nip98AuthHeadersFor(
  signer: FundHttpSigner,
  fetchUrl: string,
  audienceUrl: string,
  method: string,
  body?: string,
): Promise<Record<string, string>> {
  return { [nip98AuthHeaderName(fetchUrl)]: await nip98Header(signer, audienceUrl, method, body) };
}

/**
 * NIP-98 transport headers for a RAW fetch call site (anything that cannot
 * use `fundFetch`/`fundRequest`). Never build an auth header by hand: the
 * same-origin/cross-origin choice above is the whole point of this module.
 * Callers spread the result into their own headers (e.g. `...await
 * nip98AuthHeaders(signer, url, 'GET')`). A same-origin Fund API URL behind
 * the proxy is signed with the configured canonical sign origin.
 */
export async function nip98AuthHeaders(
  signer: FundHttpSigner,
  url: string,
  method: string,
  body?: string,
): Promise<Record<string, string>> {
  const base = fundNetworkApiBase();
  let sameOrigin = false;
  try { sameOrigin = new URL(url).origin === globalThis.location?.origin; } catch { /* malformed: sign as-is */ }
  const audience = sameOrigin ? fundNip98Audience(url, base) : url;
  return nip98AuthHeadersFor(signer, url, audience, method, body);
}

async function doFetch(
  url: string,
  audience: string,
  opts: FundFetchOptions,
  method: string,
  bodyStr: string | undefined,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (bodyStr !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.signer) Object.assign(headers, await nip98AuthHeadersFor(opts.signer, url, audience, method, bodyStr));
  return fetch(url, {
    method,
    redirect: 'error',
    headers,
    body: bodyStr,
    signal: opts.signal ?? AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
}

async function parseJson(res: Response): Promise<unknown> {
  return res.json().catch(() => ({}));
}

/** Execute exactly once against the selected Fund endpoint. Invalid proxy
 * responses are errors, never a reason to send Fund data to another project. */
async function runEngine(path: string, opts: FundFetchOptions): Promise<Response> {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\#]|%(?:2e|2f|5c)/i.test(path) || /(?:^|\/)\.\.?(?:\/|$)/.test(path)) {
    throw new FundHttpError('Invalid Fund API resource path', 0, 'fund_api_path');
  }
  const method = (opts.method ?? 'GET').toUpperCase();
  const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const configuredBase = opts.base === undefined ? fundNetworkApiBase() : opts.base;
  const base = validateFundApiBase(configuredBase);
  const resource = opts.base === undefined && path.startsWith('/v1/') ? path.slice(3) : path;
  const url = opts.base === undefined ? `${base}/v1${resource}` : `${base}${resource}`;
  // Configuration is validated even for unsigned calls: a malformed sign
  // origin fails closed before any I/O.
  const audience = fundNip98Audience(url, configuredBase);
  const res = await doFetch(url, audience, opts, method, bodyStr);
  if (!res.ok) {
    const body = await parseJson(res);
    throw new FundHttpError(wireErrorMessage(body, res.status), res.status, wireErrorCode(body));
  }
  const type = res.headers?.get?.('content-type');
  if (type && !type.includes('application/json')) throw new FundHttpError('Fund API returned a non-JSON response', res.status, 'fund_api_wrong_service');
  return res;
}

/** Parsed JSON response plus HTTP status (for flows like 202-pending claims). */
export interface FundResponse<T> {
  status: number;
  data: T;
}

/** Single-shot authenticated JSON call. Mutations are NEVER auto-retried. */
export async function fundRequest<T>(path: string, opts: FundFetchOptions = {}): Promise<FundResponse<T>> {
  const res = await runEngine(path, opts);
  return { status: res.status, data: (await parseJson(res)) as T };
}

/** fundRequest without the status - the common case. */
export async function fundFetch<T>(path: string, opts: FundFetchOptions = {}): Promise<T> {
  return (await fundRequest<T>(path, opts)).data;
}

/**
 * Raw response from the configured Fund service, with body unread.
 */
export async function fundFetchResponse(path: string, opts: FundFetchOptions = {}): Promise<Response> {
  return runEngine(path, opts);
}
