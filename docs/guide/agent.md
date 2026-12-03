# Agent

The **Agent** page hands a goal to an AI agent that runs it on your robot: it looks through the
cameras, decides what to do, and moves the arms, lift and base, step by step. These runs are
called **ASPIRE tasks**. The page is in beta.

<!-- TODO-DOCS (hidden from the live site; uncomment to restore)
::: info 🚧 To write
What kinds of goals work well today, with two or three examples, and screenshots of a run.
:::
-->

## Before you start

- **A paired robot.** Without one the page shows "no robot paired", and **Start** is disabled.
- **No connection needed.** A task opens its own session on the robot, and a robot has only one.
  Starting a task closes this app's connection; you can't drive from the Remote page while it runs.
- **A clear workspace.** The agent can move the arms and, if you allow it, the base.

## Run a task

1. Type what you want done in the **goal** box, in plain words ("pick up the red cup and put it in
   the bin").
2. Check the settings. The defaults are a good start. The ones you're most likely to change:
   - **Robot speed** and **time limit**.
   - **Allow base movement**: off keeps the robot where it is.
   - **Table height**, if the agent misjudges the surface.
   - **Record episode**, to keep the run as training data.
   - **Stop if I close this page**.
3. Press **Start**. If the robot's E-stop is latched, the page asks you to **Clear latch and
   start**.

## Watch it work

The status chip moves through queued, starting and running (with a turn count), then finished,
failed or stopped. The **transcript** shows each step as it happens: what the agent was thinking,
each action it took (click one to expand it), the camera frames it looked at, and its verdict at
the end.

## Answer and steer

- If the agent needs something from you, **the agent is asking** appears. Type your reply and press
  **Answer**.
- At any other time, use **tell the agent** and **Send** to add context or correct it ("it's behind
  the box", "use the other hand").
- With **hold for next** set, a finished instruction keeps the robot holding what it has, and you
  can give the **next instruction** and press **Continue**.

## Stop

- **Stop** ends the task. With hold for next set, it's labelled **Release robot**.
- **E-STOP** ends the task and latches the robot's E-stop. Clear it on the robot's face or from the
  app before moving again. See [safety states](/guide/safety-states).

## Robot memory

Each robot keeps notes the agent learns from its runs: facts about the space and lessons from past
attempts. The **learning** panel lists them, and you can **edit**, **retract** or **promote**
entries. The **use facts**, **use learned entries** and **learn from this run** settings control
whether a task reads and adds to them. The [Coding](/guide/coding) page can use the same notes.

<!-- TODO-DOCS (hidden from the live site; uncomment to restore)
::: info 🚧 To write
- What each setting does (model choice, harness, depth and mapping, transcript options), or which
  ones to leave alone.
- What happens when a task fails, and when to retry vs rephrase.
- Starting tasks by voice on an A3 (the voice agent uses the same task system).
:::
-->
