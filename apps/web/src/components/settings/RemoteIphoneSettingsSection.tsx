import {
  DEFAULT_IPHONE_CONTROL_SETTINGS,
  settingsSecretLiteral,
  type EnvironmentId,
  type IphoneControlConnectionMode,
  type IphoneControlSettings,
  type IphoneControlSettingsPatch,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const SECRET_REDACTED_MARKER = "\u2022\u2022\u2022\u2022\u2022\u2022";

export function RemoteIphoneSettingsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly config: IphoneControlSettings;
  readonly canEdit: boolean;
  readonly disabledReason?: string | undefined;
}) {
  const gt = useGT();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const saved = props.config ?? DEFAULT_IPHONE_CONTROL_SETTINGS;
  const savedTokenLiteral = settingsSecretLiteral(saved.viewerToken);
  const hasSavedToken = savedTokenLiteral.length > 0;

  const [binaryPath, setBinaryPath] = useState(saved.binaryPath);
  const [deviceAddress, setDeviceAddress] = useState(saved.deviceAddress);
  const [viewerUrl, setViewerUrl] = useState(saved.viewerUrl);
  const [viewerToken, setViewerToken] = useState(hasSavedToken ? SECRET_REDACTED_MARKER : "");
  const [socketPath, setSocketPath] = useState(saved.socketPath);
  const [pollIntervalMs, setPollIntervalMs] = useState(String(saved.pollIntervalMs));
  const [saving, setSaving] = useState(false);

  const commitPatch = async (patch: IphoneControlSettingsPatch, notifySaved = false) => {
    setSaving(true);
    const result = await updateSettings({
      environmentId: props.environmentId,
      input: { patch: { iphoneControl: patch } },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't save Remote iPhone settings`,
        description: formatEnvironmentQueryError(result.cause),
      });
    } else if (notifySaved) {
      toastManager.add({
        type: "success",
        title: gt`Remote iPhone settings saved`,
      });
    }
  };

  const saveFields = () => {
    const parsedPoll = Number.parseInt(pollIntervalMs, 10);
    const clampedPoll = Number.isFinite(parsedPoll)
      ? Math.min(2000, Math.max(50, parsedPoll))
      : saved.pollIntervalMs;
    setPollIntervalMs(String(clampedPoll));
    void commitPatch(
      {
        binaryPath: binaryPath.trim(),
        deviceAddress: deviceAddress.trim(),
        viewerUrl: viewerUrl.trim(),
        viewerToken: viewerToken.trim(),
        socketPath: socketPath.trim(),
        pollIntervalMs: clampedPoll,
      },
      true,
    );
  };

  return (
    <SettingsSection
      id="remote-iphone"
      title={gt`Remote iPhone`}
      description={gt`Built-in opt-in iphone-control MCP server and live screen panel for real iOS devices over USB or Wi-Fi.`}
    >
      {props.disabledReason ? (
        <p className="px-4 py-2 text-xs text-muted-foreground first:rounded-t-xl">
          {props.disabledReason}
        </p>
      ) : null}

      <SettingsRow
        title={<T>Enable Remote iPhone</T>}
        description={
          <T>
            Auto-configure the iphone-control MCP server for agent threads and enable the live
            Remote iPhone screen bridge.
          </T>
        }
        control={
          <Switch
            checked={saved.enabled}
            disabled={!props.canEdit || saving}
            onCheckedChange={(checked) => {
              void commitPatch({ enabled: Boolean(checked) });
            }}
            aria-label={gt`Enable Remote iPhone`}
          />
        }
      />

      <SettingsRow
        title={<T>Connection mode</T>}
        description={
          <T>
            Local connects to the daemon Unix socket on this machine; Remote bridges through an
            iphone-control viewer URL.
          </T>
        }
        control={
          <Select
            value={saved.connectionMode}
            disabled={!props.canEdit || saving}
            onValueChange={(value) => {
              if (value === "local" || value === "remote") {
                void commitPatch({ connectionMode: value satisfies IphoneControlConnectionMode });
              }
            }}
          >
            <SelectTrigger size="sm" className="w-full sm:w-64" aria-label={gt`Connection mode`}>
              <SelectValue>
                {saved.connectionMode === "remote" ? gt`Remote viewer` : gt`Local daemon`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="local">
                <T>Local daemon</T>
              </SelectItem>
              <SelectItem value="remote">
                <T>Remote viewer</T>
              </SelectItem>
            </SelectPopup>
          </Select>
        }
      />

      <SettingsRow
        title={<T>Binary path</T>}
        description={
          <T>Path to the iphone-control executable. Leave blank to resolve from PATH.</T>
        }
        control={
          <Input
            size="sm"
            className="w-full sm:w-64"
            value={binaryPath}
            disabled={!props.canEdit || saving}
            placeholder="iphone-control"
            onChange={(event) => setBinaryPath(event.target.value)}
            aria-label={gt`iphone-control binary path`}
          />
        }
      />

      <SettingsRow
        title={<T>Device address or UDID</T>}
        description={
          <T>
            Optional placeholder or UDID when multiple devices are connected (for example,
            &lt;iphone-ip&gt; or device UDID).
          </T>
        }
        control={
          <Input
            size="sm"
            className="w-full sm:w-64"
            value={deviceAddress}
            disabled={!props.canEdit || saving}
            placeholder="<iphone-ip>"
            onChange={(event) => setDeviceAddress(event.target.value)}
            aria-label={gt`iPhone device address or UDID`}
          />
        }
      />

      <SettingsRow
        title={<T>Viewer URL</T>}
        description={
          <T>
            Optional local or remote iphone-control viewer address for H.264 transcoding or remote
            Wi-Fi streaming (for example, http://127.0.0.1:8200).
          </T>
        }
        control={
          <Input
            size="sm"
            className="w-full sm:w-64"
            value={viewerUrl}
            disabled={!props.canEdit || saving}
            placeholder="http://127.0.0.1:8200"
            onChange={(event) => setViewerUrl(event.target.value)}
            aria-label={gt`iphone-control viewer URL`}
          />
        }
      />

      <SettingsRow
        title={<T>Viewer token</T>}
        description={
          <T>
            Login token printed by iphone-control viewer token. Stored in the server secret store
            and redacted from clients.
          </T>
        }
        control={
          <Input
            size="sm"
            className="w-full sm:w-64"
            type="password"
            value={viewerToken}
            disabled={!props.canEdit || saving}
            placeholder={gt`Optional bearer token`}
            onChange={(event) => setViewerToken(event.target.value)}
            aria-label={gt`iphone-control viewer token`}
          />
        }
      />

      <SettingsRow
        title={<T>Daemon socket path</T>}
        description={
          <T>
            Optional ctl.sock override in local mode. Leave blank to auto-detect XDG runtime or
            ~/.local/share/iphone-control/ctl.sock.
          </T>
        }
        control={
          <Input
            size="sm"
            className="w-full sm:w-64"
            value={socketPath}
            disabled={!props.canEdit || saving}
            placeholder="ctl.sock"
            onChange={(event) => setSocketPath(event.target.value)}
            aria-label={gt`Daemon socket path`}
          />
        }
      />

      <SettingsRow
        title={<T>Screenshot poll fallback (ms)</T>}
        description={
          <T>
            Target interval between server-side screenshot captures when hardware video streaming is
            unavailable (50–2000 ms).
          </T>
        }
        control={
          <Input
            size="sm"
            className="w-full sm:w-64"
            type="number"
            min={50}
            max={2000}
            value={pollIntervalMs}
            disabled={!props.canEdit || saving}
            onChange={(event) => setPollIntervalMs(event.target.value)}
            aria-label={gt`Screenshot poll interval in milliseconds`}
          />
        }
      />

      <SettingsRow
        title={<T>Enable developer MCP tools</T>}
        description={
          <T>
            Sets IPHONE_CONTROL_DEV_TOOLS=1 to expose app logs, crash reports, app install/remove,
            and Web Inspector tools.
          </T>
        }
        control={
          <Switch
            checked={saved.devTools}
            disabled={!props.canEdit || saving}
            onCheckedChange={(checked) => {
              void commitPatch({ devTools: Boolean(checked) });
            }}
            aria-label={gt`Enable developer MCP tools`}
          />
        }
      />

      <SettingsRow
        title={<T>Apply connection settings</T>}
        description={
          <T>Saves binary path, viewer address, token, socket path, and poll interval.</T>
        }
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={!props.canEdit || saving}
            onClick={saveFields}
          >
            <T>Save</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}
