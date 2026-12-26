import * as NodeEvents from "node:events";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";
import type { DesktopTraySnapshot } from "@t3tools/contracts/ipc";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopConfig from "../../app/DesktopConfig.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import {
  SET_TRAY_SESSIONS_CHANNEL,
  TRAY_ACTION_CHANNEL,
  TRAY_PANEL_ACTION_CHANNEL,
} from "../channels.ts";

const mock = vi.hoisted(() => ({ electron: {} as Record<string, unknown> }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Electron's tray APIs have no in-memory implementation; this test drives the real IPC handlers against a stubbed electron module.
vi.mock("electron", () => ({
  get BrowserWindow() {
    return mock.electron.BrowserWindow;
  },
  get Tray() {
    return mock.electron.Tray;
  },
  get ipcMain() {
    return mock.electron.ipcMain;
  },
  get webContents() {
    return mock.electron.webContents;
  },
  get nativeImage() {
    return mock.electron.nativeImage;
  },
  get Menu() {
    return mock.electron.Menu;
  },
  get app() {
    return mock.electron.app;
  },
  get screen() {
    return mock.electron.screen;
  },
  get nativeTheme() {
    return mock.electron.nativeTheme;
  },
}));
import { installTraySessions } from "./traySessions.ts";

it.effect("isolates tray actions and releases windows, listeners, and close interception", () =>
  Effect.gen(function* () {
    class Contents extends NodeEvents.EventEmitter {
      id = 1;
      mainFrame = {};
      send = vi.fn();
      isDestroyed = () => false;
      setWindowOpenHandler = vi.fn();
    }
    class Window extends NodeEvents.EventEmitter {
      static instances: Window[] = [];
      static fromWebContents = () => main;
      webContents = new Contents();
      visible = false;
      destroyed = false;
      readonly options: Record<string, unknown>;
      constructor(options: Record<string, unknown> = {}) {
        super();
        this.options = options;
        Window.instances.push(this);
      }
      hide = () => {
        this.visible = false;
        this.emit("hide");
      };
      show = () => {
        this.visible = true;
        this.emit("show");
      };
      focus = vi.fn();
      restore = vi.fn();
      isMinimized = () => false;
      isVisible = () => this.visible;
      isDestroyed = () => this.destroyed;
      destroy = () => {
        this.destroyed = true;
      };
      loadURL = vi.fn(async () => undefined);
      setPosition = vi.fn();
      setSize = vi.fn();
    }
    class Tray extends NodeEvents.EventEmitter {
      static instances: Tray[] = [];
      destroyed = false;
      constructor() {
        super();
        Tray.instances.push(this);
      }
      destroy = () => {
        this.destroyed = true;
      };
      setImage = vi.fn();
      setToolTip = vi.fn();
      setContextMenu = vi.fn();
      popUpContextMenu = vi.fn();
      getBounds = () => ({ x: 1000, y: 750, width: 20, height: 20 });
    }
    const main = new Window();
    const ipcMain = new NodeEvents.EventEmitter();
    mock.electron = {
      BrowserWindow: Window,
      Tray,
      ipcMain,
      webContents: { fromId: () => main.webContents },
      nativeImage: { createFromBitmap: () => ({}) },
      Menu: { buildFromTemplate: (items: unknown) => items },
      app: { quit: vi.fn() },
      screen: {
        getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } }),
      },
      nativeTheme: Object.assign(new NodeEvents.EventEmitter(), {
        shouldUseDarkColorsForSystemIntegratedUI: false,
      }),
    };
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    const lifecycle = new Map<string, () => void>();
    const layers = Layer.mergeAll(
      Layer.succeed(
        DesktopIpc.DesktopIpc,
        DesktopIpc.make(
          {
            handle: (channel, handler) => {
              handlers.set(channel, handler);
            },
            removeHandler: (channel) => {
              handlers.delete(channel);
            },
            on: () => {},
            removeAllListeners: () => {},
          },
          (event) =>
            Effect.succeed(
              event.sender.id === main.webContents.id &&
                event.senderFrame === main.webContents.mainFrame,
            ),
        ),
      ),
      // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- ElectronApp wraps the native Electron lifecycle, which no in-memory layer can provide here.
      Layer.mock(ElectronApp.ElectronApp, {
        on: (name, listener) =>
          Effect.sync(() => {
            lifecycle.set(name, listener);
          }),
        onBeforeQuitForUpdate: (listener) =>
          Effect.sync(() => {
            lifecycle.set("update", listener);
          }),
      }),
      DesktopEnvironment.layer({
        dirname: "C:/app/dist-electron",
        platform: "win32",
        processArch: "x64",
        homeDirectory: "C:/Users/test",
        appVersion: "0.1.14",
        appPath: "C:/app",
        isPackaged: false,
        resourcesPath: "C:/app/resources",
        runningUnderArm64Translation: false,
      }).pipe(Layer.provide(Layer.mergeAll(Path.layer, DesktopConfig.layerTest({})))),
    );
    const snapshot: DesktopTraySnapshot = {
      enabled: true,
      dark: false,
      colors: null,
      closeToTray: true,
      title: "T3 Code",
      usageLabel: "Usage",
      emptyLabel: "Empty",
      previewLabel: "Preview",
      quitLabel: "Quit",
      preview: null,
      summary: [],
      trend: null,
      usage: [],
      sessions: [
        {
          key: "session-one",
          title: "A session",
          detail: "Local",
          status: "Working",
          urgent: false,
          activity: "working",
        },
      ],
    };
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installTraySessions();
        const invoke = (value: DesktopTraySnapshot, frame = main.webContents.mainFrame) =>
          Promise.resolve(
            handlers.get(SET_TRAY_SESSIONS_CHANNEL)!(
              { sender: { id: 1 }, senderFrame: frame },
              value,
            ),
          );
        const rejected = yield* Effect.promise(() =>
          invoke(snapshot, {}).then(
            () => false,
            () => true,
          ),
        );
        assert.isTrue(rejected);
        assert.equal(Tray.instances.length, 0);
        yield* Effect.promise(() => invoke(snapshot));
        const preventDefault = vi.fn();
        main.emit("close", { preventDefault });
        assert.equal(preventDefault.mock.calls.length, 1);
        Tray.instances[0]!.emit("click");
        const panel = Window.instances[1]!;
        assert.deepInclude(panel.options.webPreferences, {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        });
        const send = (sender: Contents, frame: object, action: string) =>
          ipcMain.emit(TRAY_PANEL_ACTION_CHANNEL, { sender, senderFrame: frame }, action);
        main.webContents.send.mockClear();
        send(main.webContents, main.webContents.mainFrame, "session-one");
        send(panel.webContents, {}, "session-one");
        send(panel.webContents, panel.webContents.mainFrame, "not-listed");
        assert.equal(main.webContents.send.mock.calls.length, 0);
        send(panel.webContents, panel.webContents.mainFrame, "session-one");
        assert.isTrue(
          main.webContents.send.mock.calls.some(
            ([channel, action]) => channel === TRAY_ACTION_CHANNEL && action === "session-one",
          ),
        );
        yield* Effect.promise(() => invoke({ ...snapshot, enabled: false }));
        assert.isTrue(panel.destroyed);
        assert.isTrue(Tray.instances[0]!.destroyed);
        assert.equal(ipcMain.listenerCount(TRAY_PANEL_ACTION_CHANNEL), 0);
        assert.equal(main.listenerCount("close"), 0);
        yield* Effect.promise(() => invoke(snapshot));
        lifecycle.get("update")!();
        assert.equal(main.listenerCount("close"), 0);
      }).pipe(Effect.provide(layers)),
    );
  }),
);
