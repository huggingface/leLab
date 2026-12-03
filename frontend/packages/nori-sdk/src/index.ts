// nori-sdk — public entry (core). Robot-local teleop client for the Nori daemon, speaking the
// versioned nori-protocol over a WebRTC data channel. Framework-agnostic; zero runtime deps.
//
// This CORE entry pulls in nothing beyond the browser's WebRTC APIs — no Supabase, no three.js.
// Two heavier capabilities live behind their own subpath imports so you only pay for what you use:
//   * `@nori/sdk/vr`       — VR (WebXR) jog mapping + session   (peer dep: three)
//   * `@nori/sdk/supabase` — the reference Supabase signaling transport (peer dep: @supabase/supabase-js)
//
// SAFETY: the daemon defends itself (clamp / watchdog / E-STOP / torque lifecycle are all on the
// robot). No message an SDK client can send makes the robot unsafe — see docs/SDK_DIRECTION.md.

// RemoteTeleop + its option/telemetry/keybind types + the control-key maps + keybindLegend.
export * from "./teleop";
export * from "./videoQuality";
// The robot's saved map (capability navigation_map) and map<->pixel arithmetic.
export * from "./navigation-map";
// The robot command vocabulary (executor/codegen/agent surfaces) — the single source the LLM tool
// schemas + API-reference prose are generated from. See robot-ops.ts / robot-tools.json.
export * from "./robot-ops";
// Arm/disarm sequencing: the two robot-reported fields (`armed`, `activation`) disagree in
// TIME, and rendering that raw is a safety-relevant lie about live torque. Shared by the 2D
// ArmControl and the in-VR motors panel so they can never disagree.
export * from "./armPhase";
// VR ready-wrist offset (client-side ergonomic preference, not a robot pose).
export * from "./vr-ready";
// Z-lift (rail) telemetry reading — pure, shared by the 2D gauge and the 3D robot model.
export * from "./rail";
// Pure-math L-series forward kinematics (gripper position in mm) — no three.js.
export * from "./fk";
// The signaling transport contract (bring your own, or use @nori/sdk/supabase).
export * from "./signaling";
// The nori-protocol version this SDK targets + the compat policy.
export * from "./version";
