import {
  type AgentToolsList,
  type AgentToolsMcpServer,
  type AgentToolsSkill,
  type IphoneControlSettings,
  McpServerName,
  mcpServerTransportSummary,
  type ProjectId,
  type ProviderInstanceId,
  type ResolvedMcpServer,
  type ServerProvider,
  type ServerSettings,
  settingsSecretLiteral,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { applyThreadToolOverrides, isSkillDisabled } from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";

const BUILTIN_IPHONE_CONTROL_MCP_SERVER_NAME = McpServerName.make("iphone-control");

const UDID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{16}$|^[0-9a-f]{40}$/i;

export function buildIphoneControlMcpServer(
  config: IphoneControlSettings,
): ResolvedMcpServer | null {
  if (!config.enabled) return null;
  const command = config.binaryPath.trim() || "iphone-control";
  const viewerUrl = config.viewerUrl.trim();
  const useRemote = config.connectionMode === "remote" && viewerUrl.length > 0;
  const args = useRemote ? ["mcp", "--url", viewerUrl] : ["mcp"];
  const env: Array<{ readonly name: string; readonly value: string; readonly sensitive: boolean }> =
    [];

  if (useRemote) {
    const token = settingsSecretLiteral(config.viewerToken).trim();
    if (token.length > 0) {
      env.push({ name: "IPHONE_CONTROL_VIEWER_TOKEN", value: token, sensitive: true });
    }
  } else {
    const socketPath = config.socketPath.trim();
    if (socketPath.length > 0) {
      env.push({ name: "IPHONE_CONTROL_SOCKET", value: socketPath, sensitive: false });
    }
  }

  const deviceAddress = config.deviceAddress.trim();
  if (UDID_PATTERN.test(deviceAddress)) {
    env.push({ name: "IPHONE_UDID", value: deviceAddress, sensitive: false });
  }
  if (config.devTools) {
    env.push({ name: "IPHONE_CONTROL_DEV_TOOLS", value: "1", sensitive: false });
  }

  return {
    name: BUILTIN_IPHONE_CONTROL_MCP_SERVER_NAME,
    transport: {
      type: "stdio",
      command,
      args,
      env,
    },
  };
}

/**
 * A thread's tools from secret-materialized settings: project overrides, then
 * the thread's own, disabled servers dropped. The fingerprint covers the full
 * config (a rotated secret counts) and is only compared, never sent.
 */
export function resolveAgentTools(
  settings: ServerSettings,
  projectId: ProjectId | null,
  threadOverrides?: ThreadToolOverrides,
): McpProviderSessionTools {
  const effective = applyThreadToolOverrides(
    resolveProjectSettings(settings, projectId).settings,
    threadOverrides,
  );
  const servers: ResolvedMcpServer[] = Object.entries(effective.mcpServers)
    .filter(([, server]) => server.enabled)
    .map(([name, server]) => ({ name, transport: server.transport }));

  const builtInIphone = buildIphoneControlMcpServer(settings.iphoneControl);
  const explicitOverride = Object.hasOwn(
    effective.mcpServers,
    BUILTIN_IPHONE_CONTROL_MCP_SERVER_NAME,
  );
  const threadDisabled =
    threadOverrides?.mcpServers?.[BUILTIN_IPHONE_CONTROL_MCP_SERVER_NAME] === false;
  if (builtInIphone !== null && !explicitOverride && !threadDisabled) {
    servers.push(builtInIphone);
  }

  servers.sort((left, right) => left.name.localeCompare(right.name));
  return agentTools(servers, effective.disabledSkills);
}

export function agentTools(
  servers: ReadonlyArray<ResolvedMcpServer>,
  skills: ReadonlyArray<string>,
): McpProviderSessionTools {
  const disabledSkills = [...new Set(skills)].toSorted();
  const fingerprint =
    servers.length === 0 && disabledSkills.length === 0
      ? ""
      : JSON.stringify({ servers, disabledSkills });
  return { servers, disabledSkills, fingerprint };
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

/**
 * What a thread's sessions get, for a client to show. Skills come from the
 * providers' own scans; one a provider's config already turns off is left out,
 * since T3 can only add "off" rules.
 */
export function listAgentTools(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly overrides: ThreadToolOverrides | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The folder the thread's agents work in; its scanned skills replace the machine's, as in the composer. */
  readonly cwd?: string | undefined;
}): AgentToolsList {
  const project = resolveProjectSettings(input.settings, input.projectId).settings;
  const effective = applyThreadToolOverrides(project, input.overrides);
  const projectEntries =
    input.projectId === null
      ? undefined
      : input.settings.projectSettingsOverrides[input.projectId]?.mcpServers;
  const mcpServers = Object.entries(project.mcpServers).map(
    ([name, server]): AgentToolsMcpServer => {
      const own = projectEntries !== undefined && Object.hasOwn(projectEntries, name);
      return {
        name,
        summary: mcpServerTransportSummary(server.transport),
        definedBy: own && projectEntries[name]!.transport !== undefined ? "project" : "settings",
        settingsEnabled: server.enabled,
        enabled: effective.mcpServers[name]!.enabled,
      };
    },
  );
  const builtInIphone = buildIphoneControlMcpServer(input.settings.iphoneControl);
  if (
    builtInIphone !== null &&
    !Object.hasOwn(project.mcpServers, BUILTIN_IPHONE_CONTROL_MCP_SERVER_NAME)
  ) {
    const threadOverride = input.overrides?.mcpServers?.[BUILTIN_IPHONE_CONTROL_MCP_SERVER_NAME];
    mcpServers.push({
      name: builtInIphone.name,
      summary: mcpServerTransportSummary(builtInIphone.transport),
      definedBy: "settings",
      settingsEnabled: true,
      enabled: threadOverride ?? true,
    });
  }
  mcpServers.sort(byName);
  const skills = new Map<
    string,
    { name: string; description?: string; providers: ProviderInstanceId[] }
  >();
  for (const provider of input.providers) {
    const workspace = provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === input.cwd);
    for (const skill of workspace?.skills ?? provider.skills) {
      if (!skill.enabled) continue;
      const key = skill.name.toLowerCase();
      const entry = skills.get(key) ?? {
        name: skill.name,
        ...(skill.description === undefined ? {} : { description: skill.description }),
        providers: [],
      };
      if (!entry.providers.includes(provider.instanceId)) entry.providers.push(provider.instanceId);
      skills.set(key, entry);
    }
  }
  return {
    mcpServers,
    skills: [...skills.values()]
      .map((skill): AgentToolsSkill => ({
        ...skill,
        settingsEnabled: !isSkillDisabled(project.disabledSkills, skill.name),
        enabled: !isSkillDisabled(effective.disabledSkills, skill.name),
      }))
      .toSorted(byName),
  };
}
