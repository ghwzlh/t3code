import { useEffect, useRef } from "react";
import { useClientSettings } from "../../hooks/useSettings";
import { useMediaQuery } from "../../hooks/useMediaQuery";

export function EffortStars({ level }: { level: number }) {
  const mode = useClientSettings((settings) => settings.effortSliderStars);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const sky = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- compositor animations follow the visible picker and pause when the document is hidden
  useEffect(() => {
    if (mode !== "level" || reducedMotion || level === 0 || !sky.current) return;
    const animations = Array.from(sky.current.children, (star, index) =>
      star.animate(
        [
          { transform: "translateY(14px)", opacity: 0 },
          { opacity: 0.4 + level * 0.6, offset: 0.2 },
          { opacity: 0.4 + level * 0.6, offset: 0.75 },
          { transform: "translateY(-24px)", opacity: 0 },
        ],
        {
          duration: 6200 - level * 4000 + (index % 4) * 350,
          delay: -index * 437,
          iterations: Infinity,
          easing: `steps(${Math.round((6200 - level * 4000 + (index % 4) * 350) / 50)}, end)`,
        },
      ),
    );
    const nebula =
      level === 1
        ? sky.current.animate(
            [
              { transform: "translateY(8px) scaleX(0.9)", opacity: 0.6 },
              { transform: "translateY(-8px) scaleX(1.1)", opacity: 1 },
            ],
            {
              duration: 4000,
              iterations: Infinity,
              direction: "alternate",
              easing: "steps(80, end)",
            },
          )
        : null;
    if (nebula) animations.push(nebula);
    const syncVisibility = () => {
      for (const animation of animations) {
        if (document.hidden) animation.pause();
        else animation.play();
      }
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      for (const animation of animations) animation.cancel();
    };
  }, [mode, reducedMotion, level, sky]);
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden rounded-full bg-linear-to-t from-effort-low via-effort to-effort-high ring-1 ring-effort-high/40 ring-inset"
      style={{
        height: `calc(28px + (100% - 28px) * ${level})`,
        opacity: level === 0 ? 0 : 1,
        boxShadow: `0 0 ${8 + level * 14}px rgb(139 92 246 / ${level * 0.4})`,
      }}
    >
      {mode !== "off" ? (
        <span
          ref={sky}
          className="absolute -inset-y-3 inset-x-0"
          style={{
            background:
              level === 1
                ? "radial-gradient(ellipse at 30% 30%, #f0abfc80, transparent 65%), radial-gradient(ellipse at 80% 75%, #818cf880, transparent 60%)"
                : undefined,
          }}
        >
          {Array.from({ length: 22 }, (_, index) => (
            <span
              key={index}
              className="absolute size-0.5 rounded-full bg-white"
              style={{
                left: `${((index * 37 + 17) % 80) + 10}%`,
                top: `${(index * 23 + 11) % 96}%`,
                opacity: (0.2 + level * 0.7) * (index % 3 === 0 ? 1 : 0.5),
              }}
            />
          ))}
        </span>
      ) : null}
    </span>
  );
}
