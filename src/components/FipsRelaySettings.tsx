import { useState } from "react";
import { Radio } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/useToast";
import {
  canToggleFipsMixedContent,
  isFipsMixedContentEnabled,
  setFipsMixedContentEnabled,
} from "@/lib/fipsMode";

/**
 * Network settings section for FIPS mesh relays.
 *
 * The app itself is transport-agnostic: a relay on the mesh is just
 * `ws://<npub>.fips:port`, and the local FIPS node carries it over whatever
 * transport reaches that peer (Wi-Fi, Ethernet, Bluetooth, or a gateway with
 * a LoRa radio). The only client-side switch that matters is letting the
 * Android WebView open the cleartext socket the mesh expects.
 */
export function FipsRelaySettings() {
  const { toast } = useToast();
  const [enabled, setEnabled] = useState(isFipsMixedContentEnabled);
  const [busy, setBusy] = useState(false);
  const canToggle = canToggleFipsMixedContent();

  const handleChange = async (next: boolean) => {
    setBusy(true);
    setEnabled(next);
    try {
      await setFipsMixedContentEnabled(next);
      toast({
        title: next ? "FIPS relays allowed" : "FIPS relays blocked",
        description: next
          ? "ws:// mesh relays can now connect from the Android app."
          : "Cleartext WebSockets are blocked again.",
      });
    } catch {
      setEnabled(!next);
      toast({
        title: "Could not change FIPS mode",
        description: "The Android WebView refused the setting. Restart the app and try again.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-3 py-4 space-y-3">
      <div className="flex items-center gap-2">
        <Radio className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-medium">FIPS mesh relays</h3>
        <Badge variant="outline" className="text-[10px]">FIPS</Badge>
      </div>

      <p className="text-xs text-muted-foreground leading-relaxed">
        FIPS is an encrypted mesh that addresses nodes by Nostr key. A relay on
        the mesh looks like{" "}
        <code className="font-mono text-[11px]">ws://npub1….fips:7777</code> and
        only resolves while a FIPS node is running on this device — fips2go on
        Android, or the FIPS daemon on a computer. The mesh encrypts and
        authenticates every hop, so mesh relays do not use TLS.
      </p>

      <p className="text-xs text-muted-foreground leading-relaxed">
        The node carries the connection over whatever transport reaches the
        relay — Wi-Fi, Ethernet, Bluetooth, or a gateway with a LoRa radio.
        This app only needs a mesh route to the relay&apos;s npub.
      </p>

      <p className="text-xs text-muted-foreground leading-relaxed">
        FIPS is not a privacy network by itself: the payload is encrypted, but
        peers on the mesh can see traffic metadata — the fact that you are
        communicating.
      </p>

      {canToggle ? (
        <div className="flex items-start justify-between gap-3 rounded-md border border-border/60 bg-background/40 px-3 py-2.5">
          <div className="min-w-0">
            <Label htmlFor="fips-mixed-content" className="text-sm cursor-pointer">
              Allow ws:// FIPS relays
            </Label>
            <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
              The app is served from https://localhost, so Android blocks
              cleartext WebSockets by default. While this is on, the whole app
              may open ws:// sockets — enable it only when you use FIPS relays.
            </p>
          </div>
          <Switch
            id="fips-mixed-content"
            checked={enabled}
            disabled={busy}
            onCheckedChange={handleChange}
            className="mt-0.5 shrink-0"
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground leading-relaxed">
          A browser cannot open a cleartext ws:// relay from an HTTPS page and
          cannot run a FIPS node. Use the Android app with the setting above, or
          reach a wss:// relay on the mesh with a certificate this device trusts.
        </p>
      )}
    </div>
  );
}
