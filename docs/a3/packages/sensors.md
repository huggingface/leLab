# Sensors

The cameras, microphone and speaker.

## Cameras {#nori_cameras}

`nori_cameras` — The A3's four cameras: front, overhead and both wrists.

### What the live video feed is {#video-quality}

**Low resolution and ~15 fps is expected, not a bug.**

The robot sends **one H.264 track** containing **all cameras tiled into a composite grid** —
typically 320×240 per tile at 15 fps. The tiles are the robot's four cameras, identified by
**role**: `left_wrist`, `right_wrist`, `overhead`, and `front` — the same four roles on both the
L2 and the A3 ([where each one sits](/guide/l2#cameras)). There are no per-camera tracks on the
wire. This is
deliberate: the Pi 5 has no hardware H.264 encoder, so every encoded pixel costs robot power, and
one encode is far cheaper than N.

That also means resolution and frame rate are capped by the robot's **power budget**, not by the
protocol or your network.

Two things that are _not_ the lever you want:

- `setVideoQuality("low" | "normal")` changes **bitrate only** — bandwidth, not robot CPU.
- There is no way to request a higher resolution today.

In the SDK, `cameraView(role)` crops a tile out of the composite into its own `MediaStream`, so
you never do quadrant math yourself. Full expectations: [SDK: Video](/sdk/video).

### If the frame rate drops over a long session {#camera-fps-drops}

The reflex is to blame power. On the cameras specifically, **check temperature first.**

A robot that has been streaming several cameras for a while can hit its soft thermal limit and cap
its own clocks — which shows up as steadily falling delivered fps, not as a device disappearing.
`vcgencmd get_throttled` tells the two apart: the thermal bits (`0x8`, `0x80000`) with **no**
undervoltage bit means the fix is **cooling**, not a bigger supply.
[The bit decode](/guide/l2#confirming).

Cameras hand their JPEG frames straight through where they can, skipping a decode/re-encode round
trip on the robot. A camera whose hardware won't do it — or one configured with a rotation — falls
back to decoding and re-encoding, which costs noticeably more CPU per frame.

### If a camera vanishes mid-session {#camera-vanishes}

That is a power symptom, not a video one — the USB rail is running out of current and the device
is re-enumerating. See [Brownouts and throttling](/guide/l2#brownouts).

A camera that is **missing from the start of a session** (or two views swapped) is different: the
saved port→role mapping is stale and the camera needs re-identifying. See
[If some cameras aren't found](/guide/l2#camera-identification).

## Camera Calibration

## ReSpeaker {#nori_respeaker}

`nori_respeaker` — Microphone capture and speaker playback.
