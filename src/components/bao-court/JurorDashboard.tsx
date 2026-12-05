import { useCallback, useEffect, useMemo, useState } from "react";
import { Gavel, List, Settings, Beaker } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

import { useBaoCourtDisputes, type BaoCourtDispute } from "@/hooks/useBaoCourtDisputes";
import { useBaoCourtSelection } from "@/hooks/useBaoCourtSelection";
import { useCourtConfirmations } from "@/hooks/useCourtConfirmations";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useJurorBadges } from "@/hooks/useJurorBadges";
import { useMySummons } from "@/hooks/useMySummons";
import { BAO_COURT_RELAY } from "@/lib/baoCourtRelays";
import { SummonsNoticeCard } from "./SummonsNoticeCard";
import { DisputeCard } from "./DisputeCard";
import { JurorRegistrationCard } from "./JurorRegistrationCard";
import { JurorSessionModal } from "./JurorSessionModal";
import { JurorSettings, type JurorSettingsState } from "./JurorSettings";
import { DemoCourtLobby } from "./DemoCourtLobby";
import type { SelectedJuror } from "@bao/court";

interface JurorDashboardProps {
  readonly settings: JurorSettingsState;
  readonly onSettingsChange: (settings: JurorSettingsState) => void;
}

function truncatePubkey(pubkey: string): string {
  if (pubkey.length <= 12) return pubkey;
  return `${pubkey.slice(0, 6)}…${pubkey.slice(-6)}`;
}

interface DemoSession {
  readonly dispute: BaoCourtDispute;
  readonly selectedJurors: SelectedJuror[];
  readonly seed: string;
  readonly myJurorIdx: number;
}

export function JurorDashboard({ settings, onSettingsChange }: JurorDashboardProps) {
  const { data: disputes = [], isLoading, isError, refetch } = useBaoCourtDisputes();
  // The dashboard's disputes come from the court relay (markets). The
  // confirmation read must use the SAME relay - the default `baoRelayUrl()`
  // follows the fund universe and reads relay.bao.fund on testnet, where these
  // dispute ids have no confirmations at all.
  const {
    statuses: confirmationStatuses,
    isError: confirmationError,
    refetch: refetchConfirmations,
  } = useCourtConfirmations({ relayUrl: BAO_COURT_RELAY });
  const { user } = useCurrentUser();
  const jurorBadges = useJurorBadges(user?.pubkey);
  const [selectedDispute, setSelectedDispute] = useState<BaoCourtDispute | null>(null);
  const [demoSession, setDemoSession] = useState<DemoSession | null>(null);
  const [sessionOpen, setSessionOpen] = useState(false);

  const realSelection = useBaoCourtSelection(selectedDispute?.disputeId);
  const mySummons = useMySummons();

  // A cached dispute object must not keep a past-deadline case in "Open
  // disputes": re-evaluate the clock while the tab is open.
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const iv = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(iv);
  }, []);

  const openDisputes = disputes.filter(
    (d) => d.deadline <= 0 || nowSec <= d.deadline,
  );

  const handleStartSession = (dispute: BaoCourtDispute) => {
    setSelectedDispute(dispute);
    setSessionOpen(true);
  };

  const handleDemoSessionReady = useCallback(
    (
      dispute: BaoCourtDispute,
      selectedJurors: SelectedJuror[],
      seed: string,
      myJurorIdx: number,
    ) => {
      setDemoSession({ dispute, selectedJurors, seed, myJurorIdx });
      setSessionOpen(true);
    },
    [],
  );

  const activeSession = useMemo(() => {
    if (demoSession) return demoSession;
    if (!selectedDispute) return null;
    return {
      dispute: selectedDispute,
      selectedJurors: realSelection.selectedJurors,
      seed: '',
      myJurorIdx: realSelection.myJurorIdx,
    };
  }, [demoSession, selectedDispute, realSelection.selectedJurors, realSelection.myJurorIdx]);

  return (
    <Tabs defaultValue={settings.demoMode ? "lobby" : "disputes"} className="w-full">
      <TabsList className="grid w-full grid-cols-3">
        {settings.demoMode ? (
          <TabsTrigger value="lobby" className="gap-2">
            <Beaker className="size-4" />
            <span className="hidden sm:inline">Practice Lobby</span>
            <span className="sm:hidden">Practice</span>
          </TabsTrigger>
        ) : (
          <TabsTrigger value="disputes" className="gap-2">
            <Gavel className="size-4" />
            <span className="hidden sm:inline">Open Disputes</span>
            <span className="sm:hidden">Disputes</span>
          </TabsTrigger>
        )}
        <TabsTrigger value="sessions" className="gap-2">
          <List className="size-4" />
          <span className="hidden sm:inline">My Jury Duty</span>
          <span className="sm:hidden">Jury</span>
          {mySummons.unreadCount > 0 && (
            <Badge className="px-1.5 min-w-5 justify-center bg-amber-500 hover:bg-amber-500 text-black">
              {mySummons.unreadCount}
            </Badge>
          )}
        </TabsTrigger>
        <TabsTrigger value="settings" className="gap-2">
          <Settings className="size-4" />
          <span>Settings</span>
        </TabsTrigger>
      </TabsList>

      {/* R1 summons notification surface: #p-tagged 39002/38026 summons with a
          one-click §6 ack — rostered jurors no longer discover summons by
          clicking around. */}
      <div className="mt-4">
        <SummonsNoticeCard
          notices={mySummons.summons}
          ackedEventIds={mySummons.ackedEventIds}
          pendingAckEventId={mySummons.pendingAckEventId}
          ackError={mySummons.ackError}
          onAck={(notice) => void mySummons.ackSummons(notice)}
          onDismiss={mySummons.markSeen}
        />
      </div>

      {settings.demoMode ? (
        <TabsContent value="lobby" className="mt-4 space-y-4">
          <DemoCourtLobby
            settings={settings}
            onSessionReady={handleDemoSessionReady}
          />
        </TabsContent>
      ) : (
        <TabsContent value="disputes" className="mt-4 space-y-4">
          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Card key={i}>
                  <CardContent className="p-4 space-y-3">
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-9 w-full" />
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : isError ? (
            <Card className="border-dashed border-destructive/40">
              <CardContent className="py-12 px-8 text-center space-y-3">
                <p className="text-muted-foreground max-w-sm mx-auto" role="alert">
                  Could not load court disputes from the court relay. This is a
                  fetch failure - it is not a statement that no dispute is open.
                </p>
                <Button variant="outline" size="sm" onClick={() => void refetch()}>
                  Retry
                </Button>
              </CardContent>
            </Card>
          ) : openDisputes.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="py-12 px-8 text-center">
                <p className="text-muted-foreground max-w-sm mx-auto">
                  No disputes need a jury right now. Check back later, or join the jury roll from
                  Settings so you're ready when one is filed.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {openDisputes.map((dispute) => (
                <DisputeCard
                  key={dispute.disputeId}
                  dispute={dispute}
                  onSelect={handleStartSession}
                  confirmation={confirmationStatuses.get(dispute.disputeId)}
                  confirmationError={confirmationError}
                  onRetryConfirmation={refetchConfirmations}
                />
              ))}
            </div>
          )}
        </TabsContent>
      )}

      <TabsContent value="sessions" className="mt-4 space-y-4">
        {jurorBadges.length > 0 && (
          <div className="flex flex-wrap items-center gap-2" data-testid="juror-badges">
            <span className="text-sm text-muted-foreground">Juror badges (self-reported):</span>
            {jurorBadges.map((badge) => (
              <Badge key={badge.eventId} variant="secondary" title={`Awarded ${new Date(badge.awardedAt * 1000).toLocaleString()}`}>
                {badge.name}
              </Badge>
            ))}
          </div>
        )}
        {activeSession ? (
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">{activeSession.dispute.proposedOutcome}</p>
                  <p className="text-sm text-muted-foreground">
                    {truncatePubkey(activeSession.dispute.challengerPubkey)}
                  </p>
                </div>
                <Badge>Active</Badge>
              </div>
              <Button onClick={() => setSessionOpen(true)}>Return to your jury</Button>
            </CardContent>
          </Card>
        ) : (
          <Card className="border-dashed">
            <CardContent className="py-12 px-8 text-center">
              <p className="text-muted-foreground max-w-sm mx-auto">
                You're not on a jury right now. {settings.demoMode
                  ? 'Join a room from the Practice Lobby tab to try it out.'
                  : 'Pick a dispute from the Open Disputes tab to start voting.'}
              </p>
            </CardContent>
          </Card>
        )}
      </TabsContent>

      <TabsContent value="settings" className="mt-4 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <JurorSettings value={settings} onChange={onSettingsChange} />
          <JurorRegistrationCard
            disputeId={activeSession?.dispute.disputeId ?? "demo-dispute"}
            marketId={activeSession?.dispute.marketId ?? "demo-market"}
            realMode={settings.realMode && !settings.demoMode && import.meta.env.DEV}
          />
        </div>
      </TabsContent>

      {activeSession && (
        <JurorSessionModal
          key={activeSession.dispute.disputeId}
          dispute={activeSession.dispute}
          selectedJurors={activeSession.selectedJurors}
          myJurorIdx={activeSession.myJurorIdx}
          demoMode={settings.demoMode}
          realMode={settings.realMode && !settings.demoMode && import.meta.env.DEV}
          demoPace={settings.demoPace}
          seed={activeSession.seed}
          open={sessionOpen}
          onOpenChange={setSessionOpen}
        />
      )}
    </Tabs>
  );
}
