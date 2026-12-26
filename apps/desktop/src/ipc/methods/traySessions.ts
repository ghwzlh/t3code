import { DesktopTraySnapshot } from "@t3tools/contracts/ipc";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import {
  SET_TRAY_SESSIONS_CHANNEL,
  TRAY_ACTION_CHANNEL,
  TRAY_PANEL_ACTION_CHANNEL,
  TRAY_PANEL_STATE_CHANNEL,
} from "../channels.ts";

const PANEL_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; connect-src 'none'; img-src 'none'">
<style>
:root { color-scheme: light; --bg: #f5f6f8; --fg: #20242b; --line: #d5d9df; --accent: #ad5b00 }
:root[data-dark="true"] { color-scheme: dark; --bg: #181b20; --fg: #e7e9ed; --line: #393e47; --accent: #f1b15b }
* { box-sizing: border-box } body { margin: 0; padding: 12px; font: 13px system-ui; background: var(--bg); color: var(--fg); height: 100vh; display: flex; flex-direction: column; overflow: auto }
header { display: flex; justify-content: space-between; gap: 8px; padding-bottom: 10px }
button { font: inherit; color: inherit; background: transparent; border: 1px solid var(--line); border-radius: 7px; padding: 9px; cursor: pointer; text-align: left }
button:hover, button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
main { flex: 1; min-height: 70px; overflow: auto; display: grid; align-content: start; gap: 6px }
main button { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; width: 100% }
strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 550 }
small { grid-row: 2; opacity: .7 } span { grid-column: 2; grid-row: 1 / 3; align-self: center }
[data-urgent="true"] span { color: var(--accent) }
pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 145px; overflow: auto; padding-top: 10px; border-top: 1px solid var(--line) }
footer { max-height: 100px; overflow: auto; font-size: 11px; opacity: .8 } p { margin: 5px 0 }
.trend { flex: none; font-size: 11px; padding: 6px 0 } .trend header { align-items: center; padding-bottom: 4px } .trend button { padding: 3px 6px; font-size: 11px } .trend button[aria-pressed="true"] { border-color: var(--accent) } .bars { display: flex; align-items: end; gap: 6px; height: 48px } .bar { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: end; align-items: center; min-width: 0 } .bar-fill { width: 100%; background: var(--accent); border-radius: 2px 2px 0 0; flex: none } .bar-label { font-size: 9px; opacity: .7; white-space: nowrap }
</style></head><body></body></html>`;

function trayIcon(activity: "idle" | "attention" | "working" | "completed", dark: boolean) {
  const pixels = Buffer.alloc(20 * 20 * 4);
  const color = dark ? [230, 230, 230] : [50, 50, 50];
  for (let y = 3; y < 17; y++)
    for (let x = 3; x < 17; x++) {
      if (y > 6 && x > 6 && x < 13 && y < 13) continue;
      const offset = (y * 20 + x) * 4;
      pixels.set([...color, 255], offset);
    }
  if (activity !== "idle") {
    const badge =
      activity === "attention"
        ? [33, 155, 245]
        : activity === "working"
          ? [240, 155, 60]
          : [100, 190, 70];
    for (let y = 12; y < 20; y++)
      for (let x = 12; x < 20; x++)
        if ((x - 15.5) ** 2 + (y - 15.5) ** 2 < 16) pixels.set([...badge, 255], (y * 20 + x) * 4);
  }
  return Electron.nativeImage.createFromBitmap(pixels, { width: 20, height: 20, scaleFactor: 1 });
}

export const installTraySessions = Effect.fn("desktop.ipc.installTraySessions")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const app = yield* ElectronApp.ElectronApp;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const context = yield* Effect.context<never>();
  const runPromise = Effect.runPromiseWith(context);
  let tray: Electron.Tray | null = null;
  let panel: Electron.BrowserWindow | null = null;
  let owner: Electron.WebContents | null = null;
  let snapshot: DesktopTraySnapshot | null = null;
  let quitting = false;
  let iconKey = "";
  let menuKey = "";
  let menu: Electron.Menu | null = null;
  const send = (action: string) => {
    if (owner && !owner.isDestroyed()) owner.send(TRAY_ACTION_CHANNEL, action);
  };
  const close = (event: Electron.Event) => {
    if (quitting || !tray || !snapshot?.closeToTray || !owner) return;
    event.preventDefault();
    Electron.BrowserWindow.fromWebContents(owner)?.hide();
  };
  const clear = () => {
    if (owner && !owner.isDestroyed()) {
      owner.removeListener("destroyed", clear);
      owner.removeListener("render-process-gone", clear);
      const window = Electron.BrowserWindow.fromWebContents(owner);
      window?.removeListener("close", close);
      if (!quitting && window && !window.isVisible()) window.show();
    }
    Electron.ipcMain?.removeListener(TRAY_PANEL_ACTION_CHANNEL, onPanelAction);
    Electron.nativeTheme.removeListener("updated", updateIcon);
    panel?.destroy();
    panel = null;
    tray?.destroy();
    tray = null;
    owner = null;
    snapshot = null;
    iconKey = "";
    menuKey = "";
    menu = null;
  };
  const reveal = (action: string) => {
    if (!owner || owner.isDestroyed()) return;
    panel?.hide();
    const window = Electron.BrowserWindow.fromWebContents(owner);
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
    send(action);
  };
  const publish = () => {
    if (panel && !panel.isDestroyed() && snapshot)
      panel.webContents.send(TRAY_PANEL_STATE_CHANNEL, snapshot);
  };
  const updateIcon = () => {
    if (!tray || !snapshot) return;
    const activity = snapshot.sessions.some((session) => session.activity === "attention")
      ? "attention"
      : snapshot.sessions.some((session) => session.activity === "completed")
        ? "completed"
        : snapshot.sessions.some((session) => session.activity === "working")
          ? "working"
          : "idle";
    const dark = Electron.nativeTheme.shouldUseDarkColorsForSystemIntegratedUI;
    const key = activity + String(dark);
    if (iconKey === key) return;
    tray.setImage(trayIcon(activity, dark));
    iconKey = key;
  };
  const onPanelAction = (event: Electron.IpcMainEvent, action: unknown) => {
    if (
      !panel ||
      event.sender !== panel.webContents ||
      event.senderFrame !== panel.webContents.mainFrame ||
      typeof action !== "string"
    )
      return;
    if (action === "ready") {
      publish();
      return;
    }
    if (action === "hide") {
      panel.hide();
      return;
    }
    if (action.startsWith("preview:")) {
      if (snapshot?.sessions.some((session) => session.key === action.slice(8))) send(action);
      return;
    }
    if (
      action === "home" ||
      action === "usage" ||
      snapshot?.sessions.some((session) => session.key === action)
    )
      reveal(action);
  };
  const togglePanel = () => {
    if (!tray || !snapshot) return;
    if (panel?.isVisible()) {
      panel.hide();
      return;
    }
    if (!panel) {
      panel = new Electron.BrowserWindow({
        width: 390,
        height: 560,
        show: false,
        frame: false,
        resizable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        webPreferences: {
          preload: environment.path.join(environment.dirname, "tray-panel-preload.cjs"),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          partition: "t3-tray-panel",
        },
      });
      panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      panel.webContents.on("will-navigate", (event) => event.preventDefault());
      panel.on("blur", () => panel?.hide());
      panel.on("hide", () => send("panel:closed"));
      panel.on("show", () => send("panel:open"));
      const createdPanel = panel;
      panel.on("closed", () => {
        if (panel === createdPanel) panel = null;
        send("panel:closed");
      });
      panel.webContents.on("render-process-gone", () => {
        createdPanel.destroy();
        reveal("home");
      });
      void panel
        .loadURL("data:text/html;charset=utf-8," + encodeURIComponent(PANEL_HTML))
        .catch((error: unknown) => {
          void runPromise(Effect.logError("Could not open the tray panel", error));
          reveal("home");
        });
    }
    const bounds = tray.getBounds();
    const area = Electron.screen.getDisplayMatching(bounds).workArea;
    const width = Math.min(390, area.width);
    const height = Math.min(560, area.height);
    panel.setSize(width, height);
    panel.setPosition(
      Math.round(
        Math.max(
          area.x,
          Math.min(bounds.x + bounds.width / 2 - width / 2, area.x + area.width - width),
        ),
      ),
      Math.round(Math.max(area.y, Math.min(bounds.y - height, area.y + area.height - height))),
    );
    publish();
    panel.show();
    panel.focus();
  };
  yield* app.on("before-quit", () => {
    quitting = true;
    clear();
  });
  yield* app.onBeforeQuitForUpdate(() => {
    quitting = true;
    clear();
  });
  yield* Effect.addFinalizer(() => Effect.sync(clear));
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SET_TRAY_SESSIONS_CHANNEL,
      payload: DesktopTraySnapshot,
      result: Schema.Void,
      handler: (next, event) =>
        Effect.sync(() => {
          if (!next.enabled) {
            clear();
            return;
          }
          const sender = event ? Electron.webContents.fromId(event.sender.id) : null;
          if (!sender) return;
          if (owner && owner !== sender) clear();
          snapshot = next;
          owner = sender;
          if (!tray) {
            tray = new Electron.Tray(
              trayIcon("idle", Electron.nativeTheme.shouldUseDarkColorsForSystemIntegratedUI),
            );
            tray.on("click", togglePanel);
            tray.on("double-click", () => reveal("home"));
            tray.on("right-click", () => {
              if (menu) tray?.popUpContextMenu(menu);
            });
            sender.once("destroyed", clear);
            sender.once("render-process-gone", clear);
            Electron.nativeTheme.on("updated", updateIcon);
            Electron.BrowserWindow.fromWebContents(sender)?.on("close", close);
            Electron.ipcMain.on(TRAY_PANEL_ACTION_CHANNEL, onPanelAction);
          }
          updateIcon();
          tray.setToolTip(next.title);
          const nextMenuKey = [next.title, next.usageLabel, next.quitLabel].join("\u0000");
          if (menuKey !== nextMenuKey) {
            menuKey = nextMenuKey;
            menu = Electron.Menu.buildFromTemplate([
              { label: next.title, click: () => reveal("home") },
              { label: next.usageLabel, click: () => reveal("usage") },
              { type: "separator" },
              { label: next.quitLabel, click: () => Electron.app.quit() },
            ]);
            if (environment.platform === "linux") tray.setContextMenu(menu);
          }
          publish();
        }),
    }),
  );
});
