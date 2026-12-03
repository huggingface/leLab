import { defineConfig } from "vitepress";

// Nori docs. Deployed as its own Vercel project (root directory = `docs/`), separate from
// the app in `frontend/`. That separation is the point: the desktop app freezes
// `frontend/dist` into the Tauri bundle at build time, so anything living in the app is
// only as fresh as the user's installed version. Docs must be fixable without shipping a
// release, so they are never bundled — the app links out to this site instead
// (see `frontend/src/lib/docs.ts`).

function guideSidebar() {
  return [
    {
      // Applies to either robot, so it sits above the per-model sections.
      text: "Start here",
      items: [
        { text: "What is Nori?", link: "/guide/" },
        { text: "Install the desktop app", link: "/guide/install" },
      ],
    },
    {
      // The header itself opens the A3 overview page.
      text: "Nori A3",
      link: "/a3/",
      items: [
        { text: "Getting started", link: "/a3/getting-started" },
        { text: "Hardware specs", link: "/guide/a3" },
        {
          text: "Software specs",
          link: "/a3/packages/",
          collapsed: true,
          items: [
            { text: "System", link: "/a3/packages/system-and-bringup" },
            { text: "Motion", link: "/a3/packages/motion-and-control" },
            { text: "Navigation", link: "/a3/packages/navigation-and-mapping" },
            { text: "Sensors", link: "/a3/packages/sensors" },
            { text: "Interaction", link: "/a3/packages/interaction-and-connectivity" },
            { text: "Data and learning", link: "/a3/packages/data-and-learning" },
            { text: "Developer tools", link: "/a3/packages/developer-tools" },
          ],
        },
        { text: "Developer mode", link: "/a3/developer-mode" },
        { text: "Troubleshooting", link: "/guide/broken" },
      ],
    },
    {
      // The header itself opens the app overview page.
      text: "Nori Lab App",
      link: "/guide/app",
      items: [
        { text: "Teleoperation", link: "/guide/remote" },
        { text: "Agent", link: "/guide/agent" },
        { text: "Coding", link: "/guide/coding" },
        { text: "Recording data", link: "/guide/video" },
        { text: "Training", link: "/guide/training" },
        { text: "Audio and calls", link: "/guide/audio" },
      ],
    },
    {
      // Legacy hardware, one page; the old L2 URLs redirect here (see vercel.json).
      text: "Nori L2",
      collapsed: true,
      items: [{ text: "L2 hardware setup", link: "/guide/l2" }],
    },
    {
      text: "Reference",
      items: [
        { text: "Safety states", link: "/guide/safety-states" },
        { text: "Getting help", link: "/guide/getting-help" },
        { text: "Licenses & attribution", link: "/licenses" },
      ],
    },
  ];
}

export default defineConfig({
  title: "Nori Docs",
  // Model scope is stated in the meta description on purpose. This is the line search engines
  // and LLM crawlers quote when they summarise the site, and without it they happily present
  // L2 hardware steps as "Nori documentation" for whichever robot the reader actually owns.
  description:
    "Documentation and troubleshooting for Nori robots, the Nori desktop app, and the @nori/sdk teleoperation SDK. Hardware setup pages currently cover the Nori L2; full Nori A3 docs are coming soon.",
  lang: "en-US",
  cleanUrls: true,

  // The contributor guide is for people reading the repo, not visitors. It was being built to
  // /README (unlinked, but public and indexed), and it necessarily quotes the "🚧 To write"
  // convention it documents — so it can't be hidden the way the stubs themselves are.
  srcExclude: ["README.md"],

  // A dead link should fail the build, not ship. Docs that lie are worse than missing docs.
  ignoreDeadLinks: false,

  head: [
    ["link", { rel: "icon", href: "/nori-logo.png" }],
    ["meta", { name: "theme-color", content: "#8ab135" }],
  ],

  themeConfig: {
    logo: "/nori-logo.png",

    nav: [
      // The A3 pages live in the guide's sidebar, so Guide stays highlighted on them too.
      { text: "Guide", link: "/guide/", activeMatch: "^/(guide|a3)/" },
      { text: "SDK", link: "/sdk/", activeMatch: "/sdk/" },
      {
        text: "Source",
        items: [
          { text: "nori-sdk (Python) — GitHub", link: "https://github.com/Nori-Robotics/nori-sdk-py" },
          { text: "nori-sdk (Python) — PyPI", link: "https://pypi.org/project/nori-sdk/" },
          { text: "@nori/sdk (TypeScript)", link: "https://github.com/Nori-Robotics/Nori-SDK" },
          { text: "nori-protocol (spec)", link: "https://github.com/Nori-Robotics/Nori-Protocol" },
        ],
      },
    ],

    // One sidebar for the whole guide, served on both /guide/ and /a3/ so a reader never loses
    // the A3 section when they follow a link into a shared page (or the other way round).
    // Organised by robot: the A3 is the large first section with its own setup and fixes, the
    // app pages apply to either model, and the L2 keeps its single legacy page. Pages keep their
    // existing URLs -- the desktop app links straight to /guide/* (frontend/src/lib/docs.ts) --
    // so this is a reorganisation of the table of contents only.
    sidebar: {
      "/guide/": guideSidebar(),
      "/a3/": guideSidebar(),
      "/sdk/": [
        {
          text: "@nori/sdk",
          items: [
            { text: "Overview", link: "/sdk/" },
            { text: "Install", link: "/sdk/install" },
            { text: "Quick start", link: "/sdk/quickstart" },
            { text: "Python client", link: "/sdk/python" },
          ],
        },
        {
          text: "Core concepts",
          items: [
            { text: "Connectivity: LAN, STUN, TURN", link: "/sdk/connectivity" },
            { text: "The handshake", link: "/sdk/handshake" },
            { text: "Driving the robot", link: "/sdk/driving" },
            { text: "Named navigation", link: "/sdk/navigation" },
            { text: "Telemetry", link: "/sdk/telemetry" },
            { text: "The safety contract", link: "/sdk/safety" },
          ],
        },
        {
          text: "Media and sensing",
          items: [
            { text: "Video", link: "/sdk/video" },
            { text: "Audio", link: "/sdk/audio" },
            { text: "LiDAR and IMU", link: "/sdk/sensors" },
            { text: "Perception", link: "/sdk/perception" },
          ],
        },
        {
          text: "Advanced",
          items: [
            { text: "Action completion", link: "/sdk/actions" },
            { text: "VR", link: "/sdk/vr" },
            { text: "Bring your own signaling", link: "/sdk/signaling" },
            { text: "Entry points", link: "/sdk/reference" },
          ],
        },
      ],

    },

    // Ships a client-side index — no external search service, so it keeps working on any host.
    search: { provider: "local" },

    socialLinks: [
      { icon: "github", link: "https://github.com/nori-robotics" },
      { icon: "discord", link: "https://discord.gg/d7gv7E6PZ" },
      { icon: "x", link: "https://x.com/norirobotics" },
    ],

    editLink: {
      pattern: "https://github.com/Nori-Robotics/Nori-Lab/edit/main/docs/:path",
      text: "Edit this page on GitHub",
    },

    footer: {
      message: "Apache-2.0",
      copyright: "Nori Robotics",
    },

    outline: [2, 3],
  },
});
