# Coding

The **Coding** page lets you run your robot with code: describe what you want, have AI write the
program, edit it, and run it, all in one place.

<!-- TODO-DOCS (hidden from the live site; uncomment to restore)
::: info 🚧 To write
A short worked example (prompt → generated code → run), with a screenshot.
:::
-->

## Generate code

1. Write what you want under **prompt** ("wave the right arm three times", "pick up the cup in front
   of you").
2. Optionally tick **attach camera view** to send the AI a camera frame. The page shows a thumbnail
   of exactly what was sent.
3. Press **Generate**. The code streams into the editor. If it comes back with a syntax error, the
   page asks for a fix once by itself.

Generation uses your prompt, the code already in the editor and the arm's current position. In
Python with the primitives library, it also draws on your robot's learned notes, the same memory
the [Agent](/guide/agent) page builds up.

You can edit the code before you run it.

## Run it

Pick a language in the editor:

- **TypeScript** runs in the app, over your live connection. Connect to the robot first.
- **Python** runs either in **sim** (a simulated robot, nothing moves) or on the **robot**. On the
  robot it runs as a task, the same way the Agent page does, with a two-minute limit. It takes over
  the robot's session and closes the app's own connection while it runs.

Press **Run**. Output and errors appear under **run output**. **Stop** ends the run; **E-STOP**
stops the robot and latches its E-stop (see [safety states](/guide/safety-states)).

While a task or policy holds the robot, the page shows that the robot is held and is video-only
until the run ends.

<!-- TODO-DOCS (hidden from the live site; uncomment to restore)
::: info 🚧 To write
- The primitives library vs `nori_sdk`, and when to use each.
- **provide perception** (a simulated test scene) and the camera-layout field.
- Running generated code outside the app, with the [Python SDK](/sdk/python).
:::
-->
