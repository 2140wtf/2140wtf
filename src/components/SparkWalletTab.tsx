import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { SatsPresetPills } from '@/components/SatsPresetPills';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useEncryptedSecureLocalStorage } from '@/hooks/useEncryptedSecureLocalStorage';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useSparkWallet } from '@/hooks/useSparkWallet';
import { useToast } from '@/hooks/useToast';
import { writeClipboardText } from '@/lib/clipboard';
import {
  SPARK_NETWORKS,
  classifySparkDestination,
  friendlySparkError,
  generateSparkMnemonic,
  recommendedMaxFeeSats,
  sparkTransferStatusLabel,
  type SparkLightningInvoice,
  type SparkNetwork,
  type SparkTransferRow,
} from '@/lib/spark';
import { cn } from '@/lib/utils';

type CurrentUser = ReturnType<typeof useCurrentUser>['user'];

interface PendingSend {
  kind: 'spark' | 'lightning';
  destination: string;
  amountSats: number;
  /** Only set for amountless Lightning invoices. */
  amountSatsToSend?: number;
  maxFeeSats?: number;
}

function formatSats(n: number): string {
  return n.toLocaleString();
}

function formatWhen(timestamp: number | null): string {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function truncateMiddle(value: string, max = 28): string {
  if (value.length <= max) return value;
  const half = Math.floor((max - 1) / 2);
  return `${value.slice(0, half)}…${value.slice(-half)}`;
}

function parsePositiveSats(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function receiveStatusLabel(status: string): string {
  switch (status) {
    case 'TRANSFER_COMPLETED':
      return 'Paid';
    case 'INVOICE_CREATED':
      return 'Waiting for payment';
    case 'TRANSFER_CREATED':
    case 'TRANSFER_CREATION_FAILED':
    case 'LIGHTNING_PAYMENT_RECEIVED':
      return status.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
    default:
      return status.replace(/_/g, ' ').toLowerCase();
  }
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timeout.current), []);

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="gap-1.5"
      onClick={async () => {
        try {
          await writeClipboardText(value);
          setCopied(true);
          toast({ title: `${label} copied` });
          clearTimeout(timeout.current);
          timeout.current = setTimeout(() => setCopied(false), 2000);
        } catch {
          toast({ title: 'Copy failed', description: 'Copy it manually instead.', variant: 'destructive' });
        }
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : `Copy ${label}`}
    </Button>
  );
}

function SparkNetworkToggle({
  value,
  onChange,
  disabled,
}: {
  value: SparkNetwork;
  onChange: (network: SparkNetwork) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className="inline-flex rounded-lg border border-border p-0.5"
      role="group"
      aria-label="Spark network"
    >
      {SPARK_NETWORKS.map((net) => (
        <button
          key={net.id}
          type="button"
          disabled={disabled}
          aria-pressed={value === net.id}
          onClick={() => onChange(net.id)}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50',
            value === net.id
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {net.label}
        </button>
      ))}
    </div>
  );
}

function TransferRow({ transfer }: { transfer: SparkTransferRow }) {
  const incoming = transfer.direction === 'incoming';
  const label = sparkTransferStatusLabel(transfer.status);
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-full',
          incoming ? 'bg-green-500/10 text-green-600 dark:text-green-400' : 'bg-primary/10 text-primary',
        )}
      >
        {incoming ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{transfer.kind}</p>
        <p className="text-xs text-muted-foreground">
          {formatWhen(transfer.createdAt)}
          <span className="mx-1.5">·</span>
          <span className={label === 'Completed' ? 'text-green-600 dark:text-green-400' : undefined}>
            {label}
          </span>
        </p>
      </div>
      <span
        className={cn(
          'shrink-0 text-sm font-semibold tabular-nums',
          incoming ? 'text-green-600 dark:text-green-400' : 'text-foreground',
        )}
      >
        {incoming ? '+' : '−'}
        {formatSats(transfer.amountSats)} sats
      </span>
    </div>
  );
}

/** Spark wallet tab — lazy-loads the official Build on Spark SDK on first use. */
export function SparkWalletTab() {
  const { user } = useCurrentUser();
  const pubkey = user?.pubkey ?? '';
  const [storedNetwork, setNetwork] = useLocalStorage<SparkNetwork>(
    `spark-network:${pubkey}`,
    'MAINNET',
  );
  const network: SparkNetwork = storedNetwork === 'REGTEST' ? 'REGTEST' : 'MAINNET';

  if (!user) return null;

  // Remounting on network switch resets the encrypted-storage hook so an old
  // phrase is never briefly used with the new network's wallet.
  return (
    <SparkWalletPanel
      key={`${pubkey}:${network}`}
      user={user}
      network={network}
      onNetworkChange={setNetwork}
    />
  );
}

function SparkWalletPanel({
  user,
  network,
  onNetworkChange,
}: {
  user: NonNullable<CurrentUser>;
  network: SparkNetwork;
  onNetworkChange: (network: SparkNetwork) => void;
}) {
  const { toast } = useToast();
  const hasNip44 = !!user.signer?.nip44;
  const storageKey = `spark-wallet:${user.pubkey}:${network}`;
  const [mnemonic, setMnemonic, secretReady] = useEncryptedSecureLocalStorage<string | null>(
    storageKey,
    null,
    user.signer?.nip44,
    user.pubkey,
  );
  const phrase = typeof mnemonic === 'string' && mnemonic.trim() ? mnemonic : null;
  const [privacyOptOut, setPrivacyOptOut] = useLocalStorage<boolean>(
    `spark-private-optout:${user.pubkey}:${network}`,
    false,
  );
  const spark = useSparkWallet({
    mnemonic: phrase,
    network,
    enabled: !!phrase && hasNip44,
    autoEnablePrivacy: !privacyOptOut,
  });

  const [phraseBusy, setPhraseBusy] = useState(false);
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importValue, setImportValue] = useState('');
  const [backupOpen, setBackupOpen] = useState(false);
  const [revealPhrase, setRevealPhrase] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const [actionTab, setActionTab] = useState('receive');
  const [invoiceAmount, setInvoiceAmount] = useState('');
  const [invoiceMemo, setInvoiceMemo] = useState('');
  const [createdInvoice, setCreatedInvoice] = useState<SparkLightningInvoice | null>(null);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [invoiceChecking, setInvoiceChecking] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [invoiceStatus, setInvoiceStatus] = useState<string | null>(null);

  const [sendDestination, setSendDestination] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [pendingSend, setPendingSend] = useState<PendingSend | null>(null);
  const [sending, setSending] = useState(false);

  const resetTransientState = () => {
    setCreatedInvoice(null);
    setInvoiceStatus(null);
    setInvoiceError(null);
    setInvoiceAmount('');
    setInvoiceMemo('');
    setSendDestination('');
    setSendAmount('');
    setSendError(null);
    setPendingSend(null);
  };

  const handleCreate = async () => {
    setPhraseError(null);
    setPhraseBusy(true);
    try {
      const fresh = await generateSparkMnemonic();
      setMnemonic(fresh);
      setRevealPhrase(true);
      setBackupOpen(true);
    } catch (err) {
      setPhraseError(friendlySparkError(err));
    } finally {
      setPhraseBusy(false);
    }
  };

  const handleImport = () => {
    const normalized = importValue.trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
    const words = normalized ? normalized.split(' ') : [];
    if (![12, 15, 18, 21, 24].includes(words.length)) {
      setPhraseError('Enter your 12 or 24-word Spark recovery phrase.');
      return;
    }
    setPhraseError(null);
    setMnemonic(normalized);
    setImportOpen(false);
    setImportValue('');
  };

  const handleReset = () => {
    setMnemonic(null);
    setResetOpen(false);
    setBackupOpen(false);
    setRevealPhrase(false);
    setPrivacyOptOut(false);
    resetTransientState();
    toast({
      title: 'Spark wallet removed from this device',
      description: 'Funds are recoverable only with your backed-up recovery phrase.',
    });
  };

  const handleCreateInvoice = async () => {
    setInvoiceError(null);
    const amount = parsePositiveSats(invoiceAmount);
    if (!amount) {
      setInvoiceError('Enter a positive whole-sat amount.');
      return;
    }
    setInvoiceBusy(true);
    try {
      const invoice = await spark.createInvoice(amount, invoiceMemo.trim() || undefined);
      setCreatedInvoice(invoice);
      setInvoiceStatus('Waiting for payment');
      toast({ title: 'Lightning invoice created' });
    } catch (err) {
      setInvoiceError(friendlySparkError(err));
    } finally {
      setInvoiceBusy(false);
    }
  };

  const handleCheckInvoice = async () => {
    if (!createdInvoice) return;
    setInvoiceChecking(true);
    setInvoiceError(null);
    try {
      const result = await spark.checkReceiveStatus(createdInvoice.requestId);
      setInvoiceStatus(receiveStatusLabel(result.status));
      if (result.completed) {
        toast({ title: 'Payment received', description: 'Your Spark balance has been refreshed.' });
        void spark.refresh();
      }
    } catch (err) {
      setInvoiceError(friendlySparkError(err));
    } finally {
      setInvoiceChecking(false);
    }
  };

  const reviewSend = () => {
    setSendError(null);
    const parsed = classifySparkDestination(sendDestination, network);
    if (parsed.kind === 'invalid') {
      setSendError(parsed.error);
      return;
    }

    if (parsed.kind === 'spark') {
      const amount = parsePositiveSats(sendAmount);
      if (!amount) {
        setSendError('Enter a positive whole-sat amount for a Spark address.');
        return;
      }
      if (spark.balance && amount > spark.balance.availableSats) {
        setSendError('Amount exceeds your available Spark balance.');
        return;
      }
      setPendingSend({ kind: 'spark', destination: parsed.value, amountSats: amount });
      return;
    }

    const amount = parsed.amountSats ?? parsePositiveSats(sendAmount);
    if (!amount) {
      setSendError(
        parsed.amountSats === null
          ? 'This Lightning invoice has no amount — enter the sats to send.'
          : 'Enter a valid amount.',
      );
      return;
    }
    if (spark.balance && amount > spark.balance.availableSats) {
      setSendError('Amount exceeds your available Spark balance.');
      return;
    }
    setPendingSend({
      kind: 'lightning',
      destination: parsed.value,
      amountSats: amount,
      amountSatsToSend: parsed.amountSats === null ? amount : undefined,
      maxFeeSats: recommendedMaxFeeSats(amount),
    });
  };

  const confirmSend = async () => {
    if (!pendingSend || sending) return;
    setSending(true);
    setSendError(null);
    try {
      if (pendingSend.kind === 'lightning') {
        // Re-check expiry right before paying: Spark SDK 0.12.1 warned that a
        // swap can start before an expired invoice is rejected.
        const fresh = classifySparkDestination(pendingSend.destination, network);
        if (fresh.kind !== 'lightning') {
          throw new Error(fresh.kind === 'invalid' ? fresh.error : 'The destination changed while confirming.');
        }
        if (fresh.amountSats !== null && fresh.amountSats !== pendingSend.amountSats) {
          throw new Error('The invoice amount changed while confirming.');
        }
      }

      const result =
        pendingSend.kind === 'spark'
          ? await spark.sendSpark(pendingSend.destination, pendingSend.amountSats)
          : await spark.payInvoice(pendingSend.destination, {
              amountSatsToSend: pendingSend.amountSatsToSend,
              maxFeeSats: pendingSend.maxFeeSats ?? recommendedMaxFeeSats(pendingSend.amountSats),
            });

      toast({
        title: pendingSend.kind === 'spark' ? 'Spark transfer sent' : 'Lightning payment submitted',
        description: `${formatSats(pendingSend.amountSats)} sats · ${sparkTransferStatusLabel(result.status)}`,
      });
      setPendingSend(null);
      setSendDestination('');
      setSendAmount('');
    } catch (err) {
      setSendError(`${friendlySparkError(err)} Check Activity before retrying — do not resend blindly.`);
      setPendingSend(null);
      void spark.refresh();
    } finally {
      setSending(false);
    }
  };

  const handleTogglePrivacy = async () => {
    const next = !(spark.privacyEnabled === true);
    try {
      const confirmed = await spark.setPrivacyMode(next);
      setPrivacyOptOut(!confirmed);
      toast({
        title: confirmed ? 'Private mode enabled' : 'Private mode disabled',
        description: confirmed
          ? 'Your Bitcoin balance and Spark transfer history are now hidden from public queries.'
          : 'Your Bitcoin balance and Spark transfer history are visible to public queries again.',
      });
    } catch (err) {
      toast({
        title: 'Could not update private mode',
        description: friendlySparkError(err),
        variant: 'destructive',
      });
    }
  };

  if (!secretReady) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <Skeleton className="h-5 w-36" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-9 w-48" />
          <p className="text-xs text-muted-foreground">Unlocking Spark wallet…</p>
        </CardContent>
      </Card>
    );
  }

  if (!hasNip44) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center gap-3 py-10 px-6 text-center">
          <Shield className="size-8 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground max-w-sm">
            Your Nostr signer does not support NIP-44 encryption, which Spark needs to protect your
            recovery phrase on this device.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!phrase) {
    return (
      <>
        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base font-medium">
              <Sparkles className="size-5 text-primary" />
              Spark Wallet
              <Badge variant="outline" className="ml-auto">
                {network === 'MAINNET' ? 'Mainnet' : 'Regtest'}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground leading-relaxed">
              Spark is a Lightning-native, self-custodial Bitcoin layer. Create a wallet on this
              device or restore an existing Spark recovery phrase.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SparkNetworkToggle
                value={network}
                onChange={(next) => {
                  if (next === network) return;
                  onNetworkChange(next);
                }}
                disabled={phraseBusy}
              />
              <span className="text-xs text-muted-foreground">
                {network === 'MAINNET' ? 'Real sats' : 'Test sats'}
              </span>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground leading-relaxed">
              The recovery phrase is generated locally and encrypted with your Nostr signer
              (NIP-44). Back it up after creating the wallet. For testing, switch to Regtest first.
              Private mode is on by default: your Bitcoin balance and Spark transfer history are
              hidden from public queries (you can turn it off anytime). Spike scope: Spark and
              Lightning send/receive; on-chain L1 deposit/withdraw is not wired yet.
            </div>
            {phraseError && <p className="text-xs text-destructive">{phraseError}</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void handleCreate()} disabled={phraseBusy}>
                {phraseBusy ? (
                  <Loader2 className="size-4 mr-1.5 animate-spin" />
                ) : (
                  <Sparkles className="size-4 mr-1.5" />
                )}
                Create Spark wallet
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setPhraseError(null);
                  setImportOpen(true);
                }}
                disabled={phraseBusy}
              >
                Restore existing wallet
              </Button>
            </div>
          </CardContent>
        </Card>

        <Dialog open={importOpen} onOpenChange={setImportOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Restore Spark wallet</DialogTitle>
              <DialogDescription>
                Enter the 12 or 24-word recovery phrase for your Spark wallet. It stays encrypted
                on this device.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <Label htmlFor="spark-import-phrase">Recovery phrase</Label>
              <Textarea
                id="spark-import-phrase"
                value={importValue}
                onChange={(e) => setImportValue(e.target.value)}
                rows={3}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="word1 word2 word3 …"
                className="font-mono text-xs"
              />
              {phraseError && <p className="text-xs text-destructive">{phraseError}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setImportOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={handleImport} disabled={!importValue.trim()}>
                  Restore wallet
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  const destinationPreview = sendDestination.trim()
    ? classifySparkDestination(sendDestination, network)
    : null;
  const balance = spark.balance;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base font-medium">
            <span className="flex items-center gap-2 min-w-0">
              <Sparkles className="size-5 text-primary shrink-0" />
              <span className="truncate">Spark Wallet</span>
              <Badge variant="outline" className="shrink-0">
                {network === 'MAINNET' ? 'Mainnet' : 'Regtest'}
              </Badge>
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              aria-label="Refresh Spark balance"
              disabled={spark.status !== 'ready' || spark.refreshing}
              onClick={() => void spark.refresh()}
            >
              <RefreshCw className={cn('size-4', spark.refreshing && 'animate-spin')} />
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SparkNetworkToggle
              value={network}
              onChange={(next) => {
                if (next === network) return;
                onNetworkChange(next);
              }}
              disabled={spark.status === 'loading'}
            />
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setRevealPhrase(false);
                  setBackupOpen(true);
                }}
              >
                <KeyRound className="size-3.5 mr-1.5" />
                Backup
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => setResetOpen(true)}
              >
                <Trash2 className="size-3.5 mr-1.5" />
                Reset
              </Button>
            </div>
          </div>

          {spark.status === 'ready' && (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  <Shield className="size-4 text-primary shrink-0" />
                  Private mode
                  <Badge
                    variant={spark.privacyEnabled === true ? 'default' : 'outline'}
                    className="text-[10px]"
                  >
                    {spark.privacyEnabled === true
                      ? 'On'
                      : spark.privacyEnabled === false
                        ? 'Off'
                        : 'Unknown'}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Hides your Bitcoin balance and Spark transfer history from public queries.
                  Token activity and on-chain Bitcoin data remain public.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={spark.privacyEnabled === true ? 'outline' : 'default'}
                className="shrink-0"
                disabled={spark.privacyBusy}
                onClick={() => void handleTogglePrivacy()}
              >
                {spark.privacyBusy ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : spark.privacyEnabled === true ? (
                  'Turn off'
                ) : (
                  'Turn on'
                )}
              </Button>
            </div>
          )}

          {spark.status === 'loading' ? (
            <div className="space-y-2">
              <Skeleton className="h-9 w-40" />
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Loader2 className="size-3.5 animate-spin" />
                {spark.retrying
                  ? 'Spark network is slow — retrying…'
                  : 'Connecting to Spark network… this can take a few seconds.'}
              </p>
            </div>
          ) : spark.status === 'error' ? (
            <div className="space-y-2">
              <p className="text-sm text-destructive">{spark.error ?? 'Could not open Spark wallet.'}</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={spark.retry}>
                  <RefreshCw className="size-3.5 mr-1.5" />
                  Retry
                </Button>
                <Button variant="outline" size="sm" onClick={() => setResetOpen(true)}>
                  Replace wallet
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums">
                  {balance ? formatSats(balance.availableSats) : '…'}
                </span>
                <span className="text-muted-foreground">sats</span>
              </div>
              <div className="space-y-1">
                {balance && (balance.incomingSats > 0 || balance.ownedSats > balance.availableSats) && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {balance.incomingSats > 0 && `${formatSats(balance.incomingSats)} incoming`}
                    {balance.incomingSats > 0 && balance.ownedSats > balance.availableSats && ' · '}
                    {balance.ownedSats > balance.availableSats &&
                      `${formatSats(balance.ownedSats)} owned`}
                  </p>
                )}
                {spark.identityPubkey && (
                  <p className="text-[11px] text-muted-foreground font-mono truncate">
                    Identity {truncateMiddle(spark.identityPubkey, 28)}
                  </p>
                )}
                {spark.error && <p className="text-xs text-destructive">{spark.error}</p>}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {spark.status === 'ready' && (
        <Tabs value={actionTab} onValueChange={setActionTab}>
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="receive">Receive</TabsTrigger>
            <TabsTrigger value="send">Send</TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
          </TabsList>

          <TabsContent value="receive" className="mt-4">
            <Card>
              <CardContent className="space-y-6 pt-4">
                <div className="space-y-3">
                  <div>
                    <h4 className="text-sm font-medium">Spark address</h4>
                    <p className="text-xs text-muted-foreground">
                      Instant, zero-fee transfers from any Spark wallet.
                    </p>
                  </div>
                  {spark.address ? (
                    <div className="flex flex-col items-center gap-3">
                      <div className="rounded-xl bg-white p-3 shadow-sm">
                        <QRCodeSVG value={spark.address} size={180} level="M" />
                      </div>
                      <p className="text-xs text-muted-foreground break-all text-center font-mono px-2">
                        {spark.address}
                      </p>
                      <CopyButton value={spark.address} label="Spark address" />
                    </div>
                  ) : (
                    <Skeleton className="h-40 w-full rounded-xl" />
                  )}
                </div>

                <div className="border-t border-border pt-4 space-y-3">
                  <div>
                    <h4 className="text-sm font-medium">Lightning invoice</h4>
                    <p className="text-xs text-muted-foreground">
                      Create a BOLT11 invoice that settles into this Spark wallet.
                    </p>
                  </div>
                  {!createdInvoice ? (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="spark-invoice-amount">Amount (sats)</Label>
                        <Input
                          id="spark-invoice-amount"
                          inputMode="numeric"
                          placeholder="1000"
                          value={invoiceAmount}
                          onChange={(e) => setInvoiceAmount(e.target.value)}
                        />
                        <SatsPresetPills
                          value={invoiceAmount}
                          onSelect={(sats) => setInvoiceAmount(String(sats))}
                          disabled={invoiceBusy}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="spark-invoice-memo">Memo (optional)</Label>
                        <Input
                          id="spark-invoice-memo"
                          placeholder="What is this for?"
                          maxLength={200}
                          value={invoiceMemo}
                          onChange={(e) => setInvoiceMemo(e.target.value)}
                        />
                      </div>
                      {invoiceError && <p className="text-xs text-destructive">{invoiceError}</p>}
                      <Button onClick={() => void handleCreateInvoice()} disabled={invoiceBusy}>
                        {invoiceBusy ? (
                          <>
                            <Loader2 className="size-4 mr-1.5 animate-spin" />
                            Creating…
                          </>
                        ) : (
                          <>
                            <Zap className="size-4 mr-1.5" />
                            Create Lightning invoice
                          </>
                        )}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-3">
                      <div className="rounded-xl bg-white p-3 shadow-sm">
                        <QRCodeSVG value={createdInvoice.encodedInvoice.toUpperCase()} size={200} level="M" />
                      </div>
                      <p className="text-sm font-semibold tabular-nums">
                        {formatSats(createdInvoice.amountSats)} sats
                      </p>
                      <p className="text-xs text-muted-foreground break-all text-center font-mono px-2">
                        {createdInvoice.encodedInvoice}
                      </p>
                      <div className="flex flex-wrap justify-center gap-2">
                        <CopyButton value={createdInvoice.encodedInvoice} label="Lightning invoice" />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setCreatedInvoice(null);
                            setInvoiceStatus(null);
                            setInvoiceError(null);
                          }}
                        >
                          New invoice
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">Status: {invoiceStatus ?? 'Waiting for payment'}</p>
                      {invoiceError && <p className="text-xs text-destructive">{invoiceError}</p>}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={invoiceChecking}
                        onClick={() => void handleCheckInvoice()}
                      >
                        {invoiceChecking ? (
                          <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3.5 mr-1.5" />
                        )}
                        Check payment
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="send" className="mt-4">
            <Card>
              <CardContent className="space-y-4 pt-4">
                <div className="space-y-1.5">
                  <Label htmlFor="spark-send-destination">Destination</Label>
                  <Input
                    id="spark-send-destination"
                    placeholder="spark1… or lnbc…"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={sendDestination}
                    onChange={(e) => {
                      setSendDestination(e.target.value);
                      setSendError(null);
                    }}
                    className="font-mono text-xs"
                  />
                  {destinationPreview && destinationPreview.kind === 'invalid' && (
                    <p className="text-xs text-destructive">{destinationPreview.error}</p>
                  )}
                  {destinationPreview && destinationPreview.kind === 'spark' && (
                    <p className="text-xs text-muted-foreground">Spark address · instant, zero-fee transfer</p>
                  )}
                  {destinationPreview && destinationPreview.kind === 'lightning' && (
                    <p className="text-xs text-muted-foreground">
                      BOLT11 invoice · {destinationPreview.amountSats !== null ? `${formatSats(destinationPreview.amountSats)} sats` : 'amountless'}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="spark-send-amount">
                    Amount (sats)
                    {destinationPreview?.kind === 'lightning' && destinationPreview.amountSats !== null
                      ? ' — set by invoice'
                      : ''}
                  </Label>
                  <Input
                    id="spark-send-amount"
                    inputMode="numeric"
                    placeholder="1000"
                    disabled={
                      destinationPreview?.kind === 'lightning' && destinationPreview.amountSats !== null
                    }
                    value={sendAmount}
                    onChange={(e) => {
                      setSendAmount(e.target.value);
                      setSendError(null);
                    }}
                  />
                  {destinationPreview?.kind !== 'lightning' || destinationPreview.amountSats === null ? (
                    <SatsPresetPills value={sendAmount} onSelect={(sats) => setSendAmount(String(sats))} />
                  ) : null}
                </div>

                {sendError && <p className="text-xs text-destructive">{sendError}</p>}
                <Button onClick={reviewSend} className="w-full sm:w-auto">
                  <Zap className="size-4 mr-1.5" />
                  Review send
                </Button>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Lightning invoices are checked for expiry and network before confirming. Spark
                  sends are instant and cannot be reversed.
                </p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="activity" className="mt-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-base font-medium">
                  <span>Recent activity</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label="Refresh activity"
                    disabled={spark.refreshing}
                    onClick={() => void spark.refresh()}
                  >
                    <RefreshCw className={cn('size-4', spark.refreshing && 'animate-spin')} />
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {spark.transfers.length === 0 ? (
                  <p className="px-4 pb-6 pt-2 text-center text-sm text-muted-foreground">
                    No Spark activity yet.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {spark.transfers.map((transfer) => (
                      <TransferRow key={transfer.id} transfer={transfer} />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}

      {/* Backup dialog */}
      <Dialog
        open={backupOpen}
        onOpenChange={(open) => {
          setBackupOpen(open);
          if (!open) setRevealPhrase(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Backup Spark wallet</DialogTitle>
            <DialogDescription>
              Write this recovery phrase down and keep it offline. Anyone with the phrase can
              spend this wallet’s funds.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
              <p className="flex-1 break-words font-mono text-sm">
                {revealPhrase ? phrase : '•••• •••• •••• •••• •••• ••••'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRevealPhrase((v) => !v)}
              >
                {revealPhrase ? <EyeOff className="size-3.5 mr-1.5" /> : <Eye className="size-3.5 mr-1.5" />}
                {revealPhrase ? 'Hide' : 'Reveal'}
              </Button>
              {revealPhrase && phrase && <CopyButton value={phrase} label="recovery phrase" />}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              The phrase is encrypted with your Nostr signer on this device. If you lose this device,
              the phrase is the only way to restore the wallet.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reset confirmation */}
      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-destructive" />
              Reset Spark wallet?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-left">
                <p>
                  This removes the encrypted Spark recovery phrase from this device. It does not
                  delete the wallet on the Spark network, but you will need the recovery phrase to
                  restore it.
                </p>
                <p className="font-medium text-destructive">
                  Without a backup of your recovery phrase, funds in this wallet are lost.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleReset}
            >
              Reset wallet
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Send confirmation */}
      <AlertDialog open={!!pendingSend} onOpenChange={(open) => !open && !sending && setPendingSend(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              {pendingSend?.kind === 'spark' ? <Sparkles className="size-5 text-primary" /> : <Zap className="size-5 text-primary" />}
              Confirm {pendingSend?.kind === 'spark' ? 'Spark transfer' : 'Lightning payment'}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-left">
                <p>
                  Send <span className="font-semibold text-foreground">{formatSats(pendingSend?.amountSats ?? 0)} sats</span>{' '}
                  {pendingSend?.kind === 'spark' ? 'over Spark' : 'over Lightning'} on{' '}
                  <span className="font-semibold text-foreground">
                    {network === 'MAINNET' ? 'Mainnet' : 'Regtest'}
                  </span>
                  .
                </p>
                {pendingSend && (
                  <p className="break-all font-mono text-xs">{pendingSend.destination}</p>
                )}
                {pendingSend?.kind === 'lightning' && (
                  <p className="text-muted-foreground">
                    Max routing fee: {formatSats(pendingSend.maxFeeSats ?? recommendedMaxFeeSats(pendingSend.amountSats))} sats.
                  </p>
                )}
                {network === 'MAINNET' && (
                  <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <span>This is real Bitcoin. Double-check the destination — payments cannot be reversed.</span>
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={sending}
              onClick={(e) => {
                e.preventDefault();
                void confirmSend();
              }}
            >
              {sending ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  Sending…
                </>
              ) : (
                'Confirm send'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
