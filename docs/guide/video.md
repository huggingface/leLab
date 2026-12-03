# Recording data

Record demonstrations on your robot, upload them, and turn them into training data. The copy you
train on is made at full quality **on the robot**, unlike the lower quality live video feed while
driving ([what that feed is](/a3/packages/sensors#video-quality)).

## How recording works {#how-recording-works}

Record demonstrations from the **Record training dataset** card on the Remote page while
connected (in the Functional and Immersive layouts it's in the **record dataset** drawer):

1. Type the task and press **Start session**. Turn on **Enforce stereo view** first if you want
   [stereo capture](#stereo-capture-front-overhead).
2. Press **Start episode** and drive the demonstration. You can name each take.
3. Pick the outcome (**Success** or **Failure**) and press **Stop episode**.
4. **Keep this episode?** shows a preview: press **Keep** or **Reject**.
5. Repeat for more episodes, then press **Finish session**.

Disconnecting with a session still open asks whether to **End session and disconnect** or go back.
Calls are disabled while you're recording. [Agent](/guide/agent) runs can also be recorded, with
the **record episode** setting.

The copy you train on is made **on the robot**: full-resolution frames from `left_wrist`,
`right_wrist`, and `overhead`, plus joint state and actions at 50 Hz. The `front` camera is
primarily your driving view and stays out of the standard training copy — the stereo capture
option below is the exception. The preview you watch while recording is just the [live feed](/a3/packages/sensors#video-quality) — it
often drops bitrate to spare the robot's compute, and that never affects the training copy.
Rejecting an episode deletes the robot's copy too, before it can upload.

### Stereo capture (front + overhead)

The front and overhead cameras can record as a **stereo pair**. Flip **Enforce stereo view** on
the recording card before starting a session — it's session-scoped, fixed once the session opens.
The robot then holds both cameras to one matched frame rate so frames pair 1:1, and the card shows
**"stereo enforced"**, reported by the robot itself — a robot that doesn't support it shows
nothing rather than a false promise.

There is no hardware shutter sync: both streams carry per-frame timestamps, and pairing happens at
assembly with a worst-case misalignment of half a frame period. Each episode stores the measured
extrinsics between the two cameras, and the published
[robot description](/guide/a3#try-it-in-simulation) carries their precise mounting orientation —
together, everything needed to reconstruct the stereo geometry.

### Upload

Upload begins after you **finish the session and disconnect**: the robot ships the session as one
bundle the next time it's powered and idle, showing an indicator on its kiosk for the duration.
The recording then appears under **Robot recordings** in My Stuff on the app. Only once it's safely in your cloud,
will the robot robot delete its local copy to reclaim space. If the robot loses power mid-upload, it will resume next time it wakes.

From there: [assemble recordings into a dataset and train a policy](/guide/training).
