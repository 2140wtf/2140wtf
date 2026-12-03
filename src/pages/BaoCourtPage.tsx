/**
 * BaoCourtPage — the FROST ₿AO Court (juror console), ported from bao_fund_it.
 *
 * Candidacies and disputes are PUBLIC court data on the fund relay; the juror
 * console drains the encrypted gift-wrapped inbox with the NIP-60 signer.
 *
 * The page is universe-aware: the demo universe reads demo (signet) campaigns
 * and `relay.bao.markets`; the testnet universe reads the fund relay and the
 * non-custodial testnet rails. The header must say which one is active —
 * claiming "Liquid testnet · Bitcoin testnet4" over demo data is misleading.
 */
import { useMemo, useSyncExternalStore } from "react";

import { useAuth } from "@/baofund/auth/useAuth";
import { CourtPanel } from "@/baofund/court/CourtPanel";
import { baoRelayUrl } from "@/baofund/lib/baoFundraising";
import { getFundNetwork, subscribeFundNetwork } from "@/baofund/lib/fundNetworkStore";
import { useFundFeed } from "@/baofund/relay/fundFeed";
import "@/baofund/theme/newspaperTheme.css";
import "@/baofund/theme/appTokens.css";

export function BaoCourtPage() {
  const auth = useAuth();
  // Subscribe so a universe switch updates the copy and relay without a reload.
  const network = useSyncExternalStore(subscribeFundNetwork, getFundNetwork);
  const demo = network === "demo";
  const feed = useFundFeed(auth.signer ?? undefined);

  const signEvent = useMemo(
    () =>
      auth.signer
        ? async (t: { kind: number; created_at: number; tags: string[][]; content: string }) => {
            const signed = await auth.signer!.signEvent(t);
            return { ...t, ...signed };
          }
        : null,
    [auth.signer],
  );

  const campaigns = useMemo(
    () =>
      feed.cards.map((c) => ({
        id: c.id,
        title: c.title,
        ...(c.frId ? { frId: c.frId } : {}),
      })),
    [feed.cards],
  );

  return (
    <div className="newspaper min-h-screen" style={{ background: "var(--np-bg)", color: "var(--np-ink)" }}>
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-5">
        <header className="mb-4 border-b pb-3" style={{ borderColor: "var(--np-rule)" }}>
          <h1 className="text-xl font-bold tracking-tight">₿AO Court</h1>
          <p className="text-xs" style={{ color: "var(--np-muted)" }}>
            When a funded campaign goes wrong, a randomly picked jury decides the
            outcome.{" "}
            {demo ? (
              <>
                This is the <strong>demo court</strong>: campaigns and relay data
                come from the demo (signet) deployment. Testnet rails are not used
                by this view.
              </>
            ) : (
              <>
                This is the <strong>Public Testnet court</strong>. Settlement
                rails: Cashu · Liquid testnet · Bitcoin testnet4.
              </>
            )}
          </p>
          <p className="mt-1 text-[11px]" style={{ color: "var(--np-muted)" }}>
            Juror candidacy below is the legacy flat-bond preview. The live court
            uses per-round bonds, strict confirmation and a signed audit chain;
            those states are not wired into this console yet.
          </p>
        </header>
        <CourtPanel
          myPubkey={auth.pubkey}
          nip60Signer={auth.nip60Signer}
          signEvent={signEvent}
          relayUrl={baoRelayUrl()}
          campaigns={campaigns}
        />
      </div>
    </div>
  );
}

export default BaoCourtPage;
