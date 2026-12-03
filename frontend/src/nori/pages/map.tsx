// NORI: Additive file. The Map page: the robot's saved map, where it is, the places it
// knows, and "drive here". It uses the SAME persistent session as Remote (via
// TeleopSessionProvider), so a robot connected there is already connected here, and a trip
// started here keeps going while the operator looks at another page.

import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import Panel from "@/nori/components/Panel";
import { ConnectionStatus, useConnectGate } from "@/nori/components/ConnectionPanel";
import { useTeleopSession } from "@/nori/TeleopSessionContext";
import { NavigationMapView } from "@/nori/remote/NavigationMapView";

export default function NoriMap() {
  const {
    teleop, running, connecting, connState, connect, navigation, mapPose, tel,
  } = useTeleopSession();
  const blockedReason = useConnectGate();
  const connected = running && connState === "connected";
  const latched = tel.safety === "latched";

  return (
    <Panel eyebrow="map" title="Map">
      <p className="text-sm text-nori-h857b6b">
        The robot's latest map: click to pick a point, send the robot there. Save, drag and
        rotate your waypoints at any time.
      </p>

      <ConnectionStatus />

      {!connected ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-md border border-nori-h14131a/10 bg-nori-hfffdf7 p-4">
          <span className="text-sm">
            {connecting || running ? "Connecting to the robot…" : "Connect to the robot to see its map."}
          </span>
          {!running && (
            <Button size="sm" variant="secondary" onClick={connect}
              disabled={connecting || !!blockedReason} title={blockedReason ?? undefined}>
              Connect
            </Button>
          )}
          {blockedReason && !running && (
            <Link to="/nori/pairing" className="text-xs text-nori-h857b6b underline">
              {blockedReason}
            </Link>
          )}
        </div>
      ) : (
        <>
          {latched && (
            <p role="status"
              className="mt-4 rounded-md border border-nori-hb06a1c/60 bg-nori-hfffdf7 px-3 py-2 text-sm">
              The robot is E-stopped, so it will not start a trip. Clear the E-stop on the
              {" "}<Link to="/nori/remote" className="underline">Remote</Link> page first.
            </p>
          )}
          <NavigationMapView className="mt-4 h-[70vh] min-h-[420px]" teleop={teleop}
            connected={connected} navigation={navigation} pose={mapPose} />
        </>
      )}
    </Panel>
  );
}
