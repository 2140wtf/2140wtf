import { decode as decodeBolt11 } from 'light-bolt11-decoder';

/**
 * Spark wallet integration layer.
 *
 * The Spark SDK is large (WASM + gRPC-web), so it is loaded lazily with a
 * dynamic import the first time the Spark tab actually initializes a wallet.
 * Everything outside `loadSparkSdk` is pure and safe to import eagerly.
 */

export type SparkNetwork = 'MAINNET' | 'REGTEST';

export const SPARK_NETWORKS: ReadonlyArray<{ id: SparkNetwork; label: string }> = [
  { id: 'MAINNET', label: 'Mainnet' },
  { id: 'REGTEST', label: 'Regtest' },
];

export interface SparkBalance {
  availableSats: number;
  ownedSats: number;
  incomingSats: number;
}

export interface SparkTransferRow {
  id: string;
  direction: 'incoming' | 'outgoing';
  amountSats: number;
  status: string;
  kind: string;
  createdAt: number | null;
}

export interface SparkLightningInvoice {
  requestId: string;
  encodedInvoice: string;
  paymentHash: string;
  amountSats: number;
}

export interface SparkPaymentResult {
  kind: 'spark' | 'lightning';
  id: string;
  status: string;
  amountSats: number;
}

export interface SparkReceiveStatus {
  status: string;
  completed: boolean;
}

export interface SparkWalletRuntime {
  getSparkAddress(): Promise<string>;
  getIdentityPublicKey(): Promise<string>;
  getBalance(): Promise<SparkBalance>;
  listTransfers(limit?: number): Promise<SparkTransferRow[]>;
  getPrivacyEnabled(): Promise<boolean | null>;
  setPrivacyEnabled(enabled: boolean): Promise<boolean>;
  createLightningInvoice(amountSats: number, memo?: string): Promise<SparkLightningInvoice>;
  getReceiveStatus(requestId: string): Promise<SparkReceiveStatus>;
  sendSpark(receiverSparkAddress: string, amountSats: number): Promise<SparkPaymentResult>;
  payLightningInvoice(
    invoice: string,
    options: { amountSatsToSend?: number; maxFeeSats: number },
  ): Promise<SparkPaymentResult>;
  onBalanceChange(listener: () => void): () => void;
  cleanup(): Promise<void>;
}

// ── Destination / BOLT11 helpers ─────────────────────────────────────────────

export type LightningInvoiceNetwork = SparkNetwork | 'TESTNET' | 'SIGNET' | 'UNKNOWN';

export interface LightningInvoiceCheck {
  valid: boolean;
  normalized: string;
  error?: string;
  amountSats?: number | null;
  paymentHash?: string | null;
  expiresAt?: number | null;
  expired?: boolean;
  network?: LightningInvoiceNetwork;
}

export function normalizeLightningInvoice(raw: string): string {
  return raw.trim().replace(/^lightning:/i, '').trim();
}

/** Decode a BOLT11 invoice and check its amount, network and expiry locally. */
export function inspectLightningInvoice(raw: string, nowMs = Date.now()): LightningInvoiceCheck {
  const normalized = normalizeLightningInvoice(raw);
  if (!normalized) {
    return { valid: false, normalized, error: 'Enter a Lightning invoice.' };
  }

  try {
    const decoded = decodeBolt11(normalized);
    const sections = decoded.sections as Array<{ name: string; value?: unknown }>;
    const get = (name: string): unknown => sections.find((s) => s.name === name)?.value;

    const amountRaw = get('amount');
    let amountSats: number | null = null;
    if (amountRaw !== undefined) {
      const amountMsats = Number(amountRaw);
      if (!Number.isFinite(amountMsats) || !Number.isSafeInteger(amountMsats) || amountMsats <= 0) {
        return { valid: false, normalized, error: 'This invoice has an invalid amount.' };
      }
      if (amountMsats % 1000 !== 0) {
        return { valid: false, normalized, error: 'Sub-satoshi invoices are not supported.' };
      }
      amountSats = amountMsats / 1000;
    }

    const timestamp = Number(get('timestamp'));
    const expiryRaw = get('expiry');
    const expirySeconds = typeof expiryRaw === 'number' && Number.isFinite(expiryRaw) ? expiryRaw : 3600;
    const expiresAt = Number.isFinite(timestamp) ? timestamp + expirySeconds : null;
    const expired = expiresAt !== null && expiresAt <= Math.floor(nowMs / 1000);
    const paymentHashRaw = get('payment_hash');
    const lower = normalized.toLowerCase();
    const network: LightningInvoiceNetwork = lower.startsWith('lnbcrt')
      ? 'REGTEST'
      : lower.startsWith('lnbc')
        ? 'MAINNET'
        : lower.startsWith('lntb')
          ? 'TESTNET'
          : lower.startsWith('lnsb')
            ? 'SIGNET'
            : 'UNKNOWN';

    return {
      valid: true,
      normalized,
      amountSats,
      paymentHash: typeof paymentHashRaw === 'string' ? paymentHashRaw.toLowerCase() : null,
      expiresAt,
      expired,
      network,
    };
  } catch {
    return { valid: false, normalized, error: 'That doesn’t look like a valid BOLT11 Lightning invoice.' };
  }
}

export type SparkDestination =
  | { kind: 'spark'; value: string }
  | {
      kind: 'lightning';
      value: string;
      amountSats: number | null;
      paymentHash: string | null;
      expiresAt: number | null;
    }
  | { kind: 'invalid'; error: string };

/** Classify a Spark address or BOLT11 invoice for the active network. */
export function classifySparkDestination(
  raw: string,
  network: SparkNetwork,
  nowMs = Date.now(),
): SparkDestination {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { kind: 'invalid', error: 'Enter a Spark address or Lightning invoice.' };
  }

  const withoutPrefix = trimmed.replace(/^lightning:/i, '').trim();

  if (/^spark(?:rt|l)?1/i.test(withoutPrefix)) {
    const addressNetwork: SparkNetwork | 'LOCAL' = /^sparkrt1/i.test(withoutPrefix)
      ? 'REGTEST'
      : /^sparkl1/i.test(withoutPrefix)
        ? 'LOCAL'
        : 'MAINNET';
    if (addressNetwork !== network) {
      return {
        kind: 'invalid',
        error: `This is a ${addressNetwork === 'REGTEST' ? 'regtest' : addressNetwork === 'LOCAL' ? 'local' : 'mainnet'} Spark address, but the wallet is on ${network === 'REGTEST' ? 'regtest' : 'mainnet'}.`,
      };
    }
    return { kind: 'spark', value: withoutPrefix };
  }

  if (/^ln(?:bcrt|bc|tb|sb)/i.test(withoutPrefix)) {
    const info = inspectLightningInvoice(withoutPrefix, nowMs);
    if (!info.valid) return { kind: 'invalid', error: info.error ?? 'Invalid Lightning invoice.' };
    if (info.expired) {
      return { kind: 'invalid', error: 'This Lightning invoice has expired. Request a fresh invoice.' };
    }
    if (info.network !== network) {
      return {
        kind: 'invalid',
        error: `This invoice is for ${(info.network ?? 'unknown').toLowerCase()}, but the wallet is on ${network.toLowerCase()}.`,
      };
    }
    return {
      kind: 'lightning',
      value: info.normalized,
      amountSats: info.amountSats ?? null,
      paymentHash: info.paymentHash ?? null,
      expiresAt: info.expiresAt ?? null,
    };
  }

  return { kind: 'invalid', error: 'Enter a Spark address (spark1…) or a BOLT11 Lightning invoice (lnbc…).' };
}

/** Routing-fee ceiling recommended by Spark docs: max(5 sats, 17 bps). */
export function recommendedMaxFeeSats(amountSats: number): number {
  if (!Number.isFinite(amountSats) || amountSats <= 0) return 5;
  return Math.max(5, Math.ceil(amountSats * 0.0017));
}

export function sparkTransferStatusLabel(status: string): string {
  const raw = status.replace(/^TRANSFER_STATUS_/, '').toLowerCase();
  if (!raw) return 'Unknown';
  if (raw === 'completed') return 'Completed';
  if (raw === 'expired') return 'Expired';
  if (raw === 'returned') return 'Returned';
  if (raw === 'sender_initiated' || raw.startsWith('sender_')) return 'Pending';
  if (raw === 'receiver_key_tweak_locked' || raw.startsWith('receiver_')) return 'Claiming';
  if (raw === 'unknown') return 'Unknown';
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * True for transient network/operator failures (e.g. a gRPC-web `query_nodes`
 * fetch failing while an operator is slow or unreachable in the browser).
 * These are worth retrying automatically instead of showing a terminal error.
 */
export function isTransientSparkError(error: unknown): boolean {
  const message =
    error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /failed to fetch|transport error|networkerror|err_network|network request failed|load failed|timeout|timed out|temporarily unavailable|service unavailable|bad gateway|gateway timeout|\b(502|503|504)\b|unreachable|econn|enotfound|offline/i.test(
    message,
  );
}

export function friendlySparkError(error: unknown): string {
  const raw =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : typeof error === 'string'
        ? error.trim()
        : '';
  if (!raw) return 'Spark wallet request failed.';
  if (isTransientSparkError(raw)) {
    return 'Couldn’t reach the Spark network. Check your connection and try again.';
  }
  // Strip SDK trace/identity suffixes (e.g. "[serverTraceId: … clientEnv: …]")
  // so internal RPC details never reach the UI.
  return raw.replace(/\s*\[serverTraceId:[\s\S]*$/i, '').slice(0, 400) || 'Spark wallet request failed.';
}

// ── Lazy SDK adapter ─────────────────────────────────────────────────────────

interface SdkTransferLike {
  id: string;
  status?: string;
  type?: string;
  transferDirection?: string;
  totalValue?: number;
  valueReceivedByWallet?: number;
  valueSentByWallet?: number;
  createdTime?: Date | string | number;
  userRequest?: unknown;
}

interface SdkLightningSendLike {
  id: string;
  status?: string;
}

interface SdkSparkWallet {
  getSparkAddress(): Promise<string>;
  getIdentityPublicKey(): Promise<string>;
  getBalance(): Promise<{
    satsBalance: { available: bigint; owned: bigint; incoming: bigint };
  }>;
  getTransfers(limit?: number): Promise<{ transfers: SdkTransferLike[] }>;
  getWalletSettings(): Promise<{ privateEnabled: boolean } | undefined>;
  setPrivacyEnabled(privacyEnabled: boolean): Promise<{ privateEnabled: boolean } | undefined>;
  createLightningInvoice(params: {
    amountSats: number;
    memo?: string;
    expirySeconds?: number;
    includeSparkInvoice?: boolean;
  }): Promise<{
    id: string;
    invoice: { encodedInvoice: string; paymentHash: string };
  }>;
  getLightningReceiveRequest(id: string): Promise<{ status?: string } | null>;
  transfer(params: {
    receiverSparkAddress: string;
    amountSats: number;
  }): Promise<SdkTransferLike>;
  payLightningInvoice(params: {
    invoice: string;
    maxFeeSats: number;
    preferSpark?: boolean;
    amountSatsToSend?: number;
  }): Promise<SdkTransferLike | SdkLightningSendLike>;
  on(event: string, handler: (...args: unknown[]) => void): unknown;
  off(event: string, handler: (...args: unknown[]) => void): unknown;
  cleanup(): Promise<void>;
}

interface SparkSdkModule {
  SparkWallet: {
    initialize(params: {
      mnemonicOrSeed?: string;
      accountNumber?: number;
      options?: { network?: SparkNetwork; log?: boolean };
    }): Promise<{ wallet: SdkSparkWallet; mnemonic?: string }>;
  };
  DefaultSparkSigner: new () => {
    generateMnemonic(): Promise<string>;
  };
}

let sdkPromise: Promise<SparkSdkModule> | null = null;

function loadSparkSdk(): Promise<SparkSdkModule> {
  if (!sdkPromise) {
    sdkPromise = import('@buildonspark/spark-sdk')
      .then((mod) => mod as unknown as SparkSdkModule)
      .catch((error) => {
        sdkPromise = null;
        throw error;
      });
  }
  return sdkPromise;
}

/** Generate a fresh 12-word BIP-39 recovery phrase via the Spark signer. */
export async function generateSparkMnemonic(): Promise<string> {
  const sdk = await loadSparkSdk();
  const signer = new sdk.DefaultSparkSigner();
  const phrase = await signer.generateMnemonic();
  if (!phrase || !phrase.trim()) {
    throw new Error('Spark SDK did not return a recovery phrase.');
  }
  return phrase.trim();
}

function toSats(value: bigint | number | undefined): number {
  if (value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function transferKind(transfer: SdkTransferLike): string {
  const direction = transfer.transferDirection === 'INCOMING' ? 'incoming' : 'outgoing';
  const request = transfer.userRequest as Record<string, unknown> | undefined;
  if (request) {
    if (typeof request.encodedInvoice === 'string') return 'Lightning send';
    if ('invoice' in request) return 'Lightning receive';
  }
  if (direction === 'incoming') return 'Spark receive';
  return 'Spark send';
}

function mapTransfer(transfer: SdkTransferLike): SparkTransferRow {
  const direction = transfer.transferDirection === 'INCOMING' ? 'incoming' : 'outgoing';
  const rawAmount =
    direction === 'incoming'
      ? (transfer.valueReceivedByWallet ?? transfer.totalValue ?? 0)
      : (transfer.valueSentByWallet ?? transfer.totalValue ?? 0);
  const created = transfer.createdTime;
  const createdAt =
    created instanceof Date
      ? created.getTime()
      : created !== undefined
        ? new Date(created).getTime()
        : null;
  return {
    id: transfer.id,
    direction,
    amountSats: Number.isFinite(rawAmount) ? rawAmount : 0,
    status: transfer.status ?? 'TRANSFER_STATUS_UNKNOWN',
    kind: transferKind(transfer),
    createdAt: createdAt !== null && Number.isFinite(createdAt) ? createdAt : null,
  };
}

export interface OpenSparkWalletOptions {
  mnemonic: string;
  network: SparkNetwork;
}

/**
 * Initialize a live Spark wallet runtime. The SDK is imported dynamically so
 * the rest of the app (and `/wallet` for other tabs) never pays its bundle
 * cost until the Spark tab actually initializes.
 */
export async function openSparkWallet({
  mnemonic,
  network,
}: OpenSparkWalletOptions): Promise<SparkWalletRuntime> {
  const sdk = await loadSparkSdk();
  // Match each network's documented SDK default: mainnet historically derives
  // account 1, regtest account 0. We store a separate phrase per network.
  const accountNumber = network === 'MAINNET' ? 1 : 0;

  const { wallet } = await sdk.SparkWallet.initialize({
    mnemonicOrSeed: mnemonic,
    accountNumber,
    options: { network, log: false },
  });

  return {
    getSparkAddress: () => wallet.getSparkAddress(),
    getIdentityPublicKey: () => wallet.getIdentityPublicKey(),
    async getBalance() {
      const { satsBalance } = await wallet.getBalance();
      return {
        availableSats: toSats(satsBalance.available),
        ownedSats: toSats(satsBalance.owned),
        incomingSats: toSats(satsBalance.incoming),
      };
    },
    async listTransfers(limit = 25) {
      const { transfers } = await wallet.getTransfers(limit);
      return transfers.map(mapTransfer).filter((t) => t.amountSats > 0);
    },
    async getPrivacyEnabled() {
      const settings = await wallet.getWalletSettings();
      return settings ? settings.privateEnabled : null;
    },
    async setPrivacyEnabled(enabled) {
      await wallet.setPrivacyEnabled(enabled);
      // Confirm the operator actually persisted the setting; a missing
      // response is not confirmation that privacy mode changed.
      const settings = await wallet.getWalletSettings();
      if (!settings || settings.privateEnabled !== enabled) {
        throw new Error('Spark did not confirm the private mode change. Try again.');
      }
      return settings.privateEnabled;
    },
    async createLightningInvoice(amountSats, memo) {
      const request = await wallet.createLightningInvoice({
        amountSats,
        memo: memo?.trim() || undefined,
        expirySeconds: 3600,
        includeSparkInvoice: true,
      });
      return {
        requestId: request.id,
        encodedInvoice: request.invoice.encodedInvoice,
        paymentHash: request.invoice.paymentHash,
        amountSats,
      };
    },
    async getReceiveStatus(requestId) {
      const request = await wallet.getLightningReceiveRequest(requestId);
      if (!request) return { status: 'NOT_FOUND', completed: false };
      const status = String(request.status ?? 'UNKNOWN');
      return { status, completed: status === 'TRANSFER_COMPLETED' };
    },
    async sendSpark(receiverSparkAddress, amountSats) {
      const result = await wallet.transfer({ receiverSparkAddress, amountSats });
      return {
        kind: 'spark',
        id: result.id,
        status: String(result.status ?? 'TRANSFER_STATUS_UNKNOWN'),
        amountSats,
      };
    },
    async payLightningInvoice(invoice, { amountSatsToSend, maxFeeSats }) {
      const result = await wallet.payLightningInvoice({
        invoice,
        maxFeeSats,
        preferSpark: true,
        // Only amountless invoices may carry amountSatsToSend; the SDK rejects
        // it when the invoice already encodes an amount.
        ...(amountSatsToSend ? { amountSatsToSend } : {}),
      });
      const kind =
        'transferDirection' in result && typeof result.transferDirection === 'string'
          ? 'spark'
          : 'lightning';
      return {
        kind,
        id: result.id,
        status: String(result.status ?? 'UNKNOWN'),
        amountSats: amountSatsToSend ?? 0,
      };
    },
    onBalanceChange(listener) {
      const handler = () => listener();
      const events = ['balance:update', 'transfer:claimed', 'deposit:confirmed'];
      for (const event of events) wallet.on(event, handler);
      return () => {
        for (const event of events) wallet.off(event, handler);
      };
    },
    cleanup: () => wallet.cleanup(),
  };
}
