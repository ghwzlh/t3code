import { observeResize } from "../../lib/observeResize";
import type { PetDefinition } from "./petCatalog";

export type PetAgent = {
  id: string;
  appearance: PetDefinition;
  label: string;
  mood: "idle" | "working" | "waiting" | "review" | "failed";
  active: boolean;
  completion: string | null;
  successful: boolean;
  attention: boolean;
  open: (() => void) | undefined;
};
export type PetScene = {
  key: string;
  main: PetAgent;
  children: readonly PetAgent[];
  unseatedCount: number;
  limit: number;
  position: number;
  quiet: boolean;
  reduced: boolean;
  menuOpen: boolean;
  fill: number;
  compacting: boolean;
  hint: string;
};

const ROWS = {
  idle: [0, [1680, 660, 660, 840, 840, 1920]],
  right: [1, [120, 120, 120, 120, 120, 120, 120, 220]],
  left: [2, [120, 120, 120, 120, 120, 120, 120, 220]],
  wave: [3, [140, 140, 140, 280]],
  jump: [4, [140, 140, 140, 140, 280]],
  failed: [5, [140, 140, 140, 140, 140, 140, 140, 240]],
  waiting: [6, [150, 150, 150, 150, 150, 260]],
  working: [7, [120, 120, 120, 120, 120, 220]],
  review: [8, [150, 150, 150, 150, 150, 280]],
} as const;
type Pose = keyof typeof ROWS;
type Phase = "rest" | "enter" | "walk" | "wave" | "jump" | "drag" | "bump" | "highfive" | "leave";
type Actor = {
  agent: PetAgent;
  el: HTMLDivElement;
  button: HTMLButtonElement;
  body: HTMLSpanElement;
  sprite: HTMLSpanElement;
  sign: HTMLButtonElement;
  x: number;
  phase: Phase;
  pose: Pose | "look";
  cancelFrame: (() => void) | undefined;
  cancelAction: (() => void) | undefined;
  cancelPair: (() => void) | undefined;
  drag: { pointer: number; originX: number; x: number; moved: boolean } | null;
  leaving: boolean;
};
type Job = { run: () => void; left: number; started: number; timer: number | undefined };
type Memory = {
  main: Pick<PetAgent, "completion">;
  children: readonly Pick<PetAgent, "id" | "active" | "completion">[];
  observedAt: number;
};
// Remember recent threads so returning can replay completions without replaying history on first visit.
const memories = new Map<string, Memory>();
const WIDTH = 64;
const GAP = 56;
const hop = [
  { transform: "translateY(0)" },
  { transform: "translateY(-14px) scale(.97, 1.04)", offset: 0.42 },
  { transform: "translateY(0)" },
];

export function createPetStage(
  host: HTMLDivElement,
  menuAnchor: HTMLElement,
  callbacks: { position: (percentage: number) => void; menu: () => void },
) {
  let scene: PetScene | undefined;
  let main: Actor | undefined;
  let initialized = false;
  let observedAt = Date.now();
  let disposed = false;
  let updating = false;
  let paused = document.hidden;
  let wanderCancel: (() => void) | undefined;
  let lookCancel: (() => void) | undefined;
  let cheer = false;
  let farewell: Actor | undefined;
  const actors = new Map<string, Actor>();
  const jobs = new Set<Job>();
  const animations = new Set<Animation>();
  const finishes = new Map<string, PetAgent>();
  const calm = () => !!(scene?.quiet || scene?.reduced);
  const away = () => paused || !document.hasFocus();
  const span = () => Math.max(0, host.clientWidth - WIDTH);
  const clamp = (x: number) => Math.max(0, Math.min(span(), x));

  function arm(job: Job) {
    job.started = performance.now();
    job.timer = window.setTimeout(() => {
      jobs.delete(job);
      job.run();
    }, job.left);
  }
  function later(ms: number, run: () => void) {
    const job: Job = { run, left: ms, started: performance.now(), timer: undefined };
    jobs.add(job);
    if (!paused) arm(job);
    return () => {
      window.clearTimeout(job.timer);
      jobs.delete(job);
    };
  }
  function place(p: Actor, x: number) {
    p.x = clamp(x);
    p.el.style.left = `${p.x}px`;
    if (p === main) menuAnchor.style.left = `${p.x + WIDTH - 8}px`;
  }
  function frame(p: Actor, row: number, column: number) {
    if (p.agent.appearance.sprite)
      p.sprite.style.backgroundPosition = `${(column / 7) * 100}% ${row * 10}%`;
  }
  function play(p: Actor, pose: Pose) {
    p.cancelFrame?.();
    p.cancelFrame = undefined;
    p.pose = pose;
    p.el.dataset.pose = pose;
    const [row, durations] = ROWS[pose];
    let column = 0;
    let cycles = 0;
    frame(p, row, column);
    if (calm() || !p.agent.appearance.sprite) return;
    const next = () => {
      p.cancelFrame = later(durations[column] ?? 140, () => {
        p.cancelFrame = undefined;
        column = (column + 1) % durations.length;
        if (column === 0 && ++cycles >= 3 && (pose === "failed" || pose === "review")) return;
        frame(p, row, column);
        next();
      });
    };
    next();
  }
  function stop(p: Actor) {
    p.cancelAction?.();
    p.cancelAction = undefined;
  }
  function animate(
    p: Actor,
    phase: Phase,
    pose: Pose,
    duration: number,
    keyframes: Keyframe[],
    done: () => void,
    target: HTMLElement = p.body,
  ) {
    stop(p);
    p.phase = phase;
    p.el.dataset.motion = phase;
    play(p, pose);
    if (calm()) {
      done();
      return;
    }
    const animation = target.animate(keyframes, { duration, easing: "ease-in-out", fill: "both" });
    animations.add(animation);
    if (paused) animation.pause();
    const cancel = later(duration, () => {
      p.cancelAction = undefined;
      animations.delete(animation);
      animation.cancel();
      done();
    });
    p.cancelAction = () => {
      cancel();
      animations.delete(animation);
      animation.cancel();
    };
  }
  function rest(p: Actor) {
    if (!actors.has(p.agent.id)) return;
    p.phase = "rest";
    p.el.dataset.motion = "rest";
    delete p.el.dataset.effect;
    play(p, p.agent.mood);
    pump();
  }
  function jump(p: Actor) {
    if (p.phase !== "rest" || calm()) return;
    animate(p, "jump", "jump", 750, hop, () => rest(p));
  }
  function wave(p: Actor) {
    if (p.phase !== "rest" || calm()) return;
    animate(
      p,
      "wave",
      "wave",
      650,
      [{ rotate: "0deg" }, { rotate: "-3deg", offset: 0.35 }, { rotate: "0deg" }],
      () => rest(p),
    );
  }
  function walk(p: Actor, destination: number, done: () => void) {
    const to = clamp(destination);
    const dx = to - p.x;
    const duration = Math.min(1800, Math.max(260, Math.abs(dx) * 9));
    animate(
      p,
      "walk",
      dx > 0 ? "right" : "left",
      duration,
      [{ translate: "0px 0" }, { translate: `${dx}px 0` }],
      () => {
        place(p, to);
        done();
      },
      p.el,
    );
  }
  function destroy(p: Actor) {
    actors.delete(p.agent.id);
    p.cancelPair?.();
    stop(p);
    p.cancelFrame?.();
    if (p.drag) {
      const pointer = p.drag.pointer;
      p.drag = null;
      if (p.button.hasPointerCapture(pointer)) p.button.releasePointerCapture(pointer);
    }
    finishes.delete(p.agent.id);
    p.el.remove();
    if (farewell === p) farewell = undefined;
  }
  function persist() {
    if (main) callbacks.position(span() ? (main.x / span()) * 100 : 50);
  }

  function bump(p: Actor, other: Actor, from: number) {
    const side = from < other.x ? -1 : 1;
    const middle = clamp((p.x + other.x) / 2);
    place(p, middle + side * 19);
    place(other, middle - side * 19);
    const pair = [p, other];
    let remaining = 2;
    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      for (const actor of pair) {
        actor.cancelPair = undefined;
        stop(actor);
        rest(actor);
      }
    };
    const finish = () => {
      if (--remaining || cancelled) return;
      for (const actor of pair) {
        actor.cancelPair = undefined;
        delete actor.el.dataset.effect;
      }
      const left = side < 0 ? p : other;
      const right = side < 0 ? other : p;
      const leftX = Math.max(0, Math.min(span() - GAP, middle - GAP / 2));
      walk(left, leftX, () => {
        rest(left);
        persist();
      });
      walk(right, leftX + Math.min(GAP, span()), () => {
        rest(right);
        persist();
      });
    };
    for (const actor of pair) {
      actor.cancelPair = cancel;
      actor.el.dataset.effect = "bump";
      animate(actor, "bump", "jump", 800, hop, finish);
    }
  }
  function bind(p: Actor) {
    p.button.addEventListener("pointerdown", (ev) => {
      if (
        ev.button !== 0 ||
        p.leaving ||
        p.cancelPair ||
        (p.phase !== "rest" && p.phase !== "wave" && p.phase !== "walk")
      )
        return;
      const currentX = p.el.getBoundingClientRect().left - host.getBoundingClientRect().left;
      stop(p);
      place(p, currentX);
      p.drag = { pointer: ev.pointerId, originX: ev.clientX, x: p.x, moved: false };
      p.phase = "drag";
      p.el.dataset.motion = "drag";
      p.button.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    p.button.addEventListener("pointermove", (ev) => {
      const drag = p.drag;
      if (!drag || drag.pointer !== ev.pointerId) return;
      const dx = ev.clientX - drag.originX;
      if (Math.abs(dx) > 4) drag.moved = true;
      if (drag.moved) {
        place(p, drag.x + dx);
        const pose = dx > 0 ? "right" : "left";
        if (p.pose !== pose) play(p, pose);
      }
    });
    const release = (commit: boolean) => {
      const drag = p.drag;
      if (!drag) return;
      p.drag = null;
      if (p.button.hasPointerCapture(drag.pointer)) p.button.releasePointerCapture(drag.pointer);
      p.phase = "rest";
      if (p === main) persist();
      if (commit && drag.moved && !calm() && !p.leaving) {
        const other = [...actors.values()].find(
          (candidate) =>
            candidate !== p &&
            !candidate.leaving &&
            candidate.phase === "rest" &&
            Math.abs(candidate.x - p.x) < 44,
        );
        if (other) {
          bump(p, other, drag.x);
          return;
        }
      }
      rest(p);
      if (commit && !drag.moved) jump(p);
    };
    p.button.addEventListener("pointerup", (ev) => {
      if (ev.pointerId === p.drag?.pointer) release(true);
    });
    p.button.addEventListener("pointercancel", () => release(false));
    p.button.addEventListener("lostpointercapture", () => release(false));
    p.button.addEventListener("pointerenter", (ev) => {
      if (ev.pointerType === "mouse") wave(p);
    });
    p.button.addEventListener("click", (ev) => {
      if (ev.detail === 0) jump(p);
    });
    p.button.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      callbacks.menu();
    });
    p.button.addEventListener("keydown", (ev) => {
      if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
        ev.preventDefault();
        callbacks.menu();
      }
      if ((ev.key === "ArrowLeft" || ev.key === "ArrowRight") && p.phase === "rest") {
        ev.preventDefault();
        place(p, p.x + (ev.key === "ArrowLeft" ? -16 : 16));
        if (p === main) persist();
      }
    });
    p.sign.addEventListener("click", () => p.agent.open?.());
  }
  function appearance(p: Actor) {
    const def = p.agent.appearance;
    p.el.dataset.pet = def.id;
    p.el.style.setProperty("--pet-scale", String(def.scale));
    p.el.style.setProperty("--pet-origin", `${def.origin}%`);
    p.el.style.bottom = `${-WIDTH * def.sink}px`;
    p.sprite.style.backgroundImage = `url(${JSON.stringify(def.image)})`;
    p.sprite.dataset.sprite = String(def.sprite);
    p.sprite.style.imageRendering = def.pixel ? "pixelated" : "auto";
    p.button.setAttribute("aria-label", p.agent.label);
    p.button.title = `${p.agent.label} · ${scene?.hint ?? ""}`;
    p.sign.hidden =
      p.el.dataset.role === "main" || !p.agent.attention || p.leaving || !p.agent.open;
    p.sign.textContent = p.agent.mood === "review" ? "!" : "?";
    p.sign.title = p.agent.label;
    p.sign.setAttribute("aria-label", p.agent.label);
    p.sign.dataset.needs = p.agent.mood;
  }
  function create(agent: PetAgent, x: number, isMain: boolean) {
    const el = document.createElement("div");
    el.className = "composer-pet";
    el.dataset.role = isMain ? "main" : "subagent";
    el.dataset.agent = agent.id;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "composer-pet-button";
    const body = document.createElement("span");
    body.className = "composer-pet-body";
    const sprite = document.createElement("span");
    sprite.className = "composer-pet-sprite";
    body.appendChild(sprite);
    button.appendChild(body);
    const sign = document.createElement("button");
    sign.type = "button";
    sign.className = "composer-pet-sign";
    el.append(button, sign);
    const p: Actor = {
      agent,
      el,
      button,
      body,
      sprite,
      sign,
      x: 0,
      phase: "rest",
      pose: "idle",
      cancelFrame: undefined,
      cancelAction: undefined,
      cancelPair: undefined,
      drag: null,
      leaving: false,
    };
    actors.set(agent.id, p);
    host.appendChild(el);
    bind(p);
    appearance(p);
    place(p, x);
    play(p, agent.mood);
    return p;
  }
  function enter(p: Actor, arrival: boolean) {
    if (calm() || !arrival) {
      rest(p);
      return;
    }
    const destination = p.x;
    place(
      p,
      destination < span() / 2
        ? Math.max(0, destination - 100)
        : Math.min(span(), destination + 100),
    );
    walk(p, destination, () => {
      rest(p);
      wave(p);
    });
  }
  function freeSeat(exclude?: Actor) {
    if (!main) return undefined;
    const occupied = [...actors.values()]
      .filter((p) => p !== main && p !== exclude)
      .map((p) => p.x);
    for (let i = 1; i <= 10; i++) {
      for (const direction of [-1, 1]) {
        const x = main.x + i * GAP * direction;
        if (x >= 0 && x <= span() && occupied.every((other) => Math.abs(x - other) >= GAP - 2))
          return x;
      }
    }
    return undefined;
  }
  function exit(p: Actor) {
    if (calm()) {
      destroy(p);
      reconcile();
      pump();
      return;
    }
    animate(
      p,
      "leave",
      p.x < span() / 2 ? "left" : "right",
      650,
      [
        { opacity: 1, translate: "0 0" },
        { opacity: 0, translate: `${p.x < span() / 2 ? -60 : 60}px 0` },
      ],
      () => {
        destroy(p);
        reconcile();
        pump();
      },
      p.el,
    );
  }
  function pump() {
    if (!scene || !main || away() || scene.menuOpen || disposed || updating) return;
    if (calm()) {
      for (const p of actors.values()) if (p !== main && p.leaving) destroy(p);
      finishes.clear();
      cheer = false;
      farewell = undefined;
      return;
    }
    if (!farewell && main.phase === "rest") {
      const next = [...actors.values()].find((p) => p !== main && p.leaving && p.phase === "rest");
      if (next) {
        farewell = next;
        const done = () => {
          farewell = undefined;
          exit(next);
        };
        next.sign.hidden = true;
        if (!next.agent.successful) {
          animate(
            next,
            "wave",
            "failed",
            1200,
            [{ transform: "translateY(0)" }, { transform: "translateY(3px) rotate(-7deg)" }],
            done,
          );
        } else if (Math.abs(main.x - next.x) > GAP * 2.5) {
          animate(
            next,
            "wave",
            "wave",
            800,
            [{ rotate: "0deg" }, { rotate: "-4deg" }, { rotate: "0deg" }],
            done,
          );
          wave(main);
        } else {
          const partner = main;
          const target = partner.x + (next.x < partner.x ? -42 : 42);
          walk(next, target, () => {
            if (partner.phase !== "rest") {
              farewell = undefined;
              rest(next);
              return;
            }
            partner.el.dataset.effect = "highfive";
            next.el.dataset.effect = "highfive";
            animate(partner, "highfive", "wave", 800, hop, () => rest(partner));
            animate(next, "highfive", "wave", 800, hop, done);
          });
        }
        return;
      }
      if (finishes.size) {
        reconcile();
        return;
      }
      if (cheer) {
        cheer = false;
        jump(main);
      }
    }
  }
  const badge = document.createElement("button");
  badge.type = "button";
  badge.className = "composer-pet-overflow";
  badge.hidden = true;
  host.appendChild(badge);
  let hiddenChildren: readonly PetAgent[] = [];
  badge.addEventListener("click", () =>
    hiddenChildren.find((agent) => agent.attention && agent.open)?.open?.(),
  );

  function reconcile(arrival = true) {
    if (!scene || !main) return;
    const active = scene.children.filter((child) => child.active);
    for (const child of active) {
      const p = actors.get(child.id);
      if (p?.leaving && p.phase !== "leave") {
        if (farewell === p) farewell = undefined;
        p.leaving = false;
        stop(p);
        p.agent = child;
        rest(p);
      }
    }
    const candidates = [...active, ...finishes.values()];
    for (const agent of candidates) {
      if (actors.has(agent.id)) continue;
      if (actors.size - 1 >= scene.limit) break;
      const x = freeSeat();
      if (x === undefined) break;
      const p = create(agent, x, false);
      if (finishes.delete(agent.id)) p.leaving = true;
      enter(p, arrival);
    }
    hiddenChildren = active.filter((child) => !actors.has(child.id));
    const extra = hiddenChildren.length + scene.unseatedCount;
    badge.hidden = extra === 0;
    const urgent = hiddenChildren.find((agent) => agent.attention && agent.open);
    badge.textContent = `${urgent ? "! " : ""}+${extra}`;
    badge.disabled = !urgent;
    badge.title = urgent?.label ?? "";
    badge.setAttribute("aria-label", urgent?.label ?? `+${extra}`);
    badge.style.left = `${Math.min(host.clientWidth - 32, main.x + WIDTH)}px`;
  }
  function wander() {
    wanderCancel?.();
    wanderCancel = later(10000 + Math.random() * 10000, () => {
      if (
        main &&
        scene &&
        !calm() &&
        !away() &&
        !scene.menuOpen &&
        main.phase === "rest" &&
        main.agent.mood === "idle" &&
        !farewell
      ) {
        const p = main;
        const target = clamp(p.x + (Math.random() < 0.5 ? -1 : 1) * (40 + Math.random() * 80));
        const clear = [...actors.values()].every(
          (other) =>
            other === p ||
            other.x < Math.min(p.x, target) - 45 ||
            other.x > Math.max(p.x, target) + 45,
        );
        if (clear && Math.abs(target - p.x) > 12)
          walk(p, target, () => {
            persist();
            rest(p);
            reconcile();
          });
      }
      wander();
    });
  }
  let lastLook = 0;
  const look = (ev: PointerEvent) => {
    if (
      calm() ||
      away() ||
      scene?.menuOpen ||
      ev.pointerType !== "mouse" ||
      performance.now() - lastLook < 100
    )
      return;
    lastLook = performance.now();
    const bounds = host.getBoundingClientRect();
    if (ev.clientY < bounds.top - 260 || ev.clientY > bounds.top + 160) return;
    for (const p of actors.values()) {
      if (p.phase !== "rest" || p.agent.mood !== "idle" || !p.agent.appearance.sprite) continue;
      const dx = ev.clientX - bounds.left - p.x - WIDTH / 2;
      const dy = ev.clientY - bounds.top + WIDTH / 2;
      if (Math.hypot(dx, dy) > 280) continue;
      p.cancelFrame?.();
      p.cancelFrame = undefined;
      p.pose = "look";
      p.el.dataset.pose = "look";
      const direction =
        Math.round((((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360) / 22.5) % 16;
      frame(p, 9 + Math.floor(direction / 8), direction % 8);
    }
    lookCancel?.();
    lookCancel = later(1200, () => {
      for (const p of actors.values())
        if (p.pose === "look" && p.phase === "rest") play(p, p.agent.mood);
    });
  };
  const visibility = () => {
    const next = document.hidden;
    if (paused !== next) {
      paused = next;
      for (const job of jobs) {
        if (paused) {
          window.clearTimeout(job.timer);
          job.left = Math.max(0, job.left - (performance.now() - job.started));
          job.timer = undefined;
        } else arm(job);
      }
      for (const animation of animations) {
        if (paused) animation.pause();
        else animation.play();
      }
    }
    if (!away()) {
      reconcile();
      pump();
    }
  };
  document.addEventListener("pointermove", look, { passive: true });
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("focus", visibility);
  const unobserve = observeResize(host, () => {
    if (main?.phase === "rest" && scene) place(main, (scene.position / 100) * span());
    for (const p of actors.values()) {
      if (p === main || p.phase !== "rest") continue;
      if (
        p.x > span() ||
        [...actors.values()].some((other) => other !== p && Math.abs(other.x - p.x) < 44)
      ) {
        const seat = freeSeat(p);
        if (seat === undefined) destroy(p);
        else place(p, seat);
      }
    }
    reconcile(false);
  });
  wander();

  return {
    update(next: PetScene) {
      updating = true;
      const previous = scene;
      const saved = memories.get(next.key);
      const memory = initialized ? previous : saved;
      const since = initialized ? observedAt : (saved?.observedAt ?? observedAt);
      const wasCalm = calm();
      scene = next;
      host.dataset.calm = String(calm());
      const previousChildren = new Map(memory?.children.map((child) => [child.id, child]));
      for (const child of next.children) {
        const old = previousChildren.get(child.id);
        const finished =
          !child.active &&
          (old
            ? old.active || (child.completion !== null && child.completion !== old.completion)
            : memory && child.completion !== null && Date.parse(child.completion) >= since);
        const p = actors.get(child.id);
        if (p) {
          const changed =
            p.agent.mood !== child.mood || p.agent.appearance.image !== child.appearance.image;
          p.agent = child;
          appearance(p);
          if (changed && p.phase === "rest") play(p, child.mood);
        }
        if (finished) {
          if (p) p.leaving = true;
          else if (!calm()) finishes.set(child.id, child);
        }
      }
      for (const p of actors.values()) {
        if (p === main || next.children.some((child) => child.id === p.agent.id)) continue;
        if (p.agent.id.startsWith("inferred:") && !p.leaving) {
          p.leaving = true;
          p.agent = { ...p.agent, active: false, successful: true };
        } else if (!p.leaving) destroy(p);
      }
      if (!main) {
        const p = create(next.main, (next.position / 100) * span(), true);
        main = p;
        place(p, p.x);
        animate(
          p,
          "enter",
          "wave",
          650,
          [
            { opacity: 0, transform: "translateY(8px) scale(.8)" },
            { opacity: 1, transform: "translateY(0) scale(1)" },
          ],
          () => rest(p),
        );
      } else {
        const p = main;
        const changed = p.agent.appearance.id !== next.main.appearance.id;
        const moodChanged = p.agent.mood !== next.main.mood;
        p.agent = next.main;
        appearance(p);
        if (changed) {
          stop(p);
          p.cancelPair?.();
          rest(p);
          wave(p);
        } else if (moodChanged && p.phase === "rest") play(p, next.main.mood);
      }
      if (
        memory &&
        next.main.completion &&
        next.main.completion !== memory.main.completion &&
        next.main.successful
      )
        cheer = !calm();
      const fill = Math.max(0, Math.min(1, next.fill));
      main.sprite.style.scale = next.compacting
        ? "1.15 .6"
        : `${1 + fill * 0.22} ${1 - fill * 0.025}`;
      if (previous?.compacting && !next.compacting && !calm()) {
        const animation = main.sprite.animate(
          [{ scale: "1.2 .7" }, { scale: ".94 1.08" }, { scale: "1 1" }],
          { duration: 600, easing: "ease-out" },
        );
        animations.add(animation);
        if (paused) animation.pause();
        later(600, () => {
          animation.cancel();
          animations.delete(animation);
        });
      }
      const changedMotion = previous && wasCalm !== calm();
      if (changedMotion) {
        for (const p of actors.values()) {
          p.cancelPair?.();
          stop(p);
          p.phase = "rest";
          rest(p);
        }
        if (calm()) {
          for (const animation of animations) animation.cancel();
          animations.clear();
        }
      }
      while (actors.size - 1 > next.limit) {
        const last = [...actors.values()].findLast((p) => p !== main && !p.leaving);
        if (!last) break;
        destroy(last);
      }
      if (calm()) {
        finishes.clear();
        cheer = false;
        for (const p of actors.values()) if (p.leaving) destroy(p);
      }
      reconcile(initialized || !!memory);
      initialized = true;
      memories.delete(next.key);
      memories.set(next.key, {
        main: { completion: next.main.completion },
        observedAt: Date.now(),
        children: next.children
          .filter((child) => child.active)
          .concat(next.children.filter((child) => !child.active))
          .slice(0, 128)
          .map(({ id, active, completion }) => ({ id, active, completion })),
      });
      observedAt = Date.now();
      if (memories.size > 12) {
        const oldest = memories.keys().next().value;
        if (oldest) memories.delete(oldest);
      }
      updating = false;
      pump();
    },
    dispose() {
      disposed = true;
      wanderCancel?.();
      lookCancel?.();
      for (const p of actors.values()) destroy(p);
      for (const job of jobs) window.clearTimeout(job.timer);
      jobs.clear();
      for (const animation of animations) animation.cancel();
      animations.clear();
      badge.remove();
      unobserve();
      document.removeEventListener("pointermove", look);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visibility);
    },
  };
}
