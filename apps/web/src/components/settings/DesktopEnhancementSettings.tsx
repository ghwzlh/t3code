import { useGT } from "gt-react";
import { isElectron } from "../../env";
import { updateClientSettings } from "../../hooks/useSettings";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { Switch } from "../ui/switch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useEnvironments } from "../../state/environments";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function DesktopEnhancementSettings({ scoped = false }: { scoped?: boolean }) {
  const gt = useGT();
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  const searchable = useSearchableSetting();
  const { environments } = useEnvironments();
  if (!isElectron) return null;
  const controls = [
    {
      key: "edgeGlowEnabled",
      label: gt`Window edge reminders`,
      description: gt`Highlight approvals, questions, errors, and new completions at the edge of the window.`,
    },
    {
      key: "effortSliderEnabled",
      label: gt`Reasoning effort slider`,
      description: gt`Choose the model’s reasoning level with a vertical slider.`,
    },
    {
      key: "desktopPetsEnabled",
      label: gt`Desktop pets`,
      description: gt`Show a companion and its subagents above the composer.`,
    },
    {
      key: "desktopTrayEnabled",
      label: gt`Tray sessions`,
      description: gt`View sessions and usage from the system tray.`,
    },
    {
      key: "desktopCloseToTray",
      label: gt`Close to tray`,
      description: gt`Keep the app running when its window is closed. Requires tray sessions to be enabled.`,
    },
  ] as const;
  return (
    <SettingsSection
      id={searchable(scoped ? "desktop-session-enhancements" : "desktop-enhancements").id}
      title={gt`Desktop enhancements`}
    >
      {controls
        .filter(({ key }) => scoped === (key === "edgeGlowEnabled" || key === "desktopPetsEnabled"))
        .map(({ key, label, description }) => (
          <SettingsRow
            key={key}
            title={label}
            devicePreference={key !== "edgeGlowEnabled" && key !== "desktopPetsEnabled"}
            serverScoped={key === "edgeGlowEnabled" || key === "desktopPetsEnabled"}
            {...(key === "edgeGlowEnabled" || key === "desktopPetsEnabled"
              ? { settingKeys: [key] }
              : {})}
            description={description}
            control={
              <Switch
                checked={settings[key]}
                aria-label={label}
                onCheckedChange={(checked) => {
                  if (key === "edgeGlowEnabled" || key === "desktopPetsEnabled")
                    update({ [key]: checked });
                  else void updateClientSettings({ [key]: checked });
                }}
              />
            }
          />
        ))}
      {!scoped && settings.effortSliderEnabled ? (
        <SettingsRow
          devicePreference
          title={gt`Slider stars`}
          description={gt`Animate stars while the picker is open, keep them still, or hide them.`}
          control={
            <Select
              value={settings.effortSliderStars}
              onValueChange={(value) => {
                if (value) void updateClientSettings({ effortSliderStars: value });
              }}
            >
              <SelectTrigger aria-label={gt`Slider stars`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="level">{gt`Follow level`}</SelectItem>
                <SelectItem value="static">{gt`Static`}</SelectItem>
                <SelectItem value="off">{gt`Off`}</SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      ) : null}
      {!scoped && settings.desktopTrayEnabled ? (
        <>
          <SettingsRow
            devicePreference
            title={gt`Tray session order`}
            control={
              <Select
                value={settings.desktopTraySort}
                onValueChange={(value) => {
                  if (value) void updateClientSettings({ desktopTraySort: value });
                }}
              >
                <SelectTrigger aria-label={gt`Tray session order`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="status">{gt`Status`}</SelectItem>
                  <SelectItem value="recent">{gt`Recent activity`}</SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          {environments.length > 1
            ? environments.map((environment) => (
                <SettingsRow
                  key={environment.environmentId}
                  devicePreference
                  title={environment.label}
                  description={gt`Show this environment in the tray.`}
                  control={
                    <Switch
                      aria-label={environment.label}
                      checked={
                        !settings.desktopTrayHiddenEnvironments.includes(environment.environmentId)
                      }
                      onCheckedChange={(checked) => {
                        void updateClientSettings({
                          desktopTrayHiddenEnvironments: checked
                            ? settings.desktopTrayHiddenEnvironments.filter(
                                (id) => id !== environment.environmentId,
                              )
                            : [
                                ...settings.desktopTrayHiddenEnvironments,
                                environment.environmentId,
                              ],
                        });
                      }}
                    />
                  }
                />
              ))
            : null}
        </>
      ) : null}
    </SettingsSection>
  );
}
