import {
  DEFAULT_IPHONE_CONTROL_SETTINGS,
  settingsSecretLiteral,
  type EnvironmentId,
  type IphoneControlConnectionMode,
  type IphoneControlSettings,
  type IphoneControlSettingsPatch,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import {
  iphoneControlEndpointUrl,
  renewIphoneControlAccess,
  useIphoneControlAccess,
} from "../../state/iphoneControl";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const SECRET_REDACTED_MARKER = "\u2022\u2022\u2022\u2022\u2022\u2022";

interface ProbeResult {
  readonly ok: boolean;
  readonly summary: string;
}

export function RemoteIphoneSettingsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly config: IphoneControlSettings;
  readonly canEdit: boolean;
  readonly disabledReason?: string | undefined;
}) {
  const gt = useGT();
  const access = useIphoneControlAccess(props.environmentId);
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
  const [saving, setSaving] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ProbeResult | null>(null);

  const runProbe = async () => {
    if (!access) return;
    setProbing(true);
    const startedAt = performance.now();
    try {
      let currentAccess = access;
      let response = await fetch(iphoneControlEndpointUrl(currentAccess, "/info", { probe: "1" }), {
        cache: "no-store",
        credentials: currentAccess.credentials ? "include" : "same-origin",
      });
      if (response.status === 401) {
        const renewed = await renewIphoneControlAccess(props.environmentId);
        if (renewed) {
          currentAccess = renewed;
          response = await fetch(iphoneControlEndpointUrl(currentAccess, "/info", { probe: "1" }), {
            cache: "no-store",
            credentials: currentAccess.credentials ? "include" : "same-origin",
          });
        }
      }
      if (!response.ok) {
        setProbe({ ok: false, summary: `HTTP ${response.status}` });
      } else {
        const info = (await response.json()) as {
          connected?: boolean;
          name?: string | null;
          iosVersion?: string | null;
          deviceVideo?: boolean;
          video?: boolean;
          warning?: string | null;
        };
        const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
        if (info.connected) {
          const codec = info.deviceVideo ? "HEVC" : info.video ? "H.264" : "MJPEG";
          const deviceLabel = info.name ?? "iPhone";
          setProbe({
            ok: true,
            summary: gt`${{ device: deviceLabel }} · ${{ codec }} · ${{ ms: elapsedMs }} ms`,
          });
        } else {
          setProbe({
            ok: false,
            summary: info.warning ?? gt`No iPhone connected`,
          });
        }
      }
    } catch {
      setProbe({ ok: false, summary: gt`Could not reach iphone-control` });
    }
    setProbing(false);
  };

  const commitPatch = async (patch: IphoneControlSettingsPatch, showSavedToast = false) => {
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
      return;
    }
    if (showSavedToast) {
      toastManager.add({
        type: "success",
        title: gt`Remote iPhone settings saved`,
      });
    }
    if (patch.enabled !== false) {
      void runProbe();
    }
  };

  const saveFieldIfChanged = (key: keyof IphoneControlSettingsPatch, rawValue: string) => {
    const trimmed = rawValue.trim();
    if (key === "viewerToken") {
      if (trimmed === SECRET_REDACTED_MARKER) return;
      void commitPatch({ viewerToken: trimmed }, true);
      return;
    }
    if (saved[key] === trimmed) return;
    void commitPatch({ [key]: trimmed } as IphoneControlSettingsPatch, true);
  };

  const onInputKeyDown =
    (key: keyof IphoneControlSettingsPatch, value: string) =>
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.currentTarget.blur();
        saveFieldIfChanged(key, value);
      }
    };

  const connectionSummary =
    saved.connectionMode === "remote"
      ? saved.viewerUrl.trim()
        ? `${gt`Remote viewer`} · ${saved.viewerUrl.trim()}`
        : gt`Remote viewer`
      : gt`Automatic · Local daemon`;

  return (
    <SettingsSection
      id="remote-iphone"
      title={gt`Remote iPhone`}
      description={gt`Stream a real iPhone beside your threads and let agents use it.`}
    >
      {props.disabledReason ? (
        <p className="px-4 py-2 text-xs text-muted-foreground first:rounded-t-xl">
          {props.disabledReason}
        </p>
      ) : null}

      <SettingsRow
        title={<T>Enable Remote iPhone</T>}
        description={
          probe ? (
            <span
              className={cn(
                "inline-flex items-center gap-1.5",
                probe.ok ? "text-success" : "text-muted-foreground",
              )}
            >
              {probe.ok ? <CheckIcon className="size-3.5 shrink-0" aria-hidden /> : null}
              <span>{probe.summary}</span>
            </span>
          ) : (
            <T>Expose your iPhone to agent threads and stream it in the Remote iPhone panel.</T>
          )
        }
        control={
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="ghost"
              disabled={probing || !access}
              onClick={() => void runProbe()}
            >
              {probing ? <Spinner size="xs" /> : <T>Test</T>}
            </Button>
            <Switch
              checked={saved.enabled}
              disabled={!props.canEdit || saving}
              onCheckedChange={(checked) => {
                void commitPatch({ enabled: Boolean(checked) });
              }}
              aria-label={gt`Enable Remote iPhone`}
            />
          </div>
        }
      />

      {saved.enabled ? (
        <>
          <SettingsRow
            title={<T>Developer MCP tools</T>}
            description={
              <T>
                Let agents read app logs and crash reports, install or remove apps, and use Web
                Inspector.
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

          <Collapsible open={connectionOpen} onOpenChange={setConnectionOpen}>
            <CollapsibleTrigger
              render={
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/30"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground">
                      <T>Connection</T>
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {connectionSummary}
                    </div>
                  </div>
                  <ChevronDownIcon
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                      connectionOpen && "rotate-180",
                    )}
                    aria-hidden
                  />
                </button>
              }
            />
            <CollapsiblePanel>
              <div className="divide-y divide-border/60 border-t border-border/60">
                <SettingsRow
                  title={<T>Connection mode</T>}
                  description={
                    <T>
                      Local daemon connects on this computer; Remote viewer streams from another
                      host.
                    </T>
                  }
                  control={
                    <Select
                      value={saved.connectionMode}
                      disabled={!props.canEdit || saving}
                      onValueChange={(value) => {
                        if (value === "local" || value === "remote") {
                          void commitPatch({
                            connectionMode: value satisfies IphoneControlConnectionMode,
                          });
                        }
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        className="w-full sm:w-64"
                        aria-label={gt`Connection mode`}
                      >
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

                {saved.connectionMode === "remote" ? (
                  <>
                    <SettingsRow
                      title={<T>Viewer URL</T>}
                      description={
                        <T>
                          Address of iphone-control viewer (for example, http://127.0.0.1:8200).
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
                          onBlur={() => saveFieldIfChanged("viewerUrl", viewerUrl)}
                          onKeyDown={onInputKeyDown("viewerUrl", viewerUrl)}
                          aria-label={gt`iphone-control viewer URL`}
                        />
                      }
                    />

                    <SettingsRow
                      title={<T>Viewer token</T>}
                      description={
                        <T>
                          Token from iphone-control viewer token. Stored in the server secret store.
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
                          onBlur={() => saveFieldIfChanged("viewerToken", viewerToken)}
                          onKeyDown={onInputKeyDown("viewerToken", viewerToken)}
                          aria-label={gt`iphone-control viewer token`}
                        />
                      }
                    />
                  </>
                ) : (
                  <>
                    <SettingsRow
                      title={<T>Daemon socket path</T>}
                      description={<T>Leave blank to auto-detect ctl.sock on this computer.</T>}
                      control={
                        <Input
                          size="sm"
                          className="w-full sm:w-64"
                          value={socketPath}
                          disabled={!props.canEdit || saving}
                          placeholder="ctl.sock"
                          onChange={(event) => setSocketPath(event.target.value)}
                          onBlur={() => saveFieldIfChanged("socketPath", socketPath)}
                          onKeyDown={onInputKeyDown("socketPath", socketPath)}
                          aria-label={gt`Daemon socket path`}
                        />
                      }
                    />

                    <SettingsRow
                      title={<T>Device address or UDID</T>}
                      description={
                        <T>
                          Optional UDID or placeholder (&lt;iphone-ip&gt;) for multiple devices.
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
                          onBlur={() => saveFieldIfChanged("deviceAddress", deviceAddress)}
                          onKeyDown={onInputKeyDown("deviceAddress", deviceAddress)}
                          aria-label={gt`iPhone device address or UDID`}
                        />
                      }
                    />
                  </>
                )}

                <SettingsRow
                  title={<T>Binary path</T>}
                  description={<T>Leave blank to resolve iphone-control from PATH.</T>}
                  control={
                    <Input
                      size="sm"
                      className="w-full sm:w-64"
                      value={binaryPath}
                      disabled={!props.canEdit || saving}
                      placeholder="iphone-control"
                      onChange={(event) => setBinaryPath(event.target.value)}
                      onBlur={() => saveFieldIfChanged("binaryPath", binaryPath)}
                      onKeyDown={onInputKeyDown("binaryPath", binaryPath)}
                      aria-label={gt`iphone-control binary path`}
                    />
                  }
                />

                <SettingsRow
                  title={<T>Fallback poll interval</T>}
                  description={<T>Used only when live video streaming is unavailable.</T>}
                  control={
                    <Select
                      value={String(saved.pollIntervalMs)}
                      disabled={!props.canEdit || saving}
                      onValueChange={(value) => {
                        const ms = Number.parseInt(value ?? "", 10);
                        if (Number.isFinite(ms)) {
                          void commitPatch({ pollIntervalMs: ms }, true);
                        }
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        className="w-full sm:w-64"
                        aria-label={gt`Fallback poll interval`}
                      >
                        <SelectValue>{`${saved.pollIntervalMs} ms`}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value="250">{gt`${{ ms: 250 }} ms`}</SelectItem>
                        <SelectItem value="500">{gt`${{ ms: 500 }} ms`}</SelectItem>
                        <SelectItem value="1000">{gt`${{ ms: 1000 }} ms`}</SelectItem>
                      </SelectPopup>
                    </Select>
                  }
                />
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </>
      ) : null}
    </SettingsSection>
  );
}
