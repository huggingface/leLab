// NORI: Additive (dev only). The map view against the in-page mock robot: real
// RemoteTeleop, real WebRTC loopback, the mock's 4 m x 3 m room. Open /map-mockup.html.
//
// The strip at the top changes how the MOCK ROBOT behaves, to rehearse the cases that are
// awkward to produce on demand: a robot that takes a while to get ready, one that is not
// localized, and an E-stop mid-trip.

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import { RemoteTeleop, type MapPose, type NavigationStatus } from "@nori/sdk";
import { createMockRobot, MockDaemonSim } from "@nori/sdk/mock";
import { NavigationMapView } from "../remote/NavigationMapView";

const SHA = "a".repeat(64);
const CHIP =
  "rounded-md border border-nori-h14131a/15 bg-nori-hfffdf7 px-2.5 py-1 font-mono text-[11px] " +
  "text-nori-h14131a hover:bg-nori-hebe8db";

function Mockup() {
  const [slowStart, setSlowStart] = useState(false);
  const [session, setSession] = useState(0);
  const [connected, setConnected] = useState(false);
  const [navigation, setNavigation] = useState<NavigationStatus | null>(null);
  const [pose, setPose] = useState<MapPose | null>(null);
  const [localized, setLocalized] = useState(true);
  const [estopped, setEstopped] = useState(false);
  const [teleop, setTeleop] = useState<RemoteTeleop | null>(null);
  const simRef = useRef<MockDaemonSim | null>(null);

  useEffect(() => {
    const sim = new MockDaemonSim({ navigationPrepareS: slowStart ? 20 : 0 });
    simRef.current = sim;
    const robot = createMockRobot({ sim, video: false });
    const client = new RemoteTeleop({
      signaling: robot.signaling,
      stun: "", turnUrls: [], turnUser: "", turnCred: "", forceRelay: false,
      arm: "right",
      onLog: () => {},
      onConnState: (state) => setConnected(state === "connected"),
      onTelemetry: () => {},
      onMode: () => {},
      onControlActive: () => {},
      onNavigationStatus: setNavigation,
      onMapPose: setPose,
    });
    setTeleop(client);
    setNavigation(null); setPose(null); setLocalized(true); setEstopped(false);
    let alive = true;
    void (async () => {
      await client.start();
      // Wait for the handshake, then give the room a few places to start with.
      for (let tries = 0; tries < 100 && alive && !client.robotInfo(); tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (!alive) return;
      await client.rememberWaypoint("Dock");                       // where the robot stands
      await client.rememberWaypointAt("Sofa", { x: 2.3, y: 1.6, yaw: Math.PI }, SHA);
      await client.rememberWaypointAt("Desk", { x: -0.4, y: 1.9, yaw: -Math.PI / 2 }, SHA);
      await client.rememberWaypointAt("Door", { x: 2.4, y: 0.1, yaw: 0 }, SHA);
      setSession((value) => value + 1);                            // re-list in the view
    })();
    return () => {
      alive = false;
      void client.stop();
      robot.stop();
    };
  }, [slowStart]);

  const sim = simRef.current;
  return (
    <div className="flex h-screen flex-col gap-3 bg-nori-hf6f4eb p-4 text-nori-h14131a">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-nori-hb06a1c">
          // map view mock-up
        </p>
        <span className="text-[12px] text-nori-h857b6b">
          Mock robot, {connected ? "connected" : "connecting…"}. These switches change the
          mock, not the view:
        </span>
        <button className={CHIP} onClick={() => setSlowStart((value) => !value)}>
          {slowStart ? "Slow start: on (20 s getting ready)" : "Slow start: off"}
        </button>
        <button className={CHIP} onClick={() => {
          if (!sim) return;
          sim.localized = !sim.localized;
          setLocalized(sim.localized);
        }}>
          {localized ? "Localized: yes" : "Localized: no (pose stops)"}
        </button>
        <button className={CHIP} onClick={() => {
          try { teleop?.command(estopped ? "reset_latch" : "estop"); } catch { return; }
          setEstopped((value) => !value);
        }}>
          {estopped ? "E-stop: latched (click to reset)" : "E-stop: off"}
        </button>
      </div>
      <NavigationMapView key={session} className="min-h-0 flex-1" teleop={teleop}
        connected={connected} navigation={navigation} pose={pose} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Mockup />);
