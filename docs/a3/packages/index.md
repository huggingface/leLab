# A3 software specs

The A3's on-robot software, grouped by area. Each entry links to its section.

## [System](/a3/packages/system-and-bringup)

| Section                                                               | What it covers                                                                         |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Bringup](/a3/packages/system-and-bringup#nori_bringup)               | Launch entry points for the robot and for remote operators.                            |
| [Robot description](/a3/packages/system-and-bringup#nori_description) | The A3 model, as understood for the ros2 control.                                      |
| [Interfaces](/a3/packages/system-and-bringup#nori_interfaces)         | Message and service definitions shared across the A3's nodes.                          |
| [Calibration](/a3/packages/system-and-bringup#nori_calibration)       | Calibration records for the arms, lift and cameras, and the camera calibration worker. |

## [Motion](/a3/packages/motion-and-control)

| Section                                                               | What it covers                                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [Teleop arbiter](/a3/packages/motion-and-control#nori_teleop_arbiter) | Decides which client controls the arms and recovers the motion stack from faults. |
| [Servo driver](/a3/packages/motion-and-control#nori_feetech_hardware) | The ros2_control driver for the A3's Feetech servo buses.                         |
| [Lift and Microcontroller](/a3/packages/motion-and-control#nori_pico) |                                                                                   |

## [Navigation](/a3/packages/navigation-and-mapping)

| Section                                                                     | What it covers                                                                                        |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [Exploration and mapping](/a3/packages/navigation-and-mapping#nori_explore) | Autonomous exploration that builds a 2D map of a new space. This may be started from the voice agent. |
| [Navigation](/a3/packages/navigation-and-mapping#nori_navigation)           | Named-waypoint navigation on a saved map. This may be started from the voice agent.                   |

## [Sensors](/a3/packages/sensors)

| Section                                                       | What it covers                                          |
| ------------------------------------------------------------- | ------------------------------------------------------- |
| [Cameras](/a3/packages/sensors#nori_cameras)                  | The A3's four cameras: front, overhead and both wrists. |
| [Camera Calibration](/a3/packages/sensors#camera-calibration) |                                                         |
| [ReSpeaker](/a3/packages/sensors#nori_respeaker)              | Microphone capture and speaker playback.                |

## [Interaction](/a3/packages/interaction-and-connectivity)

| Section                                                                  | What it covers                                                              |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [Voice agent](/a3/packages/interaction-and-connectivity#nori_agent)      | The voice agent: wake word, conversation, and the robot tasks it can start. |
| [Face display](/a3/packages/interaction-and-connectivity#nori_face_lvgl) | Skins                                                                       |
| [Face settings](/a3/packages/interaction-and-connectivity#face-settings) |                                                                             |

## [Data and learning](/a3/packages/data-and-learning)

| Section                                                          | What it covers                                                              |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [Dataset recording](/a3/packages/data-and-learning#nori_dataset) | Records episodes for imitation learning and uploads them in the background. |
