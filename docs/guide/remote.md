# Teleoperation

Driving the robot from the app's **Remote** page: video on screen, keyboard (or leader arm, or VR)
in your hands, robot anywhere with a network.

## Connect

Connect from **Home** or from the Remote page's header with **Connect**. You need to be signed in
with a [paired](/a3/getting-started#install-the-app-and-pair-your-robot) robot. If Connect is greyed
out, hover it for the reason ("Pair a robot first", "Nori is still starting up").

The connection is shared by the whole app, so it stays up when you move between pages. The chip in
the nav bar shows **connected** or **not connected**, and a battery chip appears while connected.

**Session settings** (under Connect) hold the STUN server and **force relay (TURN-only)**. You
shouldn't need either; see [when it won't connect](#connection-trouble).

On a phone, the app opens a simpler **Drive** page instead, with hold-to-move buttons.

## Layout

**preferred layout** picks how the page is arranged: **Functional** (the default), **Immersive** or
**Legacy**. Change it while disconnected. The video panel can switch between the live cameras and
a 3D view of the robot; when the robot has several cameras, a picker shows all of them or just one,
and a fullscreen button appears while connected.

## Arm, drive, stop

1. Choose how you'll drive: **Keyboard**, **Leader arm** or **VR**.
2. Press **arm** to power the arms, which will take a few seconds. Until you do, commands don't move them.
3. Drive. **e-stop** (or Space) stops everything. This is a software e-stop that holds torque. It will read **latched — reset** until you clear
   it from the app or face.

## Keyboard controls

Click the video first so the page has keyboard focus. The legend on the page is the source of
truth; the defaults are:

| Keys                                                 | Action                                          |
| ---------------------------------------------------- | ----------------------------------------------- |
| `I` / `K`                                            | Base forward / reverse                          |
| `J` / `L`                                            | Base turn left / right                          |
| `U` / `O`                                            | Lift                                            |
| `Q`/`E`, `W`/`S`, `A`/`D`, `Z`/`X`, `R`/`F`, `T`/`G` | Move the selected arm (keys depend on the mode) |
| `Y` / `H`                                            | Arm up / down (A3)                              |
| `M`                                                  | Switch arm mode                                 |
| `Enter`                                              | Switch arm (left / right)                       |
| `Space`                                              | E-STOP                                          |
| `P`                                                  | Reset latch                                     |
| `C`                                                  | Reset                                           |

There are two arm modes: **per-motor** drives each joint directly, and **cartesian** (on the L2,
**cylindrical**) moves the gripper through space. The sensitivity slider sets the speed.

**Leader arm** mode follows your leader arms once you press **Engage**; `W`/`A`/`S`/`D` drives the
base meanwhile. **VR** mode starts a headset session; see [VR](#vr).

## Commands

Three commands, always available:

| Command             | Effect                                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Software E-STOP** | Trips the software latch immediately. Motion blocked; torque **stays engaged**, because dropping a raised arm is worse than holding it. Never rate-limited. This is separate from the physical E-stop, which cuts motor power. |
| **Reset latch**     | Clears every latch — E-STOP, stall, and the over-temp / over-current motor cuts — and re-engages torque on any joint that was cut. The only thing that clears a latch.                                                         |
| **Reset**           | Returns the arms to their neutral pose. It's a motion command, so it's refused while latched.                                                                                                                                  |

## Also on this page

- **Record training dataset**: recording demonstrations. See [recording data](/guide/video#how-recording-works).
- **Deploy a policy** (beta): run a policy you've installed. See [training](/guide/training#run-a-policy-on-the-robot).
- **Audio**: calls and sound clips. See [audio and calls](/guide/audio).
- **Telemetry** (lift height, grip force, servo temperatures, joints) and **robot logs**.

## Banners you might see

- **"Can't connect right now — an ASPIRE task holds the robot"**: an [Agent](/guide/agent) or
  [Coding](/guide/coding) run has the robot. It frees up when the run ends.
- **"Hardware E-STOP engaged — motion stopped"**: someone pressed the physical E-stop. Twist it to
  release.
- **"Servo over temperature limit"**: a motor is too hot; let it cool. See
  [safety states](/guide/safety-states).
- **"Motion activation blocked"**: the arms couldn't power up; the banner says why (often a joint
  outside its range).

## VR {#vr}

Immersive control from a WebXR headset (Quest). Grip squeezes to move — a clutch — and the
trigger works that arm's gripper.

### Start a VR session

**From the Remote page:** pick **VR** mode, then use the **VR control** card. **Enter VR** starts a
session in this browser (connect to the robot first), and the card also has a link to open the
hosted VR page in a Quest headset. The **motion**, **grip speed** and **wrist** sliders tune how the
arms follow your hands.

**On the headset:** open the hosted VR page in the headset's browser, enter your robot's code (or
use the handoff link below), press **Connect**, press **arm**, then **Enter VR**. A headset session
always starts with the arms disarmed, even if you armed them on your laptop, so arm on the VR page
before you put the headset on.

### The VR page is hosted, not installed

VR runs from a **hosted web page**. There's nothing to install on the
headset: you open a URL in the headset's browser and you're in.

### The handoff link

You don't want to type a URL into a headset. Open the VR page with the robot code already in the
query string:

```
https://lab.norirobotics.com/nori/vr?room=<robot-serial>
```

The `?room=` is a convenience only — it pre-fills the **Robot code** field so nobody has to type a
serial on a VR keyboard. You can also just open the page bare and type the code in.

### Requirements

- **A secure context (HTTPS).** WebXR refuses to start otherwise — this is why "Enter VR" is
  greyed out on a plain-HTTP page.
- **A WebXR-capable browser** on the headset.
- The robot already paired and reachable.

Building your own VR client instead: [SDK: VR](/sdk/vr).

### When VR goes wrong {#vr-trouble}

#### "Enter VR" is disabled / `isSupported()` returns false

**You're not on a secure context.** WebXR refuses to start over plain HTTP from a non-localhost
origin. This is a browser rule, not a Nori one, and there's no flag to talk it out of it.

Serve the page over **HTTPS**. The hosted VR page already is; if you're running one locally, you
need a certificate — see the HTTPS setup notes.

Other candidates, once HTTPS is confirmed:

- The headset's browser doesn't support WebXR.
- No VR-capable device is connected.

#### The headset connects but there's no video

Check the **robot code** first. A mismatch between what the handoff link carries and what the robot
is actually in produces a session that looks connected and carries no media.

Then: [Remote → when it won't connect](/guide/remote#connection-trouble) — everything there applies
equally to VR, because VR is just another SDK client.

#### The handoff link doesn't work

`?room=` only pre-fills the **Robot code** field. If it didn't survive whatever you sent it
through, type the serial into the field by hand — nothing else is lost.

If the page connects but the robot never appears, the account you're signed in as probably isn't
the one the robot is paired to. Check the Pairing page in the app.

<!-- TODO-DOCS (hidden from the live site; uncomment to restore)
::: info 🚧 To write
- Getting a link onto a Quest without typing it (the actual recommended flow).
- The on-device acceptance checklist: what a working session looks like step by step.
:::
-->

#### Controls feel wrong

**Grip** is squeeze-to-move — it's a **clutch**, so the arm only follows while you're squeezing.
People who expect continuous tracking read this as "the arm keeps stopping."

**Trigger** is that arm's gripper.

Full map: `DEFAULT_BINDINGS`. See [SDK: VR](/sdk/vr).

#### An arm stops mid-motion in VR

If **one joint** stopped and the rest still work, that's a **stall** and it's working as designed —
jog it away from whatever it's pushing against. [Safety states](/guide/safety-states).

## When a joint stops but everything else keeps working

That's a **stall**, and it's working as designed. When a joint is pushed against something, the
robot cuts torque **on that joint only** — everything else keeps running. Jog the stalled joint
_away_ from the obstruction and it self-clears.

A stall is deliberately not a global safety stop. See [safety states](/guide/safety-states).

## When it won't connect {#connection-trouble}

### Stuck at `connecting`, never reaches `connected`

**This is the most common failure, and it is almost never your code.**

The connection is WebRTC. On a normal home or office network, both peers discover their public
addresses via STUN and connect **directly**. On a strict network they can't, and ICE never
completes — so the session sits at `connecting` forever.

Networks that do this: corporate and university firewalls, hotel and co-working Wi-Fi, CGNAT
mobile carriers, and VPNs.

**The fix is a TURN relay**, and in the Nori app you already have one: the backend **mints
short-lived relay credentials at every connect** for a signed-in operator, automatically. If
you're signed in and still stuck at `connecting`, check the session log for a
`TURN: mint failed…` line — that means the fetch didn't land and the session fell back to STUN
only.

Building your own client? Fetch the same credentials yourself
(`GET /api/v1/turn/credentials` with your account's JWT) and pass them into `RemoteTeleop`.

::: warning An old static TURN credential no longer works
The relay moved to a shared-secret scheme where credentials are time-bound. If you're still
passing a fixed username/password we sent you months ago, it will be **rejected** — and a
rejected relay looks exactly like no relay. Fetch fresh credentials instead.
:::

To confirm that's what you're looking at before asking:

- Does it connect when you're on the **same LAN** as the robot? If yes, it's the network path, not
  the robot.
- Does it connect from a **phone hotspot** instead of the office Wi-Fi? Same conclusion.

Details: [SDK: Connectivity](/sdk/connectivity).

### Connected, but no video

Work through these in order:

**Room mismatch.** The client and the robot must be in the same room. A typo here produces a
connection that looks healthy but carries no media, because you're not actually talking to the
robot.

**The encoder is paused.** `pauseVideo()` makes the robot stop encoding entirely — deliberately,
to save power. If something in your app paused it and never resumed, there is nothing on the wire.
Call `resumeVideo()`.

**No video element attached.** `setVideoEl(null)` detaches the sink. The robot is still sending;
nothing is rendering it.

**Black or freezing on a weak network (hotspots).** Check `TelemetryView.videoNet` (the **net**
chip in the app): `degraded`/`bad` means the link is dropping packets and the SDK's adaptive
bitrate loop is actively cutting the robot's encoder rate to keep frames flowing — expect a
softer picture, not a black one. If the feed is black _and_ `videoNet` shows heavy loss that
never recovers, the link can't sustain even the ~150 kbps floor; move either end to a better
network or a TURN relay path.

### The picture is low-res and choppy

That's expected, not a fault — it's the robot's power budget, and the reasons are on the
[Cameras](/a3/packages/sensors#video-quality) section.

### A camera disappears mid-session

That's usually **power**, not video. See [Brownouts and throttling](/guide/l2#brownouts).
