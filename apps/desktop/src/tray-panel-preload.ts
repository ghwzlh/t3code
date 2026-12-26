import type { DesktopTraySnapshot } from "@t3tools/contracts/ipc";
import { ipcRenderer } from "electron";
import { TRAY_PANEL_ACTION_CHANNEL, TRAY_PANEL_STATE_CHANNEL } from "./ipc/channels.ts";

// This sandboxed window has no app bridge, network access, or HTML from sessions.
window.addEventListener("DOMContentLoaded", () => {
  let selected: string | null = null;
  let current: DesktopTraySnapshot | null = null;
  let rowsKey = "";
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelHover = () => clearTimeout(hoverTimer);
  const send = (action: string) => ipcRenderer.send(TRAY_PANEL_ACTION_CHANNEL, action);
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const heading = element("header");
  const home = element("button");
  home.onclick = () => send("home");
  const usage = element("button");
  usage.onclick = () => send("usage");
  heading.append(home, usage);
  const sessions = element("main");
  const preview = element("pre");
  preview.setAttribute("aria-live", "polite");
  const summary = element("footer");
  const trend = element("section");
  trend.className = "trend";
  let metric: "costUsd" | "totalTokens" = "totalTokens";
  const renderTrend = () => {
    trend.replaceChildren();
    const data = current?.trend;
    if (!data) return;
    const header = element("header");
    header.append(element("strong", data.label));
    for (const [key, label] of [
      ["totalTokens", data.tokensLabel],
      ["costUsd", data.costLabel],
    ] as const) {
      const button = element("button", label);
      button.setAttribute("aria-pressed", String(metric === key));
      button.onclick = () => {
        metric = key;
        renderTrend();
      };
      header.append(button);
    }
    const bars = element("div");
    bars.className = "bars";
    bars.setAttribute("role", "img");
    bars.setAttribute(
      "aria-label",
      data.label + ": " + data.points.map((point) => point.day + " " + point[metric]).join(", "),
    );
    const max = Math.max(1, ...data.points.map((point) => point[metric]));
    for (const point of data.points) {
      const bar = element("div");
      bar.className = "bar";
      const value = new Intl.NumberFormat(undefined, {
        maximumFractionDigits: metric === "costUsd" ? 2 : 0,
      }).format(point[metric]);
      bar.title = point.day + ": " + value;
      const fill = element("div");
      fill.className = "bar-fill";
      fill.style.height = String(Math.max(1, Math.round((point[metric] / max) * 32))) + "px";
      const label = element("div", point.day.slice(5));
      label.className = "bar-label";
      bar.append(fill, label);
      bars.append(bar);
    }
    trend.append(header, bars);
  };
  document.body.append(heading, sessions, preview, trend, summary);
  const showPreview = () => {
    preview.textContent =
      current?.preview?.key === selected ? current.preview.text : (current?.previewLabel ?? "");
  };
  ipcRenderer.on(TRAY_PANEL_STATE_CHANNEL, (_event, snapshot: DesktopTraySnapshot) => {
    current = snapshot;
    renderTrend();
    document.documentElement.dataset.dark = String(snapshot.dark);
    const root = document.documentElement.style;
    for (const [property, value] of [
      ["--bg", snapshot.colors?.background],
      ["--fg", snapshot.colors?.foreground],
      ["--line", snapshot.colors?.border],
      ["--accent", snapshot.colors?.accent],
    ] as const) {
      if (value && CSS.supports("color", value)) root.setProperty(property, value);
      else root.removeProperty(property);
    }
    if (selected && !snapshot.sessions.some((session) => session.key === selected)) selected = null;
    home.textContent = snapshot.title;
    usage.textContent = snapshot.usageLabel;
    summary.replaceChildren(
      ...[...snapshot.summary, ...snapshot.usage].map((line) => element("p", line)),
    );
    const nextRowsKey = JSON.stringify([snapshot.sessions, snapshot.emptyLabel]);
    if (rowsKey === nextRowsKey) {
      showPreview();
      return;
    }
    rowsKey = nextRowsKey;
    const focused =
      document.activeElement instanceof HTMLButtonElement
        ? document.activeElement.dataset.key
        : undefined;
    const rows = snapshot.sessions.map((session) => {
      const row = element("button");
      row.dataset.key = session.key;
      row.dataset.urgent = String(session.urgent);
      const title = element("strong", session.title);
      const detail = element("small", session.detail);
      const state = element("span", session.status);
      row.append(title, detail, state);
      row.onclick = () => send(session.key);
      const select = () => {
        cancelHover();
        if (selected === session.key) return;
        selected = session.key;
        showPreview();
        send("preview:" + session.key);
      };
      row.onmouseenter = () => {
        cancelHover();
        // oxlint-disable-next-line effecttsgo/global-timers -- The sandboxed DOM preload has no Effect runtime; this cancellable hover delay belongs to its event lifecycle.
        hoverTimer = setTimeout(select, 500);
      };
      row.onmouseleave = cancelHover;
      row.onfocus = select;
      return row;
    });
    if (!rows.length) sessions.replaceChildren(element("p", snapshot.emptyLabel));
    else sessions.replaceChildren(...rows);
    rows.find((row) => row.dataset.key === focused)?.focus({ preventScroll: true });
    showPreview();
  });
  window.addEventListener("blur", cancelHover);
  window.addEventListener("focus", () => {
    selected = null;
    showPreview();
    const row = document.activeElement;
    if (row instanceof HTMLButtonElement && row.dataset.key) {
      selected = row.dataset.key;
      send("preview:" + selected);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") send("hide");
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [...sessions.querySelectorAll("button")];
    const index = rows.findIndex((row) => row === document.activeElement);
    const next =
      rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  });
  send("ready");
});
