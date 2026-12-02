// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Calibration from "./Calibration";

const mocks = vi.hoisted(() => ({ fetcher: vi.fn(), navigate: vi.fn(), toast: vi.fn() }));

vi.mock("@/contexts/ApiContext", () => ({
  useApi: () => ({ baseUrl: "http://test", fetchWithHeaders: mocks.fetcher }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("react-router-dom", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ state: { robot_name: "so101" }, key: "test" }),
}));
vi.mock("@/components/recording/CameraConfiguration", () => ({ default: () => null }));
vi.mock("@/components/ui/PortDetectionModal", () => ({ default: () => null }));
vi.mock("@/components/ui/collapsible", () => ({
  Collapsible: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CollapsibleTrigger: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
  CollapsibleContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    disabled?: boolean;
    children: React.ReactNode;
  }) => (
    <select
      value={value ?? ""}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="" />
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

type Robot = {
  name: string;
  leader_port: string;
  follower_port: string;
  leader_config: string;
  follower_config: string;
  cameras: [];
  is_clean: boolean;
};

const scenario: { robot: Robot; configs: { filename: string }[] } = {
  robot: {
    name: "so101",
    leader_port: "",
    follower_port: "",
    leader_config: "",
    follower_config: "",
    cameras: [],
    is_clean: false,
  },
  configs: [],
};

let root: Root;
let container: HTMLDivElement;

const buttons = () => Array.from(container.querySelectorAll("button"));
const fileSelect = () =>
  Array.from(container.querySelectorAll("select")).find((select) =>
    Array.from(select.options).some((option) => option.value.endsWith(".json"))
  );

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  scenario.robot = {
    name: "so101",
    leader_port: "",
    follower_port: "",
    leader_config: "",
    follower_config: "",
    cameras: [],
    is_clean: false,
  };
  scenario.configs = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mocks.fetcher.mockReset();
  mocks.navigate.mockReset();
  mocks.toast.mockReset();
  mocks.fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/robots/so101") && init?.method === "POST") {
      scenario.robot = { ...scenario.robot, ...JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ robot: scenario.robot }), { status: 200 });
    }
    if (url.endsWith("/robots/so101")) {
      return new Response(JSON.stringify({ robot: scenario.robot }), { status: 200 });
    }
    if (url.includes("/calibration-configs/")) {
      return new Response(JSON.stringify({ success: true, configs: scenario.configs }), { status: 200 });
    }
    return new Response(JSON.stringify({ calibration_active: false, status: "idle" }), { status: 200 });
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderPage() {
  await act(async () => {
    root.render(<Calibration />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test("one existing file is a dropdown that links it without a port", async () => {
  scenario.configs = [{ filename: "my_awesome_leader_arm.json" }];
  await renderPage();

  expect(container.textContent).toContain("A USB port is not included in the calibration file");
  const select = fileSelect() as HTMLSelectElement;
  expect(select).toBeTruthy();
  expect(select.disabled).toBe(false);

  await act(async () => {
    select.value = "my_awesome_leader_arm.json";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const post = mocks.fetcher.mock.calls.find(
    ([url, init]) => String(url).endsWith("/robots/so101") && init?.method === "POST"
  );
  expect(JSON.parse(String(post![1].body))).toEqual({ leader_config: "my_awesome_leader_arm.json" });
  expect(container.textContent).toContain("Completed");
});

test("several existing files use the same dropdown", async () => {
  scenario.configs = [
    { filename: "my_awesome_leader_arm.json" },
    { filename: "other_leader.json" },
  ];
  await renderPage();

  const select = fileSelect();
  expect(select).toBeTruthy();
  await act(async () => {
    select!.value = "other_leader.json";
    select!.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const post = mocks.fetcher.mock.calls.find(
    ([url, init]) => String(url).endsWith("/robots/so101") && init?.method === "POST"
  );
  expect(JSON.parse(String(post![1].body))).toEqual({ leader_config: "other_leader.json" });
});

test("an arm already linked to its file shows that file and Completed", async () => {
  scenario.robot.leader_config = "my_awesome_leader_arm.json";
  scenario.robot.follower_config = "follower.json";
  scenario.configs = [{ filename: "my_awesome_leader_arm.json" }];
  await renderPage();

  expect(fileSelect()?.value).toBe("my_awesome_leader_arm.json");
  const start = buttons().find((button) => button.textContent?.includes("Start Calibration")) as HTMLButtonElement;
  expect(start.disabled).toBe(true);
  expect(start.getAttribute("aria-hidden")).toBe("true");
  expect(container.textContent).toContain("Completed");
  expect(container.textContent).toContain("A USB port is not included in the calibration file");
});
