import {
  DEFAULT_IPHONE_CONTROL_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  McpServerName,
  ProjectId,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildIphoneControlMcpServer,
  listAgentTools,
  resolveAgentTools,
} from "./resolveAgentTools.ts";

const projectId = ProjectId.make("project-a");
const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");

const skill = (name: string, enabled = true) => ({ name, path: `/skills/${name}`, enabled });
const provider = (
  instanceId: ProviderInstanceId,
  skills: ReturnType<typeof skill>[],
): ServerProvider => ({ instanceId, skills }) as unknown as ServerProvider;

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: {
    github: {
      enabled: false,
      transport: { type: "http", url: "https://api.example.com/mcp", headers: [] },
    },
    docs: {
      enabled: true,
      transport: { type: "stdio", command: "node", args: ["docs.mjs"], env: [] },
    },
  },
  disabledSkills: ["grill-me"],
  projectSettingsOverrides: {
    [projectId]: {
      mcpServers: {
        tracker: {
          enabled: true,
          transport: { type: "stdio", command: "tracker-mcp", args: [], env: [] },
        },
      },
    },
  },
} satisfies ServerSettings;

describe("listAgentTools", () => {
  it("shows the thread's switches next to what settings give", () => {
    const overrides = { mcpServers: { github: true, docs: false }, skills: { "grill-me": true } };
    const listed = listAgentTools({
      settings,
      projectId,
      overrides,
      providers: [
        provider(claude, [skill("grill-me"), skill("Review"), skill("off-in-provider", false)]),
        provider(codex, [skill("review")]),
      ],
    });

    expect(listed.mcpServers).toEqual([
      {
        name: "docs",
        summary: "node docs.mjs",
        definedBy: "settings",
        settingsEnabled: true,
        enabled: false,
      },
      {
        name: "github",
        summary: "https://api.example.com/mcp",
        definedBy: "settings",
        settingsEnabled: false,
        enabled: true,
      },
      {
        name: "tracker",
        summary: "tracker-mcp",
        definedBy: "project",
        settingsEnabled: true,
        enabled: true,
      },
    ]);
    // Skills are one row per name across providers; one a provider turned off is not offered.
    expect(listed.skills).toEqual([
      { name: "grill-me", providers: [claude], settingsEnabled: false, enabled: true },
      { name: "Review", providers: [claude, codex], settingsEnabled: true, enabled: true },
    ]);
    // Sessions get the same answer the list shows.
    expect(
      resolveAgentTools(settings, projectId, overrides).servers.map((server) => server.name),
    ).toEqual(["github", "tracker"]);
  });

  it("injects the built-in iphone-control MCP server when opt-in settings are enabled", () => {
    const local = buildIphoneControlMcpServer({
      ...DEFAULT_IPHONE_CONTROL_SETTINGS,
      enabled: true,
      binaryPath: "/usr/local/bin/iphone-control",
      socketPath: "/tmp/ctl.sock",
      devTools: true,
    });
    expect(local).toEqual({
      name: McpServerName.make("iphone-control"),
      transport: {
        type: "stdio",
        command: "/usr/local/bin/iphone-control",
        args: ["mcp"],
        env: [
          { name: "IPHONE_CONTROL_SOCKET", value: "/tmp/ctl.sock", sensitive: false },
          { name: "IPHONE_CONTROL_DEV_TOOLS", value: "1", sensitive: false },
        ],
      },
    });

    const remote = buildIphoneControlMcpServer({
      ...DEFAULT_IPHONE_CONTROL_SETTINGS,
      enabled: true,
      connectionMode: "remote",
      viewerUrl: "https://<iphone-host>:8200",
      viewerToken: "sample-token-placeholder",
    });
    expect(remote?.transport).toEqual({
      type: "stdio",
      command: "iphone-control",
      args: ["mcp", "--url", "https://<iphone-host>:8200"],
      env: [
        {
          name: "IPHONE_CONTROL_VIEWER_TOKEN",
          value: "sample-token-placeholder",
          sensitive: true,
        },
      ],
    });

    const enabledSettings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      iphoneControl: {
        ...DEFAULT_IPHONE_CONTROL_SETTINGS,
        enabled: true,
      },
    };
    expect(resolveAgentTools(enabledSettings, null).servers.map((server) => server.name)).toEqual([
      "iphone-control",
    ]);
    expect(
      resolveAgentTools(enabledSettings, null, {
        mcpServers: { [McpServerName.make("iphone-control")]: false },
      }).servers,
    ).toEqual([]);
  });
});
