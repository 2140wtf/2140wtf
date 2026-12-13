import { useSeoMeta } from '@unhead/react';
import { Link } from 'react-router-dom';
import { Server } from 'lucide-react';

import { PageHeader } from '@/components/PageHeader';
import { FipsRelaySettings } from '@/components/FipsRelaySettings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAppContext } from '@/hooks/useAppContext';
import { isMeshRelayUrl } from '@/lib/meshAddress';

/**
 * Top-level Settings page for mesh networks (currently FIPS).
 *
 * Deliberately separate from Network: it is device-local configuration, it
 * works without an account, and the Android mixed-content opt-in should not be
 * buried under a relay list. Relay entries are still managed in Network.
 */
export function MeshNetworksPage() {
  const { config } = useAppContext();
  const meshRelays = config.relayMetadata.relays.filter((relay) => isMeshRelayUrl(relay.url));

  useSeoMeta({
    title: `Mesh Networks | Settings | ${config.appName}`,
    description: 'Reach Nostr relays over encrypted peer-to-peer mesh networks',
  });

  return (
    <main className="">
      <PageHeader
        backTo="/settings"
        alwaysShowBack
        titleContent={
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-bold">Mesh Networks</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Reach relays over an encrypted peer-to-peer mesh, without DNS,
              certificate authorities, or a public port.
            </p>
          </div>
        }
      />

      <div className="p-4">
        <FipsRelaySettings />

        <div className="px-3 py-4 space-y-3">
          <h2 className="text-sm font-semibold">Your mesh relays</h2>

          {meshRelays.length === 0 ? (
            <p className="text-xs text-muted-foreground leading-relaxed">
              No FIPS relays configured yet. Add one under{" "}
              <span className="font-medium text-foreground">Network → Your Relays</span>{" "}
              using the node&apos;s address, for example{" "}
              <code className="font-mono text-[11px]">ws://npub1….fips:7777</code>.
            </p>
          ) : (
            <ul className="space-y-1">
              {meshRelays.map((relay) => (
                <li
                  key={relay.url}
                  className="flex items-center gap-2 rounded-md bg-background/40 px-3 py-2.5"
                >
                  <Server className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{relay.url}</span>
                  <Badge variant="outline" className="text-[10px]">FIPS</Badge>
                  {relay.read && <span className="text-[10px] text-muted-foreground">Read</span>}
                  {relay.write && <span className="text-[10px] text-muted-foreground">Write</span>}
                </li>
              ))}
            </ul>
          )}

          <Button asChild variant="outline" size="sm" className="h-9 text-xs">
            <Link to="/settings/network">Manage relays</Link>
          </Button>
        </div>

        <div className="px-3 py-4 space-y-2">
          <h2 className="text-sm font-semibold">What you need</h2>
          <ul className="list-disc space-y-1.5 pl-4 text-xs text-muted-foreground leading-relaxed">
            <li>
              A FIPS node on this device: <span className="font-medium text-foreground">fips2go</span>{" "}
              on Android (with this app selected as a mesh app) or the FIPS daemon on a computer.
            </li>
            <li>
              A mesh route to the relay&apos;s npub. The node can carry it over Wi-Fi,
              Ethernet, Bluetooth, or a gateway with a LoRa radio — this app only
              needs the route.
            </li>
            <li>
              On Android, the switch above: the app is served from https://localhost,
              so ws:// is blocked as mixed content until you allow it.
            </li>
          </ul>
        </div>
      </div>
    </main>
  );
}
