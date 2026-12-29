/**
 * bao.markets fundraising API client (DEMO).
 *
 * Talks to the /v1/fundraisers surface of a bao.markets API instance over
 * HTTP only — no tournament/markets code is imported into this repo. Reads
 * are anonymous; mutations authenticate with NIP-98 (a kind-27235 event
 * signed by the user's Nostr signer, sent as `Authorization: Nostr <b64>`).
 *
 * The API is in DEMO mode (signet): contributions are recorded but no real
 * payment is verified or settled. The UI must label the flow accordingly.
 */

import { baoNip98Header, type BaoApiSigner } from '@/lib/baoApiAuth';
import type { BaoPoolModel } from '@/lib/baoMarketParser';
import { baoNetworkEndpoints, getBaoNetwork } from '@/lib/baoNetwork';
import type { MilestoneEvidenceV1 } from '@/lib/baoWorkContract';

export type BaoFundraiserFormat = 'milestones' | 'stream';

export interface BaoFundraiser {
  id: string;
  title: string;
  description: string | null;
  owner_pubkey: string;
  runner_type: 'agent' | 'human' | 'agent_human';
  goal_sats: number;
  raised_sats: number;
  status: 'open' | 'funded' | 'completed' | 'cancelled';
  settlement_rail: string;
  network: string;
  created_at: string;
  /** v2: payout format. Missing on legacy rows → treat as 'milestones'. */
  format?: BaoFundraiserFormat;
  category?: string | null;
  /** Free-form discovery tags (e.g. "mining, app doing xyz"). Category is fixed to 'bao-fund' at creation. */
  subcategory?: string | null;
  /** v2 stream fields (unix seconds) */
  stream_start_at?: number | string | null;
  stream_end_at?: number | string | null;
  claimed_sats?: number;
  /** v2 computed stream fields returned by GET /:id */
  stream_vested_sats?: number;
  stream_claimable_sats?: number;
  /**
   * Set when the campaign was created relay-first: the id of the ingested
   * kind-38003 intent event. Clients poll the list endpoint for their intent
   * id to learn the campaign id.
   */
  nostr_event_id?: string | null;
}

export type BaoMilestoneStatus = 'locked' | 'unlocked' | 'released' | 'refunded';

export interface BaoMilestone {
  id: string;
  fundraiser_id: string;
  idx: number;
  title: string;
  description: string | null;
  amount_sats: number;
  status: BaoMilestoneStatus;
  unlocked_at: string | null;
  released_at: string | null;
  payout_reference: string | null;
  /** v2: every milestone IS a prediction market on bao.markets. */
  market_id?: string | null;
  question?: string | null;
  criteria?: string | null;
  deadline_at?: number | string | null;
  /** Runner fee in basis points (100 = 1.0%, 214 = 2.14%, 421 = 4.21%). */
  fee_bps?: number;
  /** Outcome of the linked market once resolved. */
  market_resolution?: 'yes' | 'no' | null;
  proof_event_id?: string | null;
}

export interface BaoContribution {
  id: number;
  fundraiser_id: string;
  contributor_pubkey: string;
  amount_sats: number;
  rail: string;
  reference: string | null;
  created_at: string;
}

export const BAO_RAILS = ['l1', 'lightning', 'bolt12', 'cashu', 'spark', 'ark', 'liquid', 'nwc', 'fedimint'] as const;
export type BaoRail = (typeof BAO_RAILS)[number];

export const BAO_RAIL_LABELS: Record<BaoRail, string> = {
  l1: 'On-chain (L1)',
  lightning: 'Lightning',
  bolt12: 'BOLT12',
  cashu: 'Cashu',
  spark: 'Spark',
  ark: 'Ark',
  liquid: 'Liquid',
  nwc: 'NWC',
  fedimint: 'Fedimint',
};

/**
 * Rails that work end-to-end on bao.markets today: they have live settlement
 * methods on the market coordinator (lightning / cashu / taproot≈L1) AND a
 * working demo faucet claim. The DEMO fundraiser ledger *accepts* all nine
 * rails (contributions are recorded, not settled), but the rest have no live
 * settlement adapter yet — the UI offers them disabled as "soon" so nobody
 * picks a rail that can't actually pay out.
 */
export const BAO_LIVE_RAILS: readonly BaoRail[] = ['lightning', 'cashu', 'l1'];

export function isBaoRailLive(rail: BaoRail): boolean {
  return BAO_LIVE_RAILS.includes(rail);
}

/** Where users claim free demo sats (₿AO Demo Network faucet, 21,400 sats per rail per 24h). */
export const BAO_MARKETS_URL = 'https://bao.markets';

/** Base URL of the bao.markets API (no trailing slash). */
export function baoApiBase(network: import('@/lib/baoNetwork').BaoNetworkId = getBaoNetwork()): string {
  if (network === 'testnet') return baoNetworkEndpoints('testnet').fundApi;
  const fromEnv = (import.meta.env.VITE_BAO_FUNDRAISING_API_URL as string | undefined)?.replace(/\/+$/, '');
  if (fromEnv) return fromEnv;
  // No local API: dev and deployed builds alike talk to the public bao.markets
  // API. The env var remains as an explicit override.
  return 'https://relay.bao.network/bao-api';
}


/**
 * Parse an API date field. TIMESTAMPTZ columns arrive as ISO strings over
 * JSON, while older records/callers used unix seconds — accept both.
 * Returns null for missing/unparseable values (never an Invalid Date).
 */
export function baoApiDate(value: number | string | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return new Date(value * 1000);
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

/** A non-2xx BAO API response, preserving the machine code for callers. */
export class BaoApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'BaoApiError';
  }
}

interface ApiErrorBody {
  error?: { message?: string; code?: string };
  meta?: { request_id?: string };
}

async function apiFetch<T>(path: string, opts?: { method?: string; body?: unknown; signer?: BaoApiSigner }): Promise<T> {
  const url = `${baoApiBase()}${path}`;
  const method = opts?.method ?? 'GET';
  const body = opts?.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const headers: Record<string, string> = {};
  if (opts?.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts?.signer) headers['Authorization'] = await baoNip98Header(opts.signer, url, method, body);

  const res = await fetch(url, {
    method,
    headers,
    body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = (json as ApiErrorBody)?.error;
    const msg = error?.message ?? `HTTP ${res.status}`;
    throw new BaoApiError(msg, res.status, error?.code, (json as ApiErrorBody)?.meta?.request_id);
  }
  return json as T;
}

interface ListEnvelope<T> {
  data: T;
  pagination?: { limit: number; offset: number; total: number; has_more: boolean };
}

export async function fetchFundraisers(status?: string): Promise<BaoFundraiser[]> {
  // Follow the pagination envelope: the default page is small, and silently
  // reading only page 1 hides campaigns once the list outgrows it — including
  // the one just created (the relay-first create poll matches on this list).
  const out: BaoFundraiser[] = [];
  let offset = 0;
  const limit = 100;
  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (status) params.set('status', status);
    const res = await apiFetch<ListEnvelope<BaoFundraiser[]>>(`/v1/fundraisers?${params}`);
    out.push(...res.data);
    if (!res.pagination?.has_more || res.data.length === 0) break;
    offset += res.data.length;
  }
  return out;
}

export async function fetchFundraiser(id: string): Promise<{ fundraiser: BaoFundraiser; milestones: BaoMilestone[] }> {
  const res = await apiFetch<{ data: { fundraiser: BaoFundraiser; milestones: BaoMilestone[] } }>(`/v1/fundraisers/${encodeURIComponent(id)}`);
  return res.data;
}

/** Server-side campaign-creation quota state (2/hour, 5/day; admins exempt). */
export interface BaoFundraiserQuota {
  is_admin: boolean;
  used_hour: number;
  used_day: number;
  limit_hour: number;
  limit_day: number;
  allowed: boolean;
  retry_after_sec: number;
}

/**
 * Pre-check the anti-spam quota before publishing a create intent the bridge
 * would silently drop. Returns null when the endpoint isn't deployed yet —
 * callers must treat null as "unknown, proceed" (the server still enforces).
 */
export async function fetchFundraiserQuota(pubkey: string): Promise<BaoFundraiserQuota | null> {
  try {
    const res = await apiFetch<{ data: BaoFundraiserQuota }>(`/v1/fundraisers/quota?pubkey=${pubkey}`);
    return res.data;
  } catch {
    return null;
  }
}

export async function fetchContributions(id: string): Promise<BaoContribution[]> {
  const res = await apiFetch<{ data: BaoContribution[] }>(`/v1/fundraisers/${encodeURIComponent(id)}/contributions`);
  return res.data;
}

export interface CreateMilestoneInput {
  title: string;
  description?: string;
  amount_sats: number;
  /** Delivery criteria — becomes the prediction-market question. */
  criteria?: string;
  /** Unix seconds. */
  deadline_at?: number;
  fee_bps?: number;
}

export interface CreateFundraiserInput {
  title: string;
  description?: string;
  runner_type: 'agent' | 'human' | 'agent_human';
  goal_sats: number;
  settlement_rail: BaoRail;
  format?: BaoFundraiserFormat;
  category?: string;
  /** Free-form discovery tags (max 128 chars). Category is fixed to 'bao-fund' server-side. */
  subcategory?: string | null;
  milestones?: CreateMilestoneInput[];
  /** Stream format: vesting window in unix seconds (required iff format='stream'). */
  stream_start_at?: number;
  stream_end_at?: number;
  /**
   * Relay-first fallback provenance: the kind-38003 intent id published before
   * the REST fallback fired. The API stores it on the campaign so the bridge
   * skips the intent when it eventually backfills — no duplicate campaign.
   */
  nostr_event_id?: string;
}

export interface CreateFundraiserResult {
  fundraiser: BaoFundraiser;
  milestones: BaoMilestone[];
  /** One prediction market per milestone (milestones format only). */
  markets?: { milestone_id: string; market_id: string }[];
}

export async function createFundraiser(
  signer: BaoApiSigner,
  input: CreateFundraiserInput,
): Promise<CreateFundraiserResult> {
  const res = await apiFetch<{ data: CreateFundraiserResult }>('/v1/fundraisers', {
    method: 'POST',
    body: input,
    signer,
  });
  return res.data;
}

/** Kind of the ₿AO Fund campaign-creation intent the bao.markets bridge ingests. */
export const BAO_FUNDRAISER_CREATE_KIND = 38003;

/**
 * Relay the bao.markets bridge subscribes to for creation intents.
 *
 * Default to the canonical `relay.bao.markets` host: the dotted
 * `bao.network` names are aliases that have lapsed before. Override with
 * VITE_BAO_RELAY_URL for a local/private relay.
 */
export function baoRelayUrl(): string {
  return (import.meta.env.VITE_BAO_RELAY_URL as string | undefined) ?? 'wss://relay.bao.markets';
}

/**
 * Network tag the bridge filters intents on. The public bao.markets
 * deployment is the signet demo; override only when pointing at a local API.
 */
function baoNetwork(): string {
  if (getBaoNetwork() === 'testnet') return 'testnet';
  return (import.meta.env.VITE_BAO_NETWORK as string | undefined) ?? 'demo';
}

export interface RelayCreateOptions {
  /**
   * Publish a signed event (e.g. `useNostrPublish().mutateAsync`). Must accept
   * the `relay` override so the intent lands on the ₿AO relay the bridge
   * subscribes to, regardless of the user's relay set.
   */
  publish: (t: { kind: number; content: string; tags: string[][]; relay?: string }) => Promise<{ id: string }>;
  /** How long to poll the list API for the ingested campaign (default 30s). */
  timeoutMs?: number;
  /** Poll interval (default 2s). */
  intervalMs?: number;
}

/**
 * Relay-first campaign creation. Publishes the SAME body the REST route
 * accepts as a signed kind-38003 intent to the ₿AO relay; the bao.markets
 * bridge verifies the signature (the same proof of key control as the REST
 * route's NIP-98 auth), quota-checks the author, and runs the identical
 * creation core. The campaign then appears in the list API carrying
 * `nostr_event_id` = the intent's id, which we poll for.
 *
 * Falls back to the REST POST when the relay publish fails or the campaign
 * doesn't surface within the timeout (bridge down, quota hit, relay policy
 * change) — creation keeps working even with the bridge offline.
 *
 * The `d` tag is a random UUID per intent: kind 38003 is addressable, and a
 * stable `d` would let a second intent REPLACE an un-ingested first one on
 * the relay before the bridge's backfill scan ever sees it.
 */
export async function createFundraiserRelayFirst(
  signer: BaoApiSigner,
  input: CreateFundraiserInput,
  opts: RelayCreateOptions,
): Promise<{ result: CreateFundraiserResult; via: 'relay' | 'rest' }> {
  let intentId: string | undefined;
  try {
    const intent = await opts.publish({
      kind: BAO_FUNDRAISER_CREATE_KIND,
      content: JSON.stringify(input),
      tags: [['d', `frc-${crypto.randomUUID()}`], ['n', baoNetwork()], ['alt', '₿AO Fund campaign create intent']],
      relay: baoRelayUrl(),
    });
    intentId = intent.id;
    const found = await pollForRelayCreatedFundraiser(intent.id, opts);
    if (found) return { result: found, via: 'relay' };
  } catch {
    // Relay path unavailable — fall through to the REST route.
  }
  // REST fallback: carry the intent id so the bridge skips it when it
  // eventually backfills — otherwise the campaign is created twice.
  return { result: await createFundraiser(signer, intentId ? { ...input, nostr_event_id: intentId } : input), via: 'rest' };
}

/** Poll the list API until the bridge-ingested campaign (by intent id) appears. */
async function pollForRelayCreatedFundraiser(
  intentEventId: string,
  opts: RelayCreateOptions,
): Promise<CreateFundraiserResult | null> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  const interval = opts.intervalMs ?? 2_000;
  while (Date.now() < deadline) {
    const list = await fetchFundraisers().catch(() => null);
    const hit = list?.find((f) => f.nostr_event_id === intentEventId);
    if (hit) {
      const detail = await fetchFundraiser(hit.id);
      return {
        fundraiser: detail.fundraiser,
        milestones: detail.milestones,
        markets: detail.milestones
          .filter((m) => m.market_id)
          .map((m) => ({ milestone_id: m.id, market_id: m.market_id! })),
      };
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  return null;
}

export interface ContributeResult {
  /** DEMO mode marker (replaces the old `test` flag). */
  demo?: boolean;  /** Legacy flag returned by older API versions. */
  test?: boolean;
  payment_instructions: { kind: string } & Record<string, unknown>;
  fundraiser: BaoFundraiser;
  milestones: BaoMilestone[];
  replayed?: boolean;
}

export async function contributeToFundraiser(
  signer: BaoApiSigner,
  id: string,
  input: { amount_sats: number; rail: BaoRail; reference?: string; idempotencyKey?: string; preferredModel?: string },
): Promise<ContributeResult> {
  const res = await apiFetch<{ data: ContributeResult }>(`/v1/fundraisers/${encodeURIComponent(id)}/contribute`, {
    method: 'POST',
    body: {
      amount_sats: input.amount_sats,
      rail: input.rail,
      reference: input.reference,
      // Donor's AI judge-model vote (sats-weighted; counts for donations ≥ 1,000 sats).
      ...(input.preferredModel ? { preferred_model: input.preferredModel } : {}),
      // The caller should pass a STABLE key per checkout intent so a retry
      // after a network timeout dedupes server-side (the API returns
      // `replayed: true` for repeats). A per-call Date.now() key — the old
      // behaviour — made every retry a brand-new contribution.
      idempotency_key: input.idempotencyKey ?? `2140:${id}:${input.rail}:${input.amount_sats}:${crypto.randomUUID()}`,
    },
    signer,
  });
  return res.data;
}

export interface ReleaseMilestoneResult {
  milestone: BaoMilestone;
  fundraiser: BaoFundraiser;
  /** Gross milestone amount in sats (before the AI verification fee). */
  milestone_amount_sats?: number;
  /** AI verification fee deducted from this release, in msats. */
  verification_fee_msats?: number;
  /** Net amount the project receives, in sats. */
  released_sats?: number;
}

export async function releaseMilestone(
  signer: BaoApiSigner,
  fundraiserId: string,
  milestoneId: string,
  opts?: { payout_reference?: string; proof_event_id?: string; idempotency_key?: string },
): Promise<ReleaseMilestoneResult> {
  const res = await apiFetch<{ data: ReleaseMilestoneResult }>(
    `/v1/fundraisers/${encodeURIComponent(fundraiserId)}/milestones/${encodeURIComponent(milestoneId)}/release`,
    { method: 'POST', body: opts ?? {}, signer },
  );
  return res.data;
}

// ─── AI milestone verification (Orbiter) ─────────────────────────────────────

/** Default AI judge model (used when no donor preference is recorded). */
export const DEFAULT_VERIFICATION_MODEL = 'moonshotai/kimi-k3';

/** Curated judge model from GET /v1/verification/models. */
export interface VerificationModel {
  /** Routstr/OpenRouter model id. */
  id: string;
  /** Human-readable display name. */
  name: string;
  /** Provider prefix (e.g. 'moonshotai'). */
  provider: string;
  /** Input price in msats per 1M tokens. */
  input_msats_per_1m: number;
  /** Output price in msats per 1M tokens. */
  output_msats_per_1m: number;
  /** Whether the model accepts image input. */
  vision: boolean;
  /** Rough quality tier, for display only. */
  tier: string;
}

/**
 * Wire shape of the models endpoint. The API serializes the registry with
 * camelCase keys (`label`, `inputMsatsPer1M`); accept both that and the
 * snake_case shape so an older/newer deployment never renders a blank picker.
 */
interface WireVerificationModel {
  id: string;
  name?: string;
  label?: string;
  provider?: string;
  input_msats_per_1m?: number;
  inputMsatsPer1M?: number;
  output_msats_per_1m?: number;
  outputMsatsPer1M?: number;
  vision: boolean;
  tier: string;
}

function normalizeVerificationModel(m: WireVerificationModel): VerificationModel {
  return {
    id: m.id,
    name: m.name ?? m.label ?? m.id,
    provider: m.provider ?? m.id.split('/')[0] ?? '',
    input_msats_per_1m: m.input_msats_per_1m ?? m.inputMsatsPer1M ?? 0,
    output_msats_per_1m: m.output_msats_per_1m ?? m.outputMsatsPer1M ?? 0,
    vision: m.vision,
    tier: m.tier,
  };
}

export interface VerificationModelsResult {
  /** Server default judge model (used when no donor preference is recorded). */
  defaultModel: string;
  models: VerificationModel[];
}

/**
 * List the curated AI judge models donors can vote for at contribution time.
 * Keeps the server's `default_model` — pickers must initialize to it (it can
 * differ from the registry fallback when the server config moves on).
 */
export async function fetchVerificationModels(): Promise<VerificationModelsResult> {
  const res = await apiFetch<{ data: { default_model?: string; models: WireVerificationModel[] } }>('/v1/verification/models');
  return {
    defaultModel: res.data.default_model ?? DEFAULT_VERIFICATION_MODEL,
    models: res.data.models.map(normalizeVerificationModel),
  };
}

/**
 * Whole-percent campaign funding progress for progress bars. Guards against
 * NaN (goal 0 / missing / non-finite) and negative values from bad API rows.
 */
export function fundingProgressPct(raised: number, goal: number): number {
  return Number.isFinite(goal) && goal > 0
    ? Math.max(0, Math.min(100, Math.round(((raised || 0) / goal) * 100)))
    : 0;
}

/**
 * Pick the latest verification attempt WITHOUT trusting server ordering:
 * sorts by attempt number, then by creation time.
 */
export function latestVerification(list: BaoMilestoneVerification[]): BaoMilestoneVerification | null {
  if (list.length === 0) return null;
  return [...list]
    .sort((a, b) => a.attempt - b.attempt || Date.parse(a.created_at) - Date.parse(b.created_at))
    .at(-1) ?? null;
}

export type BaoVerificationVerdict = 'pass' | 'review' | 'fail';

/** One recorded AI scoring attempt for a milestone. */
export interface BaoMilestoneVerification {
  id: number;
  milestone_id: string;
  fundraiser_id: string;
  attempt: number;
  model: string;
  score: number;
  verdict: BaoVerificationVerdict;
  fee_msats: number;
  inference_msats: number;
  operator_msats: number;
  input_tokens: number;
  output_tokens: number;
  cost_msats: number;
  evidence_hash: string;
  rules_hash: string;
  receipt_hash: string | null;
  nostr_event_id: string | null;
  job_id: number | null;
  created_at: string;
}

export interface ScoreMilestoneResult {
  job_id: number;
  estimated_fee_msats: number;
  /** Effective judge model the job will be scored with (donor-vote snapshot or default). */
  model: string;
}

/**
 * Delivery evidence submitted to the AI scorer. Prefer the typed
 * `MilestoneEvidenceV1` (bound to the work contract: delivered_commit, archive
 * url+sha256, workflow_hash, artifact_event_ids) so the scorer's tools verify
 * real fields; a plain string is accepted for backward compatibility and stays
 * advisory-only.
 */
export type ScoreMilestoneEvidence = MilestoneEvidenceV1 | string;

/**
 * Input to a milestone AI-scoring job (advisory L0.5 signal, see
 * docs/BAO_FUND_RESOLUTION.md §2). The worker runs the judge, may call
 * verification tools, and publishes a signed kind-38037 event.
 */
export interface ScoreMilestoneInput {
  /** Typed delivery evidence (preferred) or a free-text evidence note. */
  evidence: ScoreMilestoneEvidence;
  /** Max judge fee to reserve for the job, in msats. Capped server-side by the milestone's max_verification_fee_msats. */
  toolBudgetMsats?: number;
  /** Cap on verification-tool calls per scoring run (runaway/cost guard). */
  maxToolCalls?: number;
}

/** Progress frame streamed from a running score job (SSE). */
export type ScoreJobEventType = 'accepted' | 'tool_call' | 'token' | 'verdict' | 'done' | 'error';

/** One verification-tool invocation the judge made (schema-driven, validated). */
export interface ScoreToolCallEvent {
  /** Tool name, e.g. `github:compare`, `fetch-hash`, `ci-status`, `nostr-fetch`. */
  tool: string;
  /** Validated, contract-bound argument (commit sha / archive url / workflow hash). */
  argument: string;
  /** Opaque reference to the deterministic result (for the kind-38037 `tool` tag). */
  resultRef?: string;
  /** SHA-256 of the deterministic result, so a client can re-check independently. */
  resultHash?: string;
}

export interface ScoreJobEvent {
  type: ScoreJobEventType;
  /** Present when `type === 'tool_call'`. */
  tool?: ScoreToolCallEvent;
  /** Present when `type === 'verdict'` — advisory outcome of this attempt. */
  verdict?: BaoVerificationVerdict;
  /** Present when `type === 'verdict'` — 0..100 advisory confidence/score. */
  score?: number;
  /** Judge model id the job is running with. */
  model?: string;
  /** Reasoning token delta when `type === 'token'`. */
  delta?: string;
  /** Mirror of the score result's job id (present on every frame). */
  job_id: number;
}

/**
 * Submit milestone evidence and enqueue AI scoring (owner/admin). The API
 * returns 202 + job id; the worker publishes a public, signed kind-38037
 * score event and the fee is deducted from the milestone payout.
 *
 * Accepts either a `ScoreMilestoneInput` object (typed evidence + tool/cost
 * guardrails) or a legacy free-text string, which is treated as
 * `{ evidence: <string> }`.
 */
export async function scoreMilestone(
  signer: BaoApiSigner,
  fundraiserId: string,
  milestoneId: string,
  input: ScoreMilestoneInput | string,
): Promise<ScoreMilestoneResult> {
  const body: { evidence: ScoreMilestoneEvidence; tool_budget_msats?: number; max_tool_calls?: number } =
    typeof input === 'string'
      ? { evidence: input }
      : {
          evidence: input.evidence,
          ...(input.toolBudgetMsats !== undefined ? { tool_budget_msats: input.toolBudgetMsats } : {}),
          ...(input.maxToolCalls !== undefined ? { max_tool_calls: input.maxToolCalls } : {}),
        };
  const res = await apiFetch<{ data: ScoreMilestoneResult & { demo?: boolean } }>(
    `/v1/fundraisers/${encodeURIComponent(fundraiserId)}/milestones/${encodeURIComponent(milestoneId)}/score`,
    { method: 'POST', body, signer },
  );
  return res.data;
}

/**
 * Live-tail an AI scoring job's progress over SSE and collect every frame.
 * Emitted frames: tool-call invocations (with deterministic result hashes),
 * reasoning token deltas, and the final advisory verdict. The consumer should
 * reconcile the terminal state from the signed kind-38037 event once the
 * stream closes — tool calls and tokens here are advisory transcripts only.
 */
const MAX_SCORE_STREAM_BYTES = 512 * 1024;
const MAX_SCORE_STREAM_EVENTS = 512;
const MAX_SCORE_STREAM_FRAME_BYTES = 32 * 1024;
const MAX_SCORE_STREAM_DELTA_LENGTH = 8 * 1024;

function isScoreJobEvent(value: unknown): value is ScoreJobEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  if (typeof event.type !== 'string' || !['accepted', 'tool_call', 'token', 'verdict', 'done', 'error'].includes(event.type)) return false;
  if (typeof event.job_id !== 'number' || !Number.isSafeInteger(event.job_id)) return false;
  if (event.delta !== undefined && (typeof event.delta !== 'string' || event.delta.length > MAX_SCORE_STREAM_DELTA_LENGTH)) return false;
  return true;
}

export async function fetchScoreJobEvents(
  fundraiserId: string,
  milestoneId: string,
  jobId: number,
  signal?: AbortSignal,
): Promise<ScoreJobEvent[]> {
  const url = `${baoApiBase()}/v1/fundraisers/${encodeURIComponent(fundraiserId)}/milestones/${encodeURIComponent(milestoneId)}/score/${encodeURIComponent(String(jobId))}/events`;
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw new Error(`Score stream failed with HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events: ScoreJobEvent[] = [];
  let buffer = '';
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_SCORE_STREAM_BYTES) {
        await reader.cancel('score stream too large');
        throw new Error('Score stream exceeded its size limit.');
      }
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_SCORE_STREAM_FRAME_BYTES) {
        await reader.cancel('score stream frame too large');
        throw new Error('Score stream frame exceeded its size limit.');
      }
      let sep: number;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        if (frame.length > MAX_SCORE_STREAM_FRAME_BYTES) continue;
        const dataLine = frame.split('\n').find((line) => line.startsWith('data:'));
        if (!dataLine || events.length >= MAX_SCORE_STREAM_EVENTS) continue;
        try {
          const parsed: unknown = JSON.parse(dataLine.slice(5).trim());
          if (isScoreJobEvent(parsed)) events.push(parsed);
        } catch {
          // Skip malformed or schema-invalid frames rather than trusting them.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  return events;
}

export interface BaoVerificationStats {
  total_fees_msats: number;
  verification_balance_sats: number;
  verification_debt_sats: number;
  verifications: BaoMilestoneVerification[];
}

/** Verification stats for a campaign: fee totals, balance/debt, and scoring history. */
export async function fetchVerificationStats(fundraiserId: string): Promise<BaoVerificationStats> {
  const res = await apiFetch<{ data: BaoVerificationStats }>(
    `/v1/fundraisers/${encodeURIComponent(fundraiserId)}/verification`,
  );
  return res.data;
}

/** Demo top-up of the campaign's AI-verification balance (owner/admin, DEMO). */
export async function topUpVerificationBalance(
  signer: BaoApiSigner,
  fundraiserId: string,
  amountSats: number,
): Promise<BaoFundraiser> {
  const res = await apiFetch<{ data: { demo?: boolean; fundraiser: BaoFundraiser } }>(
    `/v1/fundraisers/${encodeURIComponent(fundraiserId)}/verification/topup`,
    { method: 'POST', body: { amount_sats: amountSats }, signer },
  );
  return res.data.fundraiser;
}

// ─── Trading (Express Trade) ─────────────────────────────────────────────────

export interface PlaceTradeInput {
  marketId: string;
  /** Outcome id (AMM) — falls back to the label for SMJ parimutuel markets. */
  outcomeId: string;
  outcomeLabel: string;
  amountSats: number;
  /** Max average price the buyer accepts, in cents of a sats-share (default 99%). */
  maxAvgPriceCents?: number;
  rail?: string;
  /** Pool model from the market: SMJ trades go straight to /v1/smj/bet. */
  poolModel?: BaoPoolModel;
  /** Anonymous per-market trading identity (optional). */
  traderPubkey?: string;
  traderPubkeyProof?: string;
}

export interface PlaceTradeResult {
  via: 'amm' | 'smj';
  response: unknown;
}

function isNotAmmMarketError(e: unknown): boolean {
  if (e instanceof BaoApiError && e.code === 'NOT_AMM_MARKET') return true;
  const msg = e instanceof Error ? e.message : '';
  return /NOT_AMM_MARKET|SMJ/i.test(msg);
}

/**
 * Hosted demo/testnet currently registers the escrow AMM family and not the
 * legacy POST /v1/amm/orders route, so that call answers 404 route-not-found.
 * A relay-only market without pool_model still has to be allowed to fall
 * through to the SMJ bet route in that case.
 */
function isMissingAmmRouteError(e: unknown): boolean {
  return (
    e instanceof BaoApiError &&
    e.status === 404 &&
    /\/v1\/amm\/orders/i.test(e.message) &&
    /not found/i.test(e.message)
  );
}

async function placeSmjTrade(signer: BaoApiSigner, input: PlaceTradeInput): Promise<PlaceTradeResult> {
  const res = await apiFetch<unknown>('/v1/smj/bet', {
    method: 'POST',
    signer,
    body: {
      market_id: input.marketId,
      outcome: input.outcomeLabel,
      amount_sats: input.amountSats,
      ...(input.rail ? { rail: input.rail } : {}),
      ...(input.traderPubkey ? { trader_pubkey: input.traderPubkey, trader_pubkey_proof: input.traderPubkeyProof } : {}),
    },
  });
  return { via: 'smj', response: res };
}

/**
 * Place a trade on a ₿AO market with the user's signer (NIP-98, scope trade).
 *
 * SMJ parimutuel markets go directly to /v1/smj/bet with the outcome label.
 * For other markets we try /v1/amm/orders and fall back to SMJ when the API
 * says it is not an AMM market or the legacy AMM route is not registered.
 * The order debits the account bound to the signer's pubkey on bao.markets
 * (demo sats on the signet deployment).
 */
export async function placeBaoTrade(signer: BaoApiSigner, input: PlaceTradeInput): Promise<PlaceTradeResult> {
  if (input.poolModel === 'smj') {
    return placeSmjTrade(signer, input);
  }
  try {
    const res = await apiFetch<unknown>('/v1/amm/orders', {
      method: 'POST',
      signer,
      body: {
        market_id: input.marketId,
        outcome_id: input.outcomeId,
        amount_sats: input.amountSats,
        max_avg_price_cents: input.maxAvgPriceCents ?? 9900,
        ...(input.rail ? { rail: input.rail } : {}),
      },
    });
    return { via: 'amm', response: res };
  } catch (e) {
    const canFallBack =
      isNotAmmMarketError(e) || (input.poolModel !== 'amm' && isMissingAmmRouteError(e));
    if (!canFallBack) throw e;
  }
  return placeSmjTrade(signer, input);
}
