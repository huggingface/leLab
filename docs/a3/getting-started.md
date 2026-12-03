# Getting started with your A3

Everything a new A3 owner needs, from unboxing to the first drive.

## What's in the box

The A3 robot, with its serial number and pair code.

Lithium ion batteries have to be delivered separately, in alignment with laws surrounding battery transportation. Your robot charger will be in the same box as the battery.


## Unpacking and first power-on

**Remove from the box:** Carefully cut down the sides of the box and remove the foam and other protective material, The arms will be especially wrapped in a folded position for protection during transport. Do not twist any part with great force.  

When ready, lift the robot from its foam seat. It is safetst to grasp the robot with the handle on its back, and the frame below its base. 

**Connect the battery:** Unscrew the back panel on the base and gently remove it (you may need to use fingernails or a small wedge tool to prise it up and out). The battery should sit in the compartment inside. Find the grey inline connector, and connect the black and red wires coming out from the battery into the two openings, making sure to align the red battery wire with the red connection wire, and the same with the black. Connect the two wires one at a time to avoid them coming into contact with each other. Flip down the orange flaps on the grey connectors to secure the wires. Replace the flap when complete.

**Power on the robot** with the switch on the back. Expect the screen to light up after a short pause. Booting up will take up to 30s, at the end of which your Nori's eyes will show up.


## Connect the robot to Wi-Fi

Before anything else, make sure you connect to Wifi: find it by tapping on Nori's face, navigating to Settings, Wifi, then wait as local networks are discovered. Select your one and enter the password.

If you are operating from a restrictive network that requires devices to be registered, you can find the robot's MAC address also in the Wifi panel. 

If you encounter any difficulties in connecting to a particular public Wifi configuration, please contact support describing your specific situation. In the meantime, a reliable unblocking method is to use a mobile phone hotspot. 


## Install the app and pair your robot

Install the [desktop app](/guide/install), and sign up/in. Pair the robot with your account using your pair code. You may also give your robot a nickname on this page.


## Your first drive

1. Connect to your Nori on the landing page (Nori logo) or anywhere on the Remote Operation, Coding or Agent pages (connection persists within the app).
2. It may take a few seconds to connect. Once you see the connection light up green, check telemetry: you will see stats from the robot, its safety, your connection, and more. Remember to take off any camera covers that your Nori may have been shipped with.
3. Drive it: the keyboard control panel is the easiest way to get started. Make sure you're focused on the page, press ARM, which will take a few moments as the robot's arms are torqued. Then use the keyboard commands to drive the robot. Tweak sensitivity at any time to moderate the speed.
4. To stop, just disconnect at any time. After disconnecting for a while, Nori's arms will go limp to protect the motors.

More on driving remotely in [remote teleoperation](/guide/remote).

If it fails to connect, or if the session sits at `connecting` and never reaches
`connected`. That's almost always the network — see
[Connection troubleshooting](/guide/remote#connection-trouble).

## Voice Agent
The primary way to interact with your robot, outside of the app, will be to speak to its voice agent. Wake it with "Hey Nori". A small chime will sound to indicate the robot has detected the wake word and started listening. **Nori does not record anything until this wake word has been said, and afterwards will only temporarily store transcripts of your conversation to help execute actions.** 

You can afterwards speak to the robot to have it to any basic available action. See more of what capabilities currently exist on the [voice agent page](/a3/packages/interaction-and-connectivity#nori_agent).

## Mapping and Navigation

To get started with navigation, wake with "Hey Nori" and ask to map your area. Try to clear your space of clutter to make mapping easier. If you have stairs or other drop-offs in your space, ensure you ask for the careful/slow version of mapping. If your space does not have these and is clear besides furniture, you can ask for the fast mapping. Nori will then drive on its own for several minutes, depending on the size of your space.

While mapping, you can ask Nori to save a waypoint where it currently is, e.g. "Hey Nori, remember this spot as the kitchen." 

Once finished mapping, your robot will return to its origin point, where it began.

You can now ask Nori to go to any previously saved location. 

Read more about the nuances of [mapping](/a3/packages/navigation-and-mapping#nori_explore) and [creating waypoints](/a3/packages/navigation-and-mapping#nori_navigation).


## Safety basics

Read this before you move the arms.

The robot has two different kinds of E-stop:

- The **physical E-stop** (the red button at the back) cuts electrical power to the motors only. The robot's computer and other non-motor systems stay powered. A raised arm can go limp and fall when motor power is removed. Restore motor power by twisting the button.
- The **software E-stop**, available in the app, on Nori's face, or through `teleop.command("estop")`, stops motion and latches, but leaves motor torque engaged (raised arms will not go limp).

In contrast, the **master switch** controls power to the entire robot.

Clearing a software E-stop is deliberate and can be done via: `reset_latch` or clearing from the robot face. Releasing the physical E-stop is required to restore motor power; a software command cannot restore power that the physical E-stop has cut.

**The robot can also latch itself.** A servo that gets too hot, or a joint that pulls too much current for too long, has its torque cut and latched off to save the motor.
That joint goes **limp**, so a raised arm can drop. Read `latch_reason` to tell the cases apart before you reset.

Full behavior in [the safety contract](/sdk/safety) and [safety states](/guide/safety-states).


## Understanding the face

Nori's face is an easy way to see and diagnose errors:

- The top right indicator dot has several states: white for ready, red for a motor control error, and green for connected. Tap on the dot at any time to see a text reminder.
- Nori's face, beyond having interactive expressions, will also change to indicate errors such as high temperature warning, or weak network signal.

The settings dashboard also exposes useful controls:

- Wifi setup and picking nicknames (as covered above)
- Full LAN access for developers
- Default allow mic on / auto-accept calls from operator
- Arm recalibration, which is needed only if you swapped out a motor and need to resweep joints. Read more [here](/guide/l2#leader-arms).


## Charging and battery

The A3's battery life depends on what you use it for, and how frequently. Generally, charge once a day with the charger that came with the battery, and turn off the robot when you are not using it. The charging port is the little circular one on the back of the base.

## Keeping your robot up to date

Software updates are released periodically. You can check for these at any time from the Settings on the robot face. When you do decide to update, ensure there is no operator session open on the robot, and no task currently being done. Then, press the update button and wait for up to 10 minutes as everything is downloaded and rebuilt. 

A software update may fail if your robot has physical problems, for example a broken motor or missing camera. Please see [troubleshooting](/guide/broken) if you are stuck.

## Next steps

- [Hardware specs](/guide/a3)
- [Software specs](/a3/packages/)
- [SDK quick start](/sdk/quickstart)
- [Troubleshooting](/guide/broken)
- [Getting help](/guide/getting-help)
