import { useState, useCallback, useEffect } from 'react';
import { useEncryptedSecureLocalStorage } from '@/hooks/useEncryptedSecureLocalStorage';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { redactSecrets } from '@/lib/redactSecrets';
import { isAllowedRelayUrl } from '@/lib/sanitizeUrl';
import type { LN } from '@getalby/sdk';

export interface NWCConnection {
  connectionString: string;
  alias?: string;
  isConnected: boolean;
  client?: LN;
}

export interface NWCInfo {
  alias?: string;
  color?: string;
  pubkey?: string;
  network?: string;
  methods?: string[];
  notifications?: string[];
}

export interface NwcUriParts {
  connectionString: string;
  pubkey: string;
  relay: string;
  secret?: string;
}

/**
 * Validate a Nostr Wallet Connect URI.
 *
 * Accepts both `nostr+walletconnect://` and `nostrwalletconnect://`. Requires
 * the query string to contain a 64-hex `pubkey` (the wallet service's Nostr
 * key — every request is NIP-44-encrypted to it) and a relay URL using `wss://`
 * (`ws://` only for localhost/loopback, matching the app's dev-relay policy —
 * the relay carries all secret-bearing payment traffic). The secret is parsed
 * but never returned in error messages — callers must run any error text
 * through {@link redactSecrets} before displaying it.
 */
export function validateNwcUri(rawUri: string): NwcUriParts | null {
  const uri = rawUri.trim();
  if (!uri) return null;
  let protocol: string;
  try {
    protocol = uri.split('://')[0]?.toLowerCase() || '';
  } catch {
    return null;
  }
  if (protocol !== 'nostr+walletconnect' && protocol !== 'nostrwalletconnect') {
    return null;
  }
  // Reject obvious junk while avoiding logging the secret-bearing URI.
  if (uri.length < 10 || uri.length > 4000) return null;

  const queryIndex = uri.indexOf('?');
  if (queryIndex === -1) return null;
  const params = new URLSearchParams(uri.slice(queryIndex + 1));
  const pubkey = params.get('pubkey')?.trim();
  const relay = params.get('relay')?.trim();
  const secret = params.get('secret')?.trim();
  // NIP-47: the wallet service pubkey is a 32-byte x-only hex key.
  if (!pubkey || !/^[0-9a-f]{64}$/i.test(pubkey)) return null;
  // The relay transports secret-bearing (end-to-end encrypted) payment
  // requests — require a valid WebSocket URL, plaintext ws:// only for local
  // dev relays.
  if (!relay || !isAllowedRelayUrl(relay)) return null;

  return { connectionString: uri, pubkey: pubkey.toLowerCase(), relay, secret };
}

export function useNWCInternal(userPubkey?: string) {
  const { toast } = useToast();
  const { user } = useCurrentUser();
  // Scope wallet connections per user so switching accounts doesn't leak wallets.
  // When no user is logged in, use a 'global' fallback key (connections won't
  // be accessible without a user anyway since zap actions require login).
  const pubkey = userPubkey ?? user?.pubkey ?? '';
  const nip44 = user?.signer?.nip44;
  const storagePrefix = pubkey ? `nwc-connections:${pubkey}` : 'nwc-connections';
  const activePrefix = pubkey ? `nwc-active-connection:${pubkey}` : 'nwc-active-connection';
  // NWC connection strings embed a secret that authorizes Lightning payments.
  // On native platforms they land in Keychain/KeyStore via secureStorage; on
  // web they are encrypted at rest with NIP-44 self-encryption before being
  // written to localStorage.
  const [connections, setConnections] = useEncryptedSecureLocalStorage<NWCConnection[]>(storagePrefix, [], nip44, pubkey);
  const [activeConnection, setActiveConnection] = useEncryptedSecureLocalStorage<string | null>(activePrefix, null, nip44, pubkey);
  const [connectionInfo, setConnectionInfo] = useState<Record<string, NWCInfo>>({});

  // Auto-select the first connection when none is active (effect, not a
  // render-phase write — see getActiveConnection below).
  useEffect(() => {
    if (!activeConnection && connections.length > 0) {
      setActiveConnection(connections[0].connectionString);
    }
  }, [activeConnection, connections, setActiveConnection]);

  // Add new connection
  const addConnection = async (uri: string, alias?: string): Promise<boolean> => {
    const parsed = validateNwcUri(uri);
    if (!parsed) {
      toast({
        title: 'Invalid NWC URI',
        description: 'Please check the connection string and try again.',
        variant: 'destructive',
      });
      return false;
    }

    const existingConnection = connections.find(c => c.connectionString === parsed.connectionString);
    if (existingConnection) {
      toast({
        title: 'Connection already exists',
        description: 'This wallet is already connected.',
        variant: 'destructive',
      });
      return false;
    }

    try {
      // Load the NWC SDK only when a connection is actually added; the feed
      // and every regular Nostr session should not pay for it up front.
      const { LN } = await import('@getalby/sdk');
      let timeoutId: NodeJS.Timeout | undefined;
      const testPromise = new Promise((resolve, reject) => {
        try {
          const client = new LN(parsed.connectionString);
          resolve(client);
        } catch (error) {
          reject(error);
        }
      });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Connection test timeout')), 10000);
      });

      try {
        await Promise.race([testPromise, timeoutPromise]) as LN;
        if (timeoutId) clearTimeout(timeoutId);
      } catch (error) {
        if (timeoutId) clearTimeout(timeoutId);
        throw error;
      }

      const connection: NWCConnection = {
        connectionString: parsed.connectionString,
        alias: alias || 'NWC Wallet',
        isConnected: true,
      };

      setConnectionInfo(prev => ({
        ...prev,
        [parsed.connectionString]: {
          alias: connection.alias,
          methods: ['pay_invoice'],
        },
      }));

      const newConnections = [...connections, connection];
      setConnections(newConnections);

      if (connections.length === 0 || !activeConnection)
        setActiveConnection(parsed.connectionString);

      toast({
        title: 'Wallet connected',
        description: `Successfully connected to ${connection.alias}.`,
      });

      return true;
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      console.error('NWC connection failed:', redactSecrets(rawMessage));
      const errorMessage = redactSecrets(rawMessage);

      toast({
        title: 'Connection failed',
        description: `Could not connect to the wallet: ${errorMessage}`,
        variant: 'destructive',
      });
      return false;
    }
  };

  // Remove connection
  const removeConnection = (connectionString: string) => {
    const filtered = connections.filter(c => c.connectionString !== connectionString);
    setConnections(filtered);

    if (activeConnection === connectionString) {
      const newActive = filtered.length > 0 ? filtered[0].connectionString : null;
      setActiveConnection(newActive);
    }

    setConnectionInfo(prev => {
      const newInfo = { ...prev };
      delete newInfo[connectionString];
      return newInfo;
    });

    toast({
      title: 'Wallet disconnected',
      description: 'The wallet connection has been removed.',
    });
  };

  // Get active connection.
  // Round 29: pure read — the previous auto-heal wrote state with
  // setActiveConnection, which fired inside render whenever useWallet called
  // this during render ("Cannot update a component while rendering a
  // different component" class of bugs). Callers that want auto-select can do
  // it explicitly in an effect.
  const getActiveConnection = useCallback((): NWCConnection | null => {
    if (!activeConnection) return null;
    const found = connections.find(c => c.connectionString === activeConnection);
    return found || null;
  }, [activeConnection, connections]);

  // Send payment using the SDK
  const sendPayment = useCallback(async (
    connection: NWCConnection,
    invoice: string
  ): Promise<{ preimage: string }> => {
    if (!connection.connectionString) {
      throw new Error('Invalid connection: missing connection string');
    }

    let client: LN;
    try {
      const { LN } = await import('@getalby/sdk');
      let clientTimeoutId: NodeJS.Timeout | undefined;
      const clientPromise = new Promise<LN>((resolve, reject) => {
        try {
          resolve(new LN(connection.connectionString));
        } catch (error) {
          reject(error);
        }
      });
      const clientTimeoutPromise = new Promise<never>((_, reject) => {
        clientTimeoutId = setTimeout(() => reject(new Error('NWC client creation timeout')), 5000);
      });
      try {
        client = await Promise.race([clientPromise, clientTimeoutPromise]);
        if (clientTimeoutId) clearTimeout(clientTimeoutId);
      } catch (error) {
        if (clientTimeoutId) clearTimeout(clientTimeoutId);
        throw error;
      }
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error('Failed to create NWC client:', redactSecrets(rawMessage));
      throw new Error(`Failed to create NWC client: ${redactSecrets(rawMessage)}`);
    }

    // Round 29: a client-side timeout race does NOT stop the in-flight NWC
    // payment — the wallet may still settle the invoice after we report
    // failure, so the caller must never auto-retry. Distinguish "we gave up
    // waiting" (MONEY MAY HAVE MOVED) from a genuine wallet rejection.
    const clientPayment = client.pay(invoice) as Promise<{ preimage: string }>;
    let timedOut = false;
    try {
      let timeoutId: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          reject(new Error('Payment timeout after 15 seconds'));
        }, 15000);
      });

      const response = (await Promise.race([
        clientPayment,
        timeoutPromise,
      ])) as { preimage: string };
      if (timeoutId) clearTimeout(timeoutId);
      return response;
    } catch (error) {
      if (timedOut) {
        // Do not surface a misleading "try again": the wallet may complete
        // the payment in the background. Callers treat this as indeterminate.
        console.error('NWC payment timed out client-side; the wallet may still settle the invoice.');
        throw new Error(
          'The wallet took too long to answer. The payment may still complete — check your wallet before retrying.',
        );
      }
      if (error instanceof Error) {
        console.error('NWC payment failed:', redactSecrets(error.message));
        // Avoid echoing the secret connection string back to the user if the
        // SDK ever includes it in an error message.
        const safeMessage = redactSecrets(error.message);
        if (safeMessage.includes('insufficient')) {
          throw new Error('Insufficient balance in connected wallet.');
        } else if (safeMessage.includes('invalid')) {
          throw new Error('Invalid invoice or connection. Please check your wallet.');
        } else {
          throw new Error(`Payment failed: ${safeMessage}`);
        }
      }

      throw new Error('Payment failed with unknown error');
    }
  }, []);

  return {
    connections,
    activeConnection,
    connectionInfo,
    addConnection,
    removeConnection,
    setActiveConnection,
    getActiveConnection,
    sendPayment,
  };
}