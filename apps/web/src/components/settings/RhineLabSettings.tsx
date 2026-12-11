import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import { useTheme } from "../../hooks/useTheme";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { getThemeDefinition } from "../../themePalette";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import lightPreview from "../../assets/rhine-lab/light.webp";
import darkPreview from "../../assets/rhine-lab/dark.webp";
import animatedBackground from "../../assets/rhine-lab/rhine-lab.webp";

export function RhineLabPreferences({ visible = true }: { visible?: boolean }) {
  const cursors = useClientSettings((settings) => settings.rhineLabCursorsEnabled);
  const decorations = useClientSettings((settings) => settings.rhineLabDecorationsEnabled);
  const motion = useClientSettings((settings) => settings.rhineLabMotionEnabled);
  const { theme, themeHalves, resolvedTheme } = useTheme();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const active = getThemeDefinition(themeHalves?.[resolvedTheme] ?? theme)?.id === "rhine-lab";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- CSS preferences are consumed by the removable theme stylesheet
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.rhineCursors = String(cursors);
    root.dataset.rhineDecorations = String(decorations);
    return () => {
      delete root.dataset.rhineCursors;
      delete root.dataset.rhineDecorations;
    };
  }, [cursors, decorations]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the animated image and pause theme animations while the document or conversation is hidden
  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const playing = active && visible && motion && !reducedMotion && !document.hidden;
      root.dataset.rhineMotion = String(playing);
      if (playing && decorations) {
        root.style.setProperty("--rl-motion-image", `url("${animatedBackground}")`);
      } else {
        root.style.removeProperty("--rl-motion-image");
      }
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      delete root.dataset.rhineMotion;
      root.style.removeProperty("--rl-motion-image");
    };
  }, [active, visible, motion, decorations, reducedMotion]);
  return null;
}

export function RhineLabSettings() {
  const gt = useGT();
  const { theme, themeHalves, resolvedTheme } = useTheme();
  const settings = useClientSettings();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [play, setPlay] = useState(0);
  if (getThemeDefinition(themeHalves?.[resolvedTheme] ?? theme)?.id !== "rhine-lab") return null;
  return (
    <SettingsSection title={gt`Rhine Lab`}>
      <SettingsRow
        title={gt`Custom cursors`}
        devicePreference
        control={
          <Switch
            checked={settings.rhineLabCursorsEnabled}
            aria-label={gt`Custom cursors`}
            onCheckedChange={(checked) => {
              void updateClientSettings({ rhineLabCursorsEnabled: checked });
            }}
          />
        }
      />
      <SettingsRow
        title={gt`Background decorations`}
        devicePreference
        control={
          <Switch
            checked={settings.rhineLabDecorationsEnabled}
            aria-label={gt`Background decorations`}
            onCheckedChange={(checked) => {
              void updateClientSettings({ rhineLabDecorationsEnabled: checked });
            }}
          />
        }
      />
      <SettingsRow
        title={gt`Looping animations`}
        description={gt`Animate the folded logo, working conversations, and timeline. Pauses in the background and respects reduced motion.`}
        devicePreference
        control={
          <Switch
            checked={settings.rhineLabMotionEnabled}
            aria-label={gt`Looping animations`}
            onCheckedChange={(checked) => {
              void updateClientSettings({ rhineLabMotionEnabled: checked });
            }}
          />
        }
      />
      <SettingsRow
        title={gt`Folded logo preview`}
        description={
          reducedMotion
            ? gt`Animation is disabled by your reduced motion preference.`
            : gt`Play the folding animation once.`
        }
        control={
          <Button
            variant="outline"
            size="sm"
            disabled={reducedMotion}
            onClick={() => setPlay((value) => value + 1)}
          >{gt`Play once`}</Button>
        }
      >
        {play > 0 && !reducedMotion ? (
          <img
            key={play + resolvedTheme}
            src={(resolvedTheme === "dark" ? darkPreview : lightPreview) + "?play=" + play}
            width={372}
            height={226}
            alt={gt`Rhine Lab folded logo`}
            className="mx-auto max-w-full rounded-md"
          />
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}
