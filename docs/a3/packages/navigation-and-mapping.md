# Navigation

Mapping a space and driving the base around it.

## Exploration and mapping {#nori_explore}

`nori_explore` — Autonomous exploration that builds a 2D map of a new space. This may be started from the voice agent. 

The 2D lidar helps build this map, which thereafter the robot uses to navigate. Because the lidar is elevated around 10 inches (25cm) off the ground, obstacles and drop-offs below this are not detectable by lidar alone. If you are aware of small curbs and stairs within your space, you should use the slow mode.


Two modes:
- Fast mode: only lidar is used, suitable for spaces without curbs or drop-offs
- Slow mode: lidar and overhead camera is used to detect all obstacles and drop-offs with estimated metric depth

If you have stairs in your space, mapping should be supervised to ensure the robot stops safely before any drops.




## Navigation {#nori_navigation}

`nori_navigation` — Named-waypoint navigation on a saved map. This may be started from the voice agent. 

During exploration, and at any other time, the robot can be asked to save a named waypoint of its current location. It will attempt to locate itself on the map, and save the position and orientation of that particular waypoint.

Common failure cases here can be saving a waypoint when too close to an obstacle, where the robot will refuse to save the waypoint for safety considerations. Otherwise, it may fail to find itself on the map, if your environment has changed drastically since the last map. This can be solved by creating a new map, or driving the robot out to a more open area where the map is more identifiable. 

