# Developer mode

::: warning In progress page
Information below is subject to change. If you have questions, [get in touch](/guide/getting-help).
:::

For developers and researchers who want to run their own low-latency control loops right next to motor control, set up their own specific training pipelines, or generally work close to the hardware, this posture provides full SSH, open LAN access, and low-level control, with nothing traversing Nori's backend.

## Overview

**Every robot ships as a default product. Going to dev mode is a destructive transition you choose on your own unit.**
You may try the normal product first, then convert. (A small number of units [ship already in dev posture](#shipped-as-dev))

**The transition is one-way and permanent.** The process wipes the unit's identity and credentials, removing it from Nori's servers. There is no field path back (you will have to request us to mail you a new SD card). 

After the transition you own the box entirely: obtain SSH access with your own key (you add it at handover, password auth then turns off, your private key never reaches Nori), and you gain an open ROS 2 graph on your LAN. 

**You can write programs for your Nori, including using the SDK, without transitioning to dev mode.** If you are uncertain if this mode is right for you, feel free to contact support to discuss.

## Converting to Developer Posture

You can find the field for conversion on the robot face, within settings under "Developer Mode." Upon pressing "Convert," a list of warnings will be displayed. Acknowledge these and continue. The conversion may take a few minutes.

LAN-access is the only way to reach the robot afterwards, so ensure you are on a network which allows device-to-device connection. 

A temporary password and the robot's IP address will be displayed to you. Make sure you record these down before dismissing the message.

You will be able to access the robot right away via SSH. If you want the open ROS graph, you must restart the robot first.


## What you get to code against

- **The ros2_control graph at 50 Hz** — `/joint_states`, `JointJog` servo topics, the trajectory
  controllers, `/cmd_vel/*` through `twist_mux`, `/imu/data`, `/battery_state`, `/scan`, and
  camera topics.
- **The teleop arbiter, as an optional authority layer.** On a trusted LAN you may publish
  straight to the controllers and skip it. Both patterns will be documented.
- **A direct serial SDK** for the servo bus, with no ROS in the loop — the lowest-latency path.
  It bypasses the arbiter, the thermal monitor, and the supervisor, so it ships with an explicit
  **"you own safety here"** boundary.
- **A clean layer split.** A platform underlay (robot description, hardware plugins, controller
  config, safety and bringup) is managed by Nori as prebuilt, signed platform releases —
  notify-don't-apply, so nothing updates under you. Your code lives in an application overlay
  that sources it and is never touched by an update. Platform bringup comes up
  active-but-disarmed so your overlay connects to a live graph; taking bringup over entirely
  will be documented too.
- At this time, developer mode over the air updates are not supported. But we plan to support stable software releases in the near future. You will not be left with an unmaintained box.

## What remains

The robot runs the same software as before. These keep running, and start on
every boot:

- **The motion stack**: arms, base and lift through `ros2_control`, the teleop arbiter and the supervisor. Arms are released until something arms them.
- **The face and its settings panel**, including Wi-Fi setup and lift controls.
- **Cameras, navigation and the episode recorder.** Recordings stay on the robot.
- **The voice assistant**, on your own OpenAI key. Put it in `/etc/nori/agent.env` and run
  `sudo systemctl restart nori-agent`; usage is billed to your OpenAI account. Until you add a key it stays silent.
- **The remote video and teleoperation gateway is installed but switched off.** You can point it at your own signalling service and turn it on.

Three gates protect the hardware from your own code, whatever you change:

- the **servo-resident 60 °C over-temperature cutoff**, enforced inside the servo itself.
- the **driver-level whole-bus thermal lockout**.
- the **torque and command watchdogs**.

The first holds even if you bypass ROS and drive the servos over serial; the other two live in the
`ros2_control` driver.

## What will be lost

- **The Nori app.** The robot is unpaired from your account and its Nori identity is deleted, so app control, remote teleoperation and live video through Nori stop working. You may still clone the app from our public repo and run it locally if you would like to use our teleoperation features.
- **Nori cloud features**: robot intelligence tasks, and uploading recordings and logs. Nothing on the unit sends media or telemetry to Nori's servers.
- **Software updates from Nori.** Developer units have no automatic updates for now.
- **Nori's standing access.** Nori's SSH keys and credentials are removed and the robot leaves
  Nori's network until you open a support session (below).


## Trust boundary

On a developer unit, **your network is the trust boundary.**

- **The ROS 2 graph is open and unauthenticated.** After a restart, any computer on the same
  network and `ROS_DOMAIN_ID` can read every topic, including cameras and microphone, and send
  every command, including arm and base motion. The arbiter decides between clients but does not
  check who they are.
- **SSH starts with password login on.** Add your own key, then run `sudo nori-ssh-lockdown` to
  turn passwords off (it refuses if no key is set, so you can't lock yourself out).
- **Keep the robot on a network you control**, not a shared office or guest network: anyone who
  can reach it there can drive it.

## Support after the transition

Tailscale stays installed but **switched off**, and
while it is off Nori cannot reach the robot at all. Support is a session that **you start and you
end**:

**Start.** Run this on the robot (over SSH or at its console):

```bash
sudo tailscale up
```

**During.** Nori's support team can reach the robot and open a shell on it, and nobody else on
Nori's network can. Check whether a session is open with `tailscale status`.

**End.**

```bash
sudo tailscale down
```

That closes the session; nothing on Nori's side can reopen it. For a stronger break,
`sudo tailscale logout` removes the robot from Nori's network entirely, and you can uninstall
Tailscale altogether since you own root. After a logout, a later support session needs a
one-time key from Nori.

Nori cannot convert the unit back from a support session. Returning it to a standard Nori robot
means sending it back (or receiving a new SD card).

Privacy-strict customers can skip this entirely: keep the unit on your own network or VPN and
invite us in per incident.

## If your unit shipped as dev {#shipped-as-dev}

Some special units ship already in developer posture, never paired to a Nori account, and have no transition. The first
login uses a one-time password instead of a key handover. Nothing on the unit connects to an
external backend.

1. **Power on.** The face display and settings panel come up, and the motion stack and cameras
   start automatically after a short delay — you'll see battery status and can adjust the lift from the face once that happens.

2. **Get it on your network.** join your Wi-Fi network from the
   on-screen settings panel.

3. **Find it.** By hostname which is your serial number — `nori-model-number.local`, shown on the box — or by its IP from your router.

4. **First login.** SSH in with the one-time password included with your unit. The `dev` account
   has sudo.

   ```bash
   # example:
   ssh dev@nori-a3-0123.local
   ```

5. **Make it yours.** You own this unit — do any of:
   - Add your SSH key (`ssh-copy-id`), then lock down to key-only login:
     `sudo nori-ssh-lockdown` (it won't let you lock yourself out).
   - Or just change the password: `passwd`.
   - Keeping password login on a trusted home network is fine — your call.

6. **Where to go next.** On the unit itself: `~/nori_ws/SETUP.md` (setup, starting and stopping
   the stack) and `~/nori_ws/docs/dev-interface.md` (the full control interface — topics, rates,
   safety).

**License.** The software on the unit is **source-available** under the
[PolyForm Internal Use License 1.0.0](https://polyformproject.org/licenses/internal-use/1.0.0):
you may use and modify it for your own internal work, but not redistribute it.

The rest of the page applies unchanged — in particular the [trust boundary](#trust-boundary)
(keep the robot on a network you control) and [support](#support-after-the-transition), which on
these units too exists only when you open a session.
