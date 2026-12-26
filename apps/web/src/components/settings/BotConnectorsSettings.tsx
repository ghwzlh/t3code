import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, CopyIcon, GlobeIcon, HashIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { GitHubIcon, GoogleIcon, LinearIcon } from "../Icons";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SecretInput } from "./SecretInput";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

const secretText = (value: unknown): string => (typeof value === "string" ? value : "");
const isRedacted = (value: string) => value.length > 0 && /^•+$/u.test(value);

export function BotConnectorsSettings() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  if (environmentId === null) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          {gt`Connect an environment to configure bot connectors.`}
        </p>
      </SettingsPageContainer>
    );
  }
  return <BotConnectorsForm key={environmentId} environmentId={environmentId} />;
}

function BotConnectorsForm({
  environmentId,
}: {
  readonly environmentId: NonNullable<ReturnType<typeof usePrimaryEnvironmentId>>;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, gt`Save bot connector settings`);
  const configured = settings.botConnectors;
  const [publicBaseUrl, setPublicBaseUrl] = useState(configured.publicBaseUrl);
  const [slackClientId, setSlackClientId] = useState(configured.slackClientId);
  const [slackAppId, setSlackAppId] = useState(configured.slackAppId);
  const [googleClientId, setGoogleClientId] = useState(configured.googleClientId);
  const [slackClientSecret, setSlackClientSecret] = useState("");
  const [slackSigningSecret, setSlackSigningSecret] = useState("");
  const [slackAppConfigToken, setSlackAppConfigToken] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [larkRegion, setLarkRegion] = useState(configured.larkRegion);
  const [larkEventMode, setLarkEventMode] = useState(configured.larkEventMode);
  const [larkAppId, setLarkAppId] = useState(configured.larkAppId);
  const [larkAppSecret, setLarkAppSecret] = useState("");
  const [larkVerificationToken, setLarkVerificationToken] = useState("");
  const [larkEncryptKey, setLarkEncryptKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const base = publicBaseUrl.trim().replace(/\/+$/u, "");

  const save = async () => {
    if (!canWrite || saving) return;
    setSaving(true);
    setStatus(null);
    const result = await update({
      environmentId,
      input: {
        patch: {
          botConnectors: {
            publicBaseUrl: base,
            slackClientId: slackClientId.trim(),
            slackClientSecret: slackClientSecret.trim() || secretText(configured.slackClientSecret),
            slackSigningSecret:
              slackSigningSecret.trim() || secretText(configured.slackSigningSecret),
            slackAppId: slackAppId.trim(),
            slackAppConfigToken:
              slackAppConfigToken.trim() || secretText(configured.slackAppConfigToken),
            googleClientId: googleClientId.trim(),
            googleClientSecret:
              googleClientSecret.trim() || secretText(configured.googleClientSecret),
            larkRegion,
            larkEventMode,
            larkAppId: larkAppId.trim(),
            larkAppSecret: larkAppSecret.trim() || secretText(configured.larkAppSecret),
            larkVerificationToken:
              larkVerificationToken.trim() || secretText(configured.larkVerificationToken),
            larkEncryptKey: larkEncryptKey.trim() || secretText(configured.larkEncryptKey),
          },
        },
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      setSlackClientSecret("");
      setSlackSigningSecret("");
      setSlackAppConfigToken("");
      setGoogleClientSecret("");
      setLarkAppSecret("");
      setLarkVerificationToken("");
      setLarkEncryptKey("");
      setStatus(gt`Saved.`);
    } else {
      setStatus(gt`Could not save these settings.`);
    }
  };

  return (
    <SettingsPageContainer className="@container gap-6">
      <div className="contents" onChange={() => setStatus(null)}>
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 bg-background px-3 py-2 sm:px-4">
          <h1 className="text-lg font-semibold">{gt`Bot connectors`}</h1>
          <div className="flex items-center gap-3">
            <span role="status" className="text-xs text-muted-foreground">
              {status}
            </span>
            <Button size="sm" disabled={!canWrite || saving} onClick={() => void save()}>
              {saving ? gt`Saving...` : gt`Save`}
            </Button>
          </div>
        </div>
        <SettingsSection
          title={gt`Public base URL`}
          icon={<GlobeIcon className="size-4 text-muted-foreground" />}
          description={gt`The HTTPS origin external services use to reach this server's connector callbacks.`}
        >
          <div className="p-4">
            <Input
              aria-label={gt`Public base URL`}
              disabled={!canWrite || saving}
              placeholder="https://t3.example.com"
              value={publicBaseUrl}
              onChange={(event) => setPublicBaseUrl(event.currentTarget.value)}
            />
          </div>
          <div className="grid gap-1 px-4 py-3">
            <CallbackRow label={gt`Slack redirect URL`} url={base + "/api/hooks/bot-oauth/slack"} />
            <CallbackRow
              label={gt`Slack Events request URL`}
              url={base + "/api/hooks/bot-slack/events"}
            />
            <CallbackRow
              label={gt`Google redirect URL`}
              url={base + "/api/hooks/bot-oauth/google"}
            />
            <CallbackRow
              label={gt`Lark Events request URL`}
              url={base + "/api/hooks/bot-lark/events"}
            />
          </div>
        </SettingsSection>
        <SettingsSection title={gt`Slack OAuth app`} icon={<HashIcon className="size-4" />}>
          <details className="group px-4 py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
              {gt`Setup instructions`}
              <ChevronDownIcon className="size-4 group-open:rotate-180" />
            </summary>
            <p className="mt-2 text-xs leading-5 text-muted-foreground wrap-anywhere">{gt`Create a Slack app, enable OAuth, and paste its credentials here. Add the Slack redirect URL above as a Redirect URL and the Events request URL as the Request URL with app_mention, message.channels, message.groups and reaction_added events. Optionally add an App Configuration Token to update the manifest automatically when a workspace connects.`}</p>
          </details>
          <fieldset
            disabled={!canWrite || saving}
            className="grid min-w-0 gap-4 p-4 @min-[34rem]:grid-cols-2"
          >
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Slack Client ID`}
              <Input
                value={slackClientId}
                onChange={(event) => setSlackClientId(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Slack Client Secret`}
              <SecretInput
                configured={isRedacted(secretText(configured.slackClientSecret))}
                value={slackClientSecret}
                onChange={(event) => setSlackClientSecret(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Slack Signing Secret`}
              <SecretInput
                configured={isRedacted(secretText(configured.slackSigningSecret))}
                value={slackSigningSecret}
                onChange={(event) => setSlackSigningSecret(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Slack App ID (optional)`}
              <Input
                value={slackAppId}
                onChange={(event) => setSlackAppId(event.currentTarget.value)}
              />
            </label>
            <label className="col-span-full grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Slack App Configuration Token (optional)`}
              <SecretInput
                configured={isRedacted(secretText(configured.slackAppConfigToken))}
                value={slackAppConfigToken}
                onChange={(event) => setSlackAppConfigToken(event.currentTarget.value)}
              />
            </label>
          </fieldset>
        </SettingsSection>
        <SettingsSection title={gt`Google OAuth app`} icon={<GoogleIcon className="size-4" />}>
          <details className="group px-4 py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
              {gt`Setup instructions`}
              <ChevronDownIcon className="size-4 group-open:rotate-180" />
            </summary>
            <p className="mt-2 text-xs leading-5 text-muted-foreground wrap-anywhere">{gt`Create a Google OAuth client (Web application), enable the Gmail API and Google Calendar API, and add the Google redirect URL above as an Authorized redirect URI. Bot connectors request gmail.readonly and calendar.readonly scopes only.`}</p>
          </details>
          <fieldset
            disabled={!canWrite || saving}
            className="grid min-w-0 gap-4 p-4 @min-[34rem]:grid-cols-2"
          >
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Google Client ID`}
              <Input
                value={googleClientId}
                onChange={(event) => setGoogleClientId(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Google Client Secret`}
              <SecretInput
                configured={isRedacted(secretText(configured.googleClientSecret))}
                value={googleClientSecret}
                onChange={(event) => setGoogleClientSecret(event.currentTarget.value)}
              />
            </label>
          </fieldset>
        </SettingsSection>
        <SettingsSection title={gt`Lark app`} icon={<HashIcon className="size-4" />}>
          <details className="group px-4 py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
              {gt`Setup instructions`}
              <ChevronDownIcon className="size-4 group-open:rotate-180" />
            </summary>
            <p className="mt-2 text-xs leading-5 text-muted-foreground wrap-anywhere">{gt`Pick Feishu (China) for an app on open.feishu.cn or Lark (International) for an app on open.larksuite.com. Create a Lark custom app, subscribe to message and reaction events, then paste its App ID and App Secret here. With Webhook delivery, add the Lark Events request URL above as the event subscription request URL and add the Verification Token. With Long connection, choose "Use long connection to receive events" in the Lark console instead and leave the Verification Token empty; the server connects out to Lark and no public URL is needed. Add the Encrypt Key only if webhook encryption is enabled; leave it empty to receive plaintext events.`}</p>
          </details>
          <fieldset
            disabled={!canWrite || saving}
            className="grid min-w-0 gap-4 p-4 @min-[34rem]:grid-cols-2"
          >
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Lark region`}
              <Select
                value={larkRegion}
                disabled={!canWrite || saving}
                onValueChange={(value) => {
                  if (value === "feishu" || value === "lark") setLarkRegion(value);
                }}
              >
                <SelectTrigger aria-label={gt`Lark region`}>
                  <SelectValue>
                    {larkRegion === "lark" ? gt`Lark (International)` : gt`Feishu (China)`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="feishu" label={gt`Feishu (China)`}>
                    {gt`Feishu (China)`}
                  </SelectItem>
                  <SelectItem value="lark" label={gt`Lark (International)`}>
                    {gt`Lark (International)`}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Lark event delivery`}
              <Select
                value={larkEventMode}
                disabled={!canWrite || saving}
                onValueChange={(value) => {
                  if (value === "webhook" || value === "longConnection") setLarkEventMode(value);
                }}
              >
                <SelectTrigger aria-label={gt`Lark event delivery`}>
                  <SelectValue>
                    {larkEventMode === "longConnection"
                      ? gt`Long connection (no public URL)`
                      : gt`Webhook (request URL)`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="webhook" label={gt`Webhook (request URL)`}>
                    {gt`Webhook (request URL)`}
                  </SelectItem>
                  <SelectItem value="longConnection" label={gt`Long connection (no public URL)`}>
                    {gt`Long connection (no public URL)`}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Lark App ID`}
              <Input
                value={larkAppId}
                onChange={(event) => setLarkAppId(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Lark App Secret`}
              <SecretInput
                configured={isRedacted(secretText(configured.larkAppSecret))}
                value={larkAppSecret}
                onChange={(event) => setLarkAppSecret(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Lark Verification Token`}
              <SecretInput
                configured={isRedacted(secretText(configured.larkVerificationToken))}
                value={larkVerificationToken}
                onChange={(event) => setLarkVerificationToken(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {gt`Lark Encrypt Key (optional)`}
              <SecretInput
                configured={isRedacted(secretText(configured.larkEncryptKey))}
                value={larkEncryptKey}
                onChange={(event) => setLarkEncryptKey(event.currentTarget.value)}
              />
            </label>
          </fieldset>
        </SettingsSection>
        <SettingsSection
          title={gt`GitHub, GitLab and Linear`}
          icon={
            <>
              <GitHubIcon className="size-4" />
              <LinearIcon className="size-4" />
            </>
          }
        >
          <p className="p-4 text-sm leading-relaxed text-muted-foreground">
            {gt`GitHub and GitLab connectors reuse your sign-in from Settings → Source control & issues. Linear connectors reuse the Linear account connected in Settings → Issues. No separate OAuth app is needed.`}
          </p>
        </SettingsSection>
      </div>
    </SettingsPageContainer>
  );
}

function CallbackRow({ label, url }: { label: string; url: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1 text-xs @min-[34rem]:grid-cols-[11rem_minmax(0,1fr)_auto]">
      <span className="text-muted-foreground">{label}</span>
      <code className="col-start-1 select-all wrap-anywhere @min-[34rem]:col-start-2">{url}</code>
      <div className="col-start-2 row-span-2 row-start-1 @min-[34rem]:col-start-3 @min-[34rem]:row-span-1">
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={isCopied ? gt`Copied` : gt`Copy ${{ label }}`}
          onClick={() => copyToClipboard(url)}
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </div>
    </div>
  );
}
