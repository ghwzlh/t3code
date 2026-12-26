import * as EffectNodeCrypto from "@effect/platform-node/NodeCrypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- builds Lark AES-CBC test fixtures synchronously.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  botHomeThreadId,
  isBotThreadId,
  type BotCreateInput,
} from "@t3tools/contracts/bots";
import { isRoomMemberThreadId } from "@t3tools/contracts/rooms";
import { ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts/scheduledTask";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotConnectorService from "./BotConnectorService.ts";
import * as BotGateway from "./BotGateway.ts";
import * as BotService from "./BotService.ts";

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5",
};

const baseInput = (overrides: Partial<BotCreateInput> = {}): BotCreateInput => ({
  name: "Support helper",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection,
  runtimeMode: "approval-required",
  interactionMode: "default",
  ...overrides,
});

interface Harness {
  readonly createdThreads: Array<BotGateway.BotCreateThreadInput>;
  readonly sentMessages: Array<BotGateway.BotSendMessageInput>;
  readonly finalReplies: Map<string, string>;
  readonly tasks: Map<string, ScheduledTask>;
  readonly setEnabledCalls: Array<{ readonly id: string; readonly enabled: boolean }>;
  readonly activeThreads: Set<string>;
  readonly secrets: Map<string, Uint8Array>;
}

interface WithBotsOptions {
  readonly settings?: Parameters<typeof ServerSettings.ServerSettingsService.layerTest>[0];
}

const withBots = <A, E>(
  use: (
    harness: Harness,
  ) => Effect.Effect<
    A,
    E,
    | BotService.BotService
    | BotConnectorService.BotConnectorService
    | FileSystem.FileSystem
    | Path.Path
    | SqlClient.SqlClient
  >,
  options?: WithBotsOptions,
) =>
  Effect.gen(function* () {
    const createdThreads: Harness["createdThreads"] = [];
    const sentMessages: Harness["sentMessages"] = [];
    const finalReplies = new Map<string, string>();
    const tasks = new Map<string, ScheduledTask>();
    const setEnabledCalls: Harness["setEnabledCalls"] = [];
    const activeThreads = new Set<string>();
    const secrets = new Map<string, Uint8Array>();
    const now = "2026-12-15T00:00:00.000Z";
    const harness: Harness = {
      createdThreads,
      sentMessages,
      finalReplies,
      tasks,
      setEnabledCalls,
      activeThreads,
      secrets,
    };

    const gatewayLayer = Layer.succeed(
      BotGateway.BotGateway,
      BotGateway.BotGateway.of({
        createThread: (input) => Effect.sync(() => void createdThreads.push(input)),
        sendMessage: (input) =>
          Effect.sync(() => {
            sentMessages.push(input);
            return { runId: `run:${sentMessages.length}` as never };
          }),
        isThreadActive: (threadId) => Effect.succeed(activeThreads.has(threadId)),
        finalAssistantText: (_threadId, runId) => Effect.succeed(finalReplies.get(runId) ?? null),
      }),
    );

    const scheduledLayer = Layer.succeed(ScheduledTaskService.ScheduledTaskService, {
      list: () => Effect.succeed({ tasks: [...tasks.values()] }),
      find: (id: string) => Effect.succeed(tasks.get(id) ?? null),
      findSettled: (id: string) => Effect.succeed(tasks.get(id) ?? null),
      subscribeList: () => Stream.empty,
      upsert: (input: ScheduledTaskUpsertInput) =>
        Effect.sync(() => {
          const id = input.id ?? ScheduledTaskId.make(`task:${tasks.size + 1}`);
          const previous = tasks.get(id);
          const task: ScheduledTask = {
            id,
            title: input.title,
            prompt: input.prompt,
            enabled: input.enabled,
            schedule: input.schedule as ScheduledTask["schedule"],
            projectId: input.projectId,
            threadId: input.threadId ?? previous?.threadId ?? null,
            ...(input.threadMode === undefined ? {} : { threadMode: input.threadMode }),
            sendMode: input.sendMode ?? previous?.sendMode ?? "queue",
            workspaceStrategy: input.workspaceStrategy,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            createdBy: input.createdBy ?? "user",
            creationSource: input.creationSource ?? "web",
            createdAt: now,
            updatedAt: now,
            nextRunAt: null,
            lastRunAt: null,
            lastRunStatus: "never",
            lastRunError: null,
            runCount: 0,
            ...(input.botId === undefined ? {} : { botId: input.botId }),
            ...(input.botTriggerKey === undefined ? {} : { botTriggerKey: input.botTriggerKey }),
          };
          tasks.set(id, task);
          return { task };
        }),
      setEnabled: (input) =>
        Effect.sync(() => {
          setEnabledCalls.push({ id: input.id, enabled: input.enabled });
          const task = tasks.get(input.id);
          assert(task !== undefined);
          const next = { ...task, enabled: input.enabled };
          tasks.set(input.id, next);
          return { task: next };
        }),
      delete: (input) =>
        Effect.sync(() => {
          tasks.delete(input.id);
          return { id: input.id };
        }),
      deleteForThread: () => Effect.void,
      moveThreadTasks: () => Effect.void,
      runNow: () => Effect.die("unused in test"),
      rotateWebhookToken: () => Effect.die("unused in test"),
      listWebhookDeliveries: () => Effect.die("unused in test"),
      getWebhookDelivery: () => Effect.die("unused in test"),
      triggerWebhook: () => Effect.die("unused in test"),
    } satisfies ScheduledTaskService.ScheduledTaskService["Service"]);

    const managedFolderLayer = Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
      scratchRoot: Effect.succeedNone,
      relocateScratchProject: Effect.void,
      settledScratchRoot: Effect.succeedNone,
      ensureScratchProject: Effect.succeed({ projectId: ProjectId.make("project:scratch") }),
      isScratchProject: () => Effect.succeed(true),
      folderForThread: () => Effect.succeedNone,
      namedProjectsRoot: "/projects",
      createNamedProject: () => Effect.die("unused in test"),
    } satisfies ManagedProjectFolders.ManagedProjectFolders["Service"]);

    const botsLayer = BotService.layer.pipe(
      Layer.provideMerge(gatewayLayer),
      Layer.provideMerge(scheduledLayer),
      Layer.provideMerge(managedFolderLayer),
      Layer.provideMerge(
        ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-bots-test-" }),
      ),
      Layer.provideMerge(SqlitePersistence.layerMemory),
      Layer.provideMerge(Layer.merge(NodeServices.layer, EffectNodeCrypto.layer)),
    );
    const secretStoreLayer = Layer.succeed(
      ServerSecretStore.ServerSecretStore,
      ServerSecretStore.ServerSecretStore.of({
        get: (name) => {
          const value = secrets.get(name);
          return Effect.succeed(value === undefined ? Option.none() : Option.some(value));
        },
        set: (name, value) =>
          Effect.sync(() => {
            secrets.set(name, value);
          }),
        create: (name, value) =>
          Effect.sync(() => {
            secrets.set(name, value);
          }),
        getOrCreateRandom: (name, bytes) =>
          Effect.sync(() => {
            const existing = secrets.get(name);
            if (existing !== undefined) return existing;
            const next = new Uint8Array(bytes);
            secrets.set(name, next);
            return next;
          }),
        remove: (name) =>
          Effect.sync(() => {
            secrets.delete(name);
          }),
      }),
    );
    const settingsLayer = ServerSettings.ServerSettingsService.layerTest(options?.settings ?? {});
    const connectorLayer = BotConnectorService.layer.pipe(
      Layer.provide(Layer.mergeAll(botsLayer, settingsLayer, secretStoreLayer)),
    );
    const layer = Layer.mergeAll(botsLayer, connectorLayer);

    return yield* use(harness).pipe(Effect.provide(layer), Effect.scoped);
  });

const findTask = (harness: Harness, key: string) =>
  [...harness.tasks.values()].find((task) => task.botTriggerKey === key);

it.effect("templates match Orca's defaults, including cron expressions", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const { templates } = yield* bots.templates();
      assert.lengthOf(templates, 27);
      const support = templates.find((template) => template.id === "support");
      assert.equal(support?.schedules[0]?.cron, "0 9-17/2 * * 1-5");
      const email = templates.find((template) => template.id === "email-digest");
      assert.deepEqual(
        email?.schedules.map((item) => item.cron),
        ["0 9 * * 1-5", "0 14 * * 1-5"],
      );
      const cleanup = templates.find((template) => template.id === "backlog-cleanup");
      assert.equal(cleanup?.schedules[0]?.cron, "0 9 1 * *");
      const deploy = templates.find((template) => template.id === "deploy-watch");
      assert.equal(deploy?.events[0]?.source, "webhook");
      const pr = templates.find((template) => template.id === "pr-review");
      assert.deepEqual(pr?.schedules, []);
      assert.equal(pr?.events[0]?.event, "review_requested");
      const larkBug = templates.find((template) => template.id === "lark-bug-intake");
      assert.deepEqual(larkBug?.connectors, ["lark"]);
      assert.equal(larkBug?.events[0]?.source, "lark");
      assert.equal(larkBug?.events[0]?.event, "message");
      const larkIncident = templates.find((template) => template.id === "lark-incident-notes");
      assert.deepEqual(larkIncident?.connectors, ["lark"]);
      assert.equal(larkIncident?.events[0]?.event, "message");
      const larkMentions = templates.find((template) => template.id === "lark-mentions");
      assert.deepEqual(larkMentions?.connectors, ["lark"]);
      assert.equal(larkMentions?.events[0]?.event, "mentioned");
      assert.equal(harness.tasks.size, 0);
    }),
  ),
);

it.effect(
  "creating from a template follows Orca defaults: home files, paused schedules, event suggestions",
  () =>
    withBots((harness) =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const bot = yield* bots.create(baseInput({ templateId: "support" }));
        const expectedThread = botHomeThreadId(BotId.make(bot.id));
        assert.equal(bot.homeThreadId, expectedThread);
        assert.isTrue(isBotThreadId(bot.homeThreadId));
        assert.isFalse(isRoomMemberThreadId(bot.homeThreadId));
        assert.equal(bot.setup.template, "Support triage");
        assert.deepEqual(bot.setup.connectors, ["slack", "linear"]);
        assert.equal(bot.setup.schedulesOff.length, 1);
        assert.equal(bot.setup.eventsSuggested.length, 0);
        assert.equal(bot.homeProjectId, "project:scratch");

        // Files in the bot's home folder.
        for (const file of ["SOUL.md", "MEMORY.md", "AGENTS.md", "CLAUDE.md", "setup.json"]) {
          assert.isTrue(yield* fs.exists(path.join(bot.folderPath, file)));
        }
        assert.isTrue(
          yield* fs.exists(path.join(bot.folderPath, "skills", "issue-triage", "SKILL.md")),
        );
        assert.isTrue(
          yield* fs.exists(
            path.join(bot.folderPath, ".claude", "skills", "issue-triage", "SKILL.md"),
          ),
        );

        // Orca default: schedules exist but are turned off, with the same cron and prompt.
        assert.equal(harness.tasks.size, 1);
        const task = findTask(harness, "template:unanswered");
        assert(task !== undefined);
        assert.equal(task.enabled, false);
        assert.deepEqual(task.schedule, { type: "cron", expression: "0 9-17/2 * * 1-5" });
        assert.equal(task.botId, bot.id);
        assert.equal(task.threadId, bot.homeThreadId);
        assert.equal(task.projectId, "project:scratch");
        assert.match(task.title, /Support triage/u);
        assert.lengthOf(harness.createdThreads, 1);
        const launch = harness.createdThreads[0];
        assert.equal(launch?.folderPath, bot.folderPath);
        assert.equal(launch?.threadId, bot.homeThreadId);
        assert.match(launch?.initialMessage ?? "", /Support triage template/u);
      }),
    ),
);

it.effect("creation can enable a schedule and override its timing", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const bot = yield* bots.create(
        baseInput({
          name: "Dependency watcher",
          templateId: "dependency-updates",
          triggers: [
            {
              kind: "schedule",
              templateScheduleId: "weekly-check",
              cron: "0 10 * * 2",
              enabled: true,
            },
          ],
        }),
      );
      assert.equal(harness.tasks.size, 1);
      const task = findTask(harness, "template:weekly-check");
      assert(task !== undefined);
      assert.equal(task.enabled, true);
      assert.deepEqual(task.schedule, { type: "cron", expression: "0 10 * * 2" });
      assert.match(task.prompt, /security advisories/u);
      assert.deepEqual(bot.setup.schedulesOff, []);
    }),
  ),
);

it.effect("manual-only and scratch bots create no schedules", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const manual = yield* bots.create(
        baseInput({ name: "Manual support", templateId: "support", triggers: [] }),
      );
      assert.equal(harness.tasks.size, 0);
      assert.deepEqual(manual.setup.schedulesOff, []);
      assert.equal(manual.setup.eventsSuggested.length, 0);
      const scratch = yield* bots.create(baseInput({ name: "Scratch bot" }));
      assert.equal(harness.tasks.size, 0);
      assert.equal(scratch.setup.connectors.length, 0);
      assert.isUndefined(scratch.templateId);
    }),
  ),
);

it.effect("rejects an invalid cron, unknown template, or unknown skill", () =>
  withBots(() =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const badCron = yield* bots
        .create(
          baseInput({
            templateId: "dependency-updates",
            triggers: [
              {
                kind: "schedule",
                templateScheduleId: "weekly-check",
                cron: "not cron",
                enabled: true,
              },
            ],
          }),
        )
        .pipe(Effect.flip);
      assert.equal(badCron.code, "invalid_request");
      const badTemplate = yield* bots.create(baseInput({ templateId: "nope" })).pipe(Effect.flip);
      assert.equal(badTemplate.code, "invalid_request");
      const badSkill = yield* bots
        .create(baseInput({ templateId: "support", skills: ["no-such-skill"] }))
        .pipe(Effect.flip);
      assert.equal(badSkill.code, "invalid_request");
    }),
  ),
);

it.effect("bot threads and room member threads never overlap; tools refuse room threads", () =>
  withBots(() =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const bot = yield* bots.create(baseInput({ name: "Guard bot" }));
      const home = yield* bots.forThread(bot.homeThreadId);
      assert.equal(home?.bot.id, bot.id);
      assert.isNull(yield* bots.forThread("thread:room:abc:member:0"));
      assert.isNull(yield* bots.forThread("thread:ordinary"));
      assert.isTrue(isRoomMemberThreadId("thread:room:abc:member:0"));
      assert.isFalse(isBotThreadId("thread:room:abc:member:0"));
      // Creating a bot did not create a room role or room row.
      const roles = yield* bots.templates();
      assert(roles.templates.length > 0);
    }),
  ),
);

it.effect("items save with optimistic versions and owner answers wake the bot", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const bot = yield* bots.create(baseInput({ name: "Item bot" }));
      const created = yield* bots.itemSave({
        botId: bot.id,
        title: "Review flaky test",
        status: "needs_you",
        note: "The terminal test failed 4 times.",
        ask: {
          question: "Should I rerun the flaky test suite?",
          options: ["Yes", "No"],
          recommended: "Yes",
        },
        expectedVersion: 0,
      });
      assert.equal(created.version, 0);
      assert.equal(created.status, "needs_you");
      const updated = yield* bots.itemSave({
        botId: bot.id,
        itemId: created.id,
        note: "Reproduced twice.",
        expectedVersion: created.version,
      });
      assert.equal(updated.version, 1);
      const conflict = yield* bots
        .itemSave({ botId: bot.id, itemId: created.id, note: "stale", expectedVersion: 0 })
        .pipe(Effect.flip);
      assert.equal(conflict.code, "conflict");
      const staleAnswer = yield* bots
        .itemAnswer({ botId: bot.id, itemId: created.id, answer: "Yes", expectedVersion: 0 })
        .pipe(Effect.flip);
      assert.equal(staleAnswer.code, "conflict");
      const answered = yield* bots.itemAnswer({
        botId: bot.id,
        itemId: created.id,
        answer: "Yes, rerun it",
        expectedVersion: updated.version,
      });
      assert.equal(answered.status, "working");
      assert.isUndefined(answered.ask);
      assert.match(answered.note, /Owner answered: Yes, rerun it/u);
      assert.lengthOf(harness.sentMessages, 1);
      assert.match(harness.sentMessages[0]?.text ?? "", /Review flaky test/u);
      const listed = yield* bots.itemList({ botId: bot.id });
      assert.lengthOf(listed.items, 1);
      assert(listed.events.some((event) => event.kind === "answered" && event.actor === "owner"));
    }),
  ),
);

it.effect("pausing disables triggers, and removing deletes tasks and the home folder", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const fs = yield* FileSystem.FileSystem;
      const bot = yield* bots.create(
        baseInput({
          templateId: "dependency-updates",
          triggers: [{ kind: "schedule", templateScheduleId: "weekly-check", enabled: true }],
        }),
      );
      assert.equal(findTask(harness, "template:weekly-check")?.enabled, true);
      const paused = yield* bots.update({ botId: bot.id, paused: true });
      assert.equal(paused.paused, true);
      assert.equal(findTask(harness, "template:weekly-check")?.enabled, false);
      assert.deepEqual(harness.setEnabledCalls, [
        { id: findTask(harness, "template:weekly-check")!.id, enabled: false },
      ]);
      const blocked = yield* bots.chatSend({ botId: bot.id, text: "hello" }).pipe(Effect.flip);
      assert.equal(blocked.code, "conflict");
      const triggers = yield* bots.triggerList({ botId: bot.id });
      assert.lengthOf(triggers.triggers, 1);
      assert.equal(triggers.triggers[0]?.cron, "0 9 * * 1");
      yield* bots.remove(bot.id);
      assert.equal(harness.tasks.size, 0);
      assert.isFalse(yield* fs.exists(bot.folderPath));
      const missing = yield* bots.get(bot.id).pipe(Effect.flip);
      assert.equal(missing.code, "not_found");
    }),
  ),
);

it.effect(
  "turn-end memory sync keeps additions, restores deletions, and supports forget and undo",
  () =>
    withBots(() =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const bot = yield* bots.create(baseInput({ name: "Memory bot" }));
        const initial = yield* bots.memoryGet(bot.id);
        const updated = yield* bots.memoryUpdate({
          botId: bot.id,
          content: "# Memory\nfavorite color is blue\nuses Windows\n",
          expectedVersion: initial.version,
        });
        assert.equal(updated.version, initial.version + 1);

        // Simulate the bot editing MEMORY.md during a turn: deletes one fact and adds another.
        yield* fs.writeFileString(
          path.join(bot.folderPath, "MEMORY.md"),
          "# Memory\nfavorite color is blue\nprefers pnpm\n",
        );
        yield* bots.onRunTerminal(bot.id, "home");
        const afterSync = yield* bots.memoryGet(bot.id);
        assert.include(afterSync.memory, "uses Windows");
        assert.include(afterSync.memory, "prefers pnpm");
        const history = yield* bots.memoryHistory(bot.id);
        assert.equal(history.entries[0]?.action, "recorded");

        // Sanctioned forget is not restored on the next turn end.
        const forgotten = yield* bots.memoryForget(bot.id, "uses Windows");
        assert.equal(forgotten.removed, 1);
        yield* bots.onRunTerminal(bot.id, "home");
        const afterForget = yield* bots.memoryGet(bot.id);
        assert.notInclude(afterForget.memory, "uses Windows");

        // Undo restores the previous baseline and writes it to disk.
        const afterForgetHistory = yield* bots.memoryHistory(bot.id);
        const undoEntry = afterForgetHistory.entries.find((entry) => entry.action === "forgotten");
        assert(undoEntry !== undefined);
        const undone = yield* bots.memoryUndo({ botId: bot.id, historyId: undoEntry.id });
        assert.include(undone.memory, "uses Windows");
        const file = yield* fs.readFileString(path.join(bot.folderPath, "MEMORY.md"));
        assert.include(file, "uses Windows");
      }),
    ),
);

it.effect("event triggers from templates and custom sources are saved, toggled, and deleted", () =>
  withBots(() =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const bot = yield* bots.create(
        baseInput({
          name: "Review bot",
          templateId: "pr-review",
          triggers: [
            {
              kind: "event",
              templateEventId: "review-requested",
              target: "acme/widgets",
              enabled: true,
            },
          ],
        }),
      );
      assert.lengthOf(bot.setup.eventsSuggested, 0);
      const listed = yield* bots.triggerList({ botId: bot.id });
      const trigger = listed.triggers.find((item) => item.kind === "event");
      assert(trigger !== undefined);
      assert.equal(trigger.source, "github");
      assert.equal(trigger.event, "review_requested");
      assert.equal(trigger.target, "acme/widgets");
      assert.equal(trigger.enabled, true);
      yield* bots.triggerSetEnabled({ botId: bot.id, triggerId: trigger.id, enabled: false });
      const afterToggle = yield* bots.triggerList({ botId: bot.id });
      assert.equal(afterToggle.triggers.find((item) => item.id === trigger.id)?.enabled, false);
      const custom = yield* bots.eventTriggerSave({
        botId: bot.id,
        source: "slack",
        event: "message",
        prompt: "Read the message.",
        enabled: true,
      });
      assert.equal(custom.kind, "event");
      yield* bots.eventTriggerDelete({ botId: bot.id, triggerId: custom.id });
      const afterDelete = yield* bots.triggerList({ botId: bot.id });
      assert.isUndefined(afterDelete.triggers.find((item) => item.id === custom.id));
    }),
  ),
);

it.effect("connectors deliver matching events to the bot and reject wrong tokens or filters", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const connectors = yield* BotConnectorService.BotConnectorService;
      const bot = yield* bots.create(
        baseInput({
          name: "PR bot",
          triggers: [
            {
              kind: "event",
              source: "webhook",
              event: "review_requested",
              prompt: "Review this pull request.",
              target: "acme/widgets",
              enabled: true,
            },
          ],
        }),
      );
      const connector = yield* connectors.create({
        botId: bot.id,
        kind: "webhook",
        label: "GitHub",
      });
      const listed = yield* connectors.list({ botId: bot.id });
      assert.lengthOf(listed.connectors, 1);
      const token = connector.path.split("/").at(-1) ?? "";
      const hookId = `bot-connector:${connector.id}`;
      const badToken = yield* connectors.handleHook({
        hookId,
        token: "wrong",
        headers: {},
        query: "event=review_requested",
        bodyText: "{}",
      });
      assert.equal(badToken._tag, "not_found");

      const unfiltered = yield* connectors.handleHook({
        hookId,
        token,
        headers: {},
        query: "event=review_requested",
        bodyText: JSON.stringify({ repo: "other/repo", title: "A PR" }),
      });
      assert.deepEqual(unfiltered, { _tag: "accepted", matched: 0 });

      const matched = yield* connectors.handleHook({
        hookId,
        token,
        headers: {},
        query: "event=review_requested",
        bodyText: JSON.stringify({ repo: "acme/widgets", title: "Fix retries" }),
      });
      assert.deepEqual(matched, { _tag: "accepted", matched: 1 });
      assert.lengthOf(harness.sentMessages, 1);
      const sent = harness.sentMessages[0]?.text ?? "";
      assert.include(sent, "<bot name=");
      assert.include(sent, "Review this pull request.");
      assert.include(sent, "Fix retries");
      yield* connectors.remove({ botId: bot.id, connectorId: connector.id });
      assert.lengthOf((yield* connectors.list({ botId: bot.id })).connectors, 0);
    }),
  ),
);

it.effect(
  "gitlab connector verifies its token, normalizes merge request events and wakes triggers",
  () =>
    withBots((harness) =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const connectors = yield* BotConnectorService.BotConnectorService;
        const bot = yield* bots.create(
          baseInput({
            name: "Merge request bot",
            triggers: [
              {
                kind: "event",
                source: "gitlab",
                event: "merge_request_opened",
                prompt: "Review this merge request.",
                target: "acme/widgets",
                enabled: true,
              },
            ],
          }),
        );
        const connector = yield* connectors.create({
          botId: bot.id,
          kind: "gitlab",
          label: "GitLab",
        });
        const secret = "gitlab-webhook-secret";
        const secretName = `bot-connector-${Buffer.from(connector.id, "utf8").toString("base64url")}-webhook-secret`;
        harness.secrets.set(secretName, new TextEncoder().encode(secret));
        const hookId = `bot-connector:${connector.id}`;
        const body = JSON.stringify({
          object_kind: "merge_request",
          user: { username: "alice" },
          project: { path_with_namespace: "acme/widgets" },
          object_attributes: {
            action: "open",
            labels: [{ title: "bug" }],
          },
        });

        const wrongToken = yield* connectors.handleHook({
          hookId,
          token: connector.path.split("/").at(-1) ?? "",
          headers: { "x-gitlab-token": "wrong" },
          query: "",
          bodyText: body,
        });
        assert.equal(wrongToken._tag, "invalid");

        const matched = yield* connectors.handleHook({
          hookId,
          token: connector.path.split("/").at(-1) ?? "",
          headers: { "x-gitlab-token": secret, "x-gitlab-event-uuid": "delivery-1" },
          query: "",
          bodyText: body,
        });
        assert.deepEqual(matched, { _tag: "accepted", matched: 1 });
        assert.lengthOf(harness.sentMessages, 1);
        const sent = harness.sentMessages[0]?.text ?? "";
        assert.include(sent, "Review this merge request.");
        assert.include(sent, "acme/widgets");

        const replay = yield* connectors.handleHook({
          hookId,
          token: connector.path.split("/").at(-1) ?? "",
          headers: { "x-gitlab-token": secret, "x-gitlab-event-uuid": "delivery-1" },
          query: "",
          bodyText: body,
        });
        assert.deepEqual(replay, { _tag: "accepted", matched: 0 });
        assert.lengthOf(harness.sentMessages, 1);

        const otherProject = yield* connectors.handleHook({
          hookId,
          token: connector.path.split("/").at(-1) ?? "",
          headers: { "x-gitlab-token": secret, "x-gitlab-event-uuid": "delivery-2" },
          query: "",
          bodyText: body.replace("acme/widgets", "other/repo"),
        });
        assert.deepEqual(otherProject, { _tag: "accepted", matched: 0 });
      }),
    ),
);

it.effect(
  "lark connector answers url verification, validates tokens and wakes matching chats",
  () =>
    withBots(
      (harness) =>
        Effect.gen(function* () {
          const bots = yield* BotService.BotService;
          const connectors = yield* BotConnectorService.BotConnectorService;
          const sql = yield* SqlClient.SqlClient;
          const bot = yield* bots.create(
            baseInput({
              name: "Lark bot",
              triggers: [
                {
                  kind: "event",
                  source: "lark",
                  event: "message",
                  prompt: "Read this Lark message.",
                  target: "oc_chat1",
                  enabled: true,
                },
                {
                  kind: "event",
                  source: "lark",
                  event: "mentioned",
                  prompt: "You were mentioned in Lark.",
                  enabled: true,
                },
              ],
            }),
          );
          const connector = yield* connectors.create({
            botId: bot.id,
            kind: "lark",
            label: "Lark",
          });
          assert.equal(connector.path, "/api/hooks/bot-lark/events");
          yield* sql`
          UPDATE bot_connectors SET auth_status = 'connected', external_id = 'cli_test'
          WHERE connector_id = ${connector.id}
        `;

          const challenge = yield* connectors.handleHook({
            hookId: "bot-lark",
            token: "events",
            headers: {},
            query: "",
            bodyText: JSON.stringify({
              type: "url_verification",
              challenge: "challenge-token",
              token: "verify-me",
            }),
          });
          assert.deepEqual(challenge, {
            _tag: "json",
            status: 200,
            body: { challenge: "challenge-token" },
          });

          const badToken = yield* connectors.handleHook({
            hookId: "bot-lark",
            token: "events",
            headers: {},
            query: "",
            bodyText: JSON.stringify({
              header: { event_type: "im.message.receive_v1", token: "wrong", app_id: "cli_test" },
              event: {},
            }),
          });
          assert.equal(badToken._tag, "invalid");

          const messageBody = JSON.stringify({
            schema: "2.0",
            header: {
              event_type: "im.message.receive_v1",
              token: "verify-me",
              app_id: "cli_test",
            },
            event: {
              sender: { sender_type: "user", sender_id: { open_id: "ou_1" } },
              message: {
                chat_id: "oc_chat1",
                message_type: "text",
                content: JSON.stringify({ text: "hello from lark" }),
              },
            },
          });
          const matched = yield* connectors.handleHook({
            hookId: "bot-lark",
            token: "events",
            headers: {},
            query: "",
            bodyText: messageBody,
          });
          assert.deepEqual(matched, { _tag: "accepted", matched: 1 });
          assert.lengthOf(harness.sentMessages, 1);
          const sent = harness.sentMessages[0]?.text ?? "";
          assert.include(sent, "Read this Lark message.");
          assert.include(sent, "hello from lark");

          const wrongChat = yield* connectors.handleHook({
            hookId: "bot-lark",
            token: "events",
            headers: {},
            query: "",
            bodyText: messageBody.replace("oc_chat1", "oc_other"),
          });
          assert.deepEqual(wrongChat, { _tag: "accepted", matched: 0 });

          const mentioned = yield* connectors.handleHook({
            hookId: "bot-lark",
            token: "events",
            headers: {},
            query: "",
            bodyText: messageBody.replace(
              '"message_type":"text"',
              '"message_type":"text","mentions":[{"key":"@_user_1"}]',
            ),
          });
          assert.deepEqual(mentioned, { _tag: "accepted", matched: 1 });
          assert.lengthOf(harness.sentMessages, 2);
          assert.include(harness.sentMessages[1]?.text ?? "", "You were mentioned in Lark.");
        }),
      {
        settings: { botConnectors: { larkVerificationToken: "verify-me" } },
      },
    ),
);

it.effect("lark connector decrypts encrypted events and checks the request signature", () =>
  withBots(
    (harness) =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const connectors = yield* BotConnectorService.BotConnectorService;
        const sql = yield* SqlClient.SqlClient;
        const bot = yield* bots.create(
          baseInput({
            name: "Encrypted Lark bot",
            triggers: [
              {
                kind: "event",
                source: "feishu",
                event: "message",
                prompt: "Handle the encrypted message.",
                enabled: true,
              },
            ],
          }),
        );
        const connector = yield* connectors.create({
          botId: bot.id,
          kind: "lark",
          label: "Lark",
        });
        yield* sql`
          UPDATE bot_connectors SET auth_status = 'connected', external_id = 'cli_test'
          WHERE connector_id = ${connector.id}
        `;
        const encryptKey = "encrypt-key";
        const encrypt = (plaintext: string) => {
          const key = NodeCrypto.createHash("sha256").update(encryptKey).digest();
          const iv = NodeCrypto.randomBytes(16);
          const cipher = NodeCrypto.createCipheriv("aes-256-cbc", key, iv);
          const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
          return Buffer.concat([iv, encrypted]).toString("base64");
        };
        const plaintext = JSON.stringify({
          schema: "2.0",
          header: { event_type: "im.message.receive_v1", token: "verify-me", app_id: "cli_test" },
          event: {
            sender: { sender_type: "user", sender_id: { open_id: "ou_1" } },
            message: {
              chat_id: "oc_chat1",
              message_type: "text",
              content: JSON.stringify({ text: "secret hello" }),
            },
          },
        });
        const bodyText = JSON.stringify({ encrypt: encrypt(plaintext) });
        const timestamp = "1700000000";
        const nonce = "nonce-1";
        const signature = NodeCrypto.createHash("sha256")
          .update(`${timestamp}${nonce}${encryptKey}${bodyText}`)
          .digest("hex");

        const badSignature = yield* connectors.handleHook({
          hookId: "bot-lark",
          token: "events",
          headers: {
            "x-lark-request-timestamp": timestamp,
            "x-lark-request-nonce": nonce,
            "x-lark-signature": "deadbeef",
          },
          query: "",
          bodyText,
        });
        assert.equal(badSignature._tag, "invalid");

        const matched = yield* connectors.handleHook({
          hookId: "bot-lark",
          token: "events",
          headers: {
            "x-lark-request-timestamp": timestamp,
            "x-lark-request-nonce": nonce,
            "x-lark-signature": signature,
          },
          query: "",
          bodyText,
        });
        assert.deepEqual(matched, { _tag: "accepted", matched: 1 });
        assert.lengthOf(harness.sentMessages, 1);
        assert.include(harness.sentMessages[0]?.text ?? "", "secret hello");
      }),
    {
      settings: {
        botConnectors: {
          larkVerificationToken: "verify-me",
          larkEncryptKey: "encrypt-key",
        },
      },
    },
  ),
);

it.effect("lark connector authorize uses the selected region domain", () =>
  withBots(
    () =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const connectors = yield* BotConnectorService.BotConnectorService;
        const bot = yield* bots.create(baseInput({ name: "Lark region bot" }));
        const connector = yield* connectors.create({
          botId: bot.id,
          kind: "lark",
          label: "Lark",
        });
        const requested: Array<string> = [];
        const authorizeWithStubbedFetch = Effect.acquireUseRelease(
          Effect.sync(() => {
            const original = globalThis.fetch;
            globalThis.fetch = (async (input: Parameters<typeof globalThis.fetch>[0]) => {
              requested.push(
                typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
              );
              return new Response(JSON.stringify({ code: 0, msg: "ok" }), { status: 200 });
            }) as typeof globalThis.fetch;
            return original;
          }),
          () => connectors.authorize({ botId: bot.id, connectorId: connector.id }),
          (original) =>
            Effect.sync(() => {
              globalThis.fetch = original;
            }),
        );
        const result = yield* authorizeWithStubbedFetch;
        assert.deepEqual(result, { status: "connected" });
        assert.deepEqual(requested, [
          "https://open.larksuite.com/open-apis/auth/v3/tenant_access_token/internal",
        ]);
      }),
    {
      settings: {
        botConnectors: {
          larkRegion: "lark",
          larkAppId: "cli_test",
          larkAppSecret: "secret",
          larkVerificationToken: "verify-me",
        },
      },
    },
  ),
);

it.effect("lark connector authorize defaults to the Feishu China domain", () =>
  withBots(
    () =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const connectors = yield* BotConnectorService.BotConnectorService;
        const bot = yield* bots.create(baseInput({ name: "Feishu region bot" }));
        const connector = yield* connectors.create({
          botId: bot.id,
          kind: "lark",
          label: "Lark",
        });
        const requested: Array<string> = [];
        const authorizeWithStubbedFetch = Effect.acquireUseRelease(
          Effect.sync(() => {
            const original = globalThis.fetch;
            globalThis.fetch = (async (input: Parameters<typeof globalThis.fetch>[0]) => {
              requested.push(
                typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
              );
              return new Response(JSON.stringify({ code: 0, msg: "ok" }), { status: 200 });
            }) as typeof globalThis.fetch;
            return original;
          }),
          () => connectors.authorize({ botId: bot.id, connectorId: connector.id }),
          (original) =>
            Effect.sync(() => {
              globalThis.fetch = original;
            }),
        );
        const result = yield* authorizeWithStubbedFetch;
        assert.deepEqual(result, { status: "connected" });
        assert.deepEqual(requested, [
          "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
        ]);
      }),
    {
      settings: {
        botConnectors: {
          larkAppId: "cli_test",
          larkAppSecret: "secret",
          larkVerificationToken: "verify-me",
        },
      },
    },
  ),
);

it.effect("lark long connection events wake matching triggers without a verification token", () =>
  withBots(
    (harness) =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const connectors = yield* BotConnectorService.BotConnectorService;
        const bot = yield* bots.create(
          baseInput({
            name: "Lark long connection bot",
            triggers: [
              {
                kind: "event",
                source: "lark",
                event: "mentioned",
                prompt: "You were mentioned in Lark.",
                target: "oc_chat1",
                enabled: true,
              },
            ],
          }),
        );
        const connector = yield* connectors.create({
          botId: bot.id,
          kind: "lark",
          label: "Lark",
        });
        const authorizeWithStubbedFetch = Effect.acquireUseRelease(
          Effect.sync(() => {
            const original = globalThis.fetch;
            globalThis.fetch = (async () =>
              new Response(JSON.stringify({ code: 0, msg: "ok" }), {
                status: 200,
              })) as typeof globalThis.fetch;
            return original;
          }),
          () => connectors.authorize({ botId: bot.id, connectorId: connector.id }),
          (original) =>
            Effect.sync(() => {
              globalThis.fetch = original;
            }),
        );
        assert.deepEqual(yield* authorizeWithStubbedFetch, { status: "connected" });

        const envelope = {
          schema: "2.0",
          header: { event_type: "im.message.receive_v1", app_id: "cli_test" },
          event: {
            sender: { sender_type: "user", sender_id: { open_id: "ou_1" } },
            message: {
              chat_id: "oc_chat1",
              message_type: "text",
              content: JSON.stringify({ text: "hello over the long connection" }),
              mentions: [{ key: "@_user_1" }],
            },
          },
        };
        assert.deepEqual(yield* connectors.handleLarkLongConnectionEvent(envelope), { matched: 1 });
        assert.lengthOf(harness.sentMessages, 1);
        const sent = harness.sentMessages[0]?.text ?? "";
        assert.include(sent, "You were mentioned in Lark.");
        assert.include(sent, "hello over the long connection");

        const otherApp = {
          ...envelope,
          header: { event_type: "im.message.receive_v1", app_id: "cli_other" },
        };
        assert.deepEqual(yield* connectors.handleLarkLongConnectionEvent(otherApp), {
          matched: 0,
        });
        assert.lengthOf(harness.sentMessages, 1);
      }),
    {
      settings: {
        botConnectors: {
          larkEventMode: "longConnection",
          larkAppId: "cli_test",
          larkAppSecret: "secret",
        },
      },
    },
  ),
);

it.effect("lark replies are delivered to the originating chat when the bot run finishes", () =>
  withBots(
    (harness) =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const connectors = yield* BotConnectorService.BotConnectorService;
        const sql = yield* SqlClient.SqlClient;
        const bot = yield* bots.create(
          baseInput({
            name: "Lark reply bot",
            triggers: [
              {
                kind: "event",
                source: "lark",
                event: "message",
                prompt: "Answer in Lark.",
                target: "oc_chat1",
                enabled: true,
              },
            ],
          }),
        );
        const connector = yield* connectors.create({
          botId: bot.id,
          kind: "lark",
          label: "Lark",
        });
        yield* sql`
          UPDATE bot_connectors SET auth_status = 'connected', external_id = 'cli_test'
          WHERE connector_id = ${connector.id}
        `;
        const envelope = (messageId: string | undefined) => ({
          schema: "2.0",
          header: { event_type: "im.message.receive_v1", app_id: "cli_test" },
          event: {
            sender: { sender_type: "user", sender_id: { open_id: "ou_1" } },
            message: {
              chat_id: "oc_chat1",
              ...(messageId === undefined ? {} : { message_id: messageId }),
              message_type: "text",
              content: JSON.stringify({ text: "ping" }),
            },
          },
        });

        assert.deepEqual(yield* connectors.handleLarkLongConnectionEvent(envelope("om_in_1")), {
          matched: 1,
        });
        harness.finalReplies.set("run:1", "pong from the agent");

        const requests: Array<{
          readonly url: string;
          readonly body: string;
          readonly authorization: string;
        }> = [];
        const deliver = (runId: string) =>
          Effect.acquireUseRelease(
            Effect.sync(() => {
              const original = globalThis.fetch;
              globalThis.fetch = (async (
                input: Parameters<typeof globalThis.fetch>[0],
                init?: Parameters<typeof globalThis.fetch>[1],
              ) => {
                const url =
                  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                requests.push({
                  url,
                  body: typeof init?.body === "string" ? init.body : "",
                  authorization: new Headers(init?.headers).get("authorization") ?? "",
                });
                if (url.endsWith("/open-apis/auth/v3/tenant_access_token/internal")) {
                  return new Response(
                    JSON.stringify({
                      code: 0,
                      msg: "ok",
                      tenant_access_token: "t-token",
                      expire: 7200,
                    }),
                    { status: 200 },
                  );
                }
                return new Response(
                  JSON.stringify({ code: 0, msg: "success", data: { message_id: "om_reply" } }),
                  { status: 200 },
                );
              }) as typeof globalThis.fetch;
              return original;
            }),
            () =>
              connectors.deliverLarkRunReply({
                threadId: bot.homeThreadId,
                runId: runId as never,
              }),
            (original) =>
              Effect.sync(() => {
                globalThis.fetch = original;
              }),
          );

        yield* deliver("run:1");
        assert.lengthOf(requests, 2);
        assert.equal(
          requests[0]?.url,
          "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
        );
        assert.equal(
          requests[1]?.url,
          "https://open.feishu.cn/open-apis/im/v1/messages/om_in_1/reply",
        );
        assert.equal(requests[1]?.authorization, "Bearer t-token");
        assert.deepEqual(JSON.parse(requests[1]?.body ?? "{}"), {
          msg_type: "interactive",
          content: JSON.stringify({
            schema: "2.0",
            body: {
              elements: [{ tag: "markdown", content: "pong from the agent" }],
            },
          }),
        });

        yield* deliver("run:1");
        assert.lengthOf(requests, 2);

        assert.deepEqual(yield* connectors.handleLarkLongConnectionEvent(envelope("om_in_2")), {
          matched: 1,
        });
        harness.finalReplies.set("run:2", "[[NO_REPLY]]");
        yield* deliver("run:2");
        assert.lengthOf(requests, 2);

        assert.deepEqual(yield* connectors.handleLarkLongConnectionEvent(envelope(undefined)), {
          matched: 1,
        });
        harness.finalReplies.set("run:3", "sent without a source message");
        yield* deliver("run:3");
        assert.lengthOf(requests, 3);
        assert.equal(
          requests[2]?.url,
          "https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id",
        );
        assert.deepEqual(JSON.parse(requests[2]?.body ?? "{}"), {
          receive_id: "oc_chat1",
          msg_type: "interactive",
          content: JSON.stringify({
            schema: "2.0",
            body: {
              elements: [{ tag: "markdown", content: "sent without a source message" }],
            },
          }),
        });
      }),
    {
      settings: {
        botConnectors: {
          larkEventMode: "longConnection",
          larkAppId: "cli_test",
          larkAppSecret: "secret",
        },
      },
    },
  ),
);

it.effect("maintenance runs launch role-tagged chat threads and suggestions can be started", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const bot = yield* bots.create(baseInput({ name: "Lookaround bot" }));
      const look = yield* bots.maintenanceRun({ botId: bot.id, kind: "look_around" });
      const lookLaunch = harness.createdThreads.find((item) => item.threadId === look.threadId);
      assert.equal(lookLaunch?.interactionMode, "plan");
      assert.match(lookLaunch?.initialMessage ?? "", /read-only look-around/u);
      const membership = yield* bots.forThread(look.threadId);
      assert.equal(membership?.role, "look-around");
      yield* bots.addSuggestion(bot.id, {
        title: "Review stale PR",
        why: "It has been open for 10 days.",
        ask: "Should I summarize it?",
      });
      const suggestions = yield* bots.suggestionsList(bot.id);
      assert.lengthOf(suggestions.suggestions, 1);
      yield* bots.suggestionAction({
        botId: bot.id,
        suggestionId: suggestions.suggestions[0]!.id,
        action: "start",
      });
      assert.lengthOf((yield* bots.suggestionsList(bot.id)).suggestions, 0);
      const items = yield* bots.itemList({ botId: bot.id });
      assert.equal(items.items[0]?.title, "Review stale PR");
      const tidy = yield* bots.maintenanceRun({ botId: bot.id, kind: "tidy" });
      assert.equal((yield* bots.forThread(tidy.threadId))?.role, "tidy");
    }),
  ),
);

it.effect("closing an item is guarded by linked work until forced with a reason", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const bot = yield* bots.create(baseInput({ name: "Guard items bot" }));
      harness.activeThreads.add("thread:linked-active");
      const item = yield* bots.itemSave({
        botId: bot.id,
        title: "Wait for linked thread",
        status: "working",
        links: [{ kind: "thread", ref: "thread:linked-active" }],
      });
      const blocked = yield* bots
        .itemSave({ botId: bot.id, itemId: item.id, status: "done", expectedVersion: item.version })
        .pipe(Effect.flip);
      assert.equal(blocked.code, "conflict");
      assert.include(blocked.message, "thread:linked-active");
      const forcedNoReason = yield* bots
        .itemSave({
          botId: bot.id,
          itemId: item.id,
          status: "done",
          closeForce: true,
          expectedVersion: item.version,
        })
        .pipe(Effect.flip);
      assert.equal(forcedNoReason.code, "conflict");
      const forced = yield* bots.itemSave({
        botId: bot.id,
        itemId: item.id,
        status: "done",
        closeForce: true,
        closeReason: "Owner accepted the partial result",
        expectedVersion: item.version,
      });
      assert.equal(forced.status, "done");
      const events = yield* bots.itemList({ botId: bot.id, includeClosed: true });
      assert(
        events.events.some((event) => event.text.includes("Owner accepted the partial result")),
      );

      // Enabled automation links block closing; disabled automations do not.
      harness.tasks.set("task:enabled", {
        id: ScheduledTaskId.make("task:enabled"),
        title: "Daily check",
        prompt: "check",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: "project:scratch" as never,
        threadId: null,
        sendMode: "queue",
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "web",
        createdAt: "2026-12-15T00:00:00.000Z",
        updatedAt: "2026-12-15T00:00:00.000Z",
        nextRunAt: null,
        lastRunAt: null,
        lastRunStatus: "never",
        lastRunError: null,
        runCount: 0,
        botId: bot.id,
      });
      const automated = yield* bots.itemSave({
        botId: bot.id,
        title: "Waiting on automation",
        status: "working",
        links: [{ kind: "scheduled_task", ref: "task:enabled" }],
      });
      const autoBlocked = yield* bots
        .itemSave({
          botId: bot.id,
          itemId: automated.id,
          status: "done",
          expectedVersion: automated.version,
        })
        .pipe(Effect.flip);
      assert.equal(autoBlocked.code, "conflict");

      const cancelNoReason = yield* bots
        .itemSave({
          botId: bot.id,
          itemId: automated.id,
          status: "canceled",
          expectedVersion: automated.version,
        })
        .pipe(Effect.flip);
      assert.equal(cancelNoReason.code, "invalid_request");
      const canceled = yield* bots.itemSave({
        botId: bot.id,
        itemId: automated.id,
        status: "canceled",
        closeReason: "No longer needed",
        expectedVersion: automated.version,
      });
      assert.equal(canceled.status, "canceled");
    }),
  ),
);

it.effect("waiting items without an automation get one check-back wake after three days", () =>
  withBots((harness) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const sql = yield* SqlClient.SqlClient;
      const bot = yield* bots.create(baseInput({ name: "Check-back bot" }));
      const waiting = yield* bots.itemSave({
        botId: bot.id,
        title: "Waiting on an answer",
        status: "waiting",
        note: "Waiting for the vendor",
      });
      const linked = yield* bots.itemSave({
        botId: bot.id,
        title: "Waiting with automation",
        status: "waiting",
        links: [{ kind: "scheduled_task", ref: "task:later" }],
      });
      const old = "2026-12-01T00:00:00.000Z";
      yield* sql`UPDATE bot_items SET waiting_since_at = ${old}`;
      const first = yield* bots.itemsCheckBack();
      assert.equal(first.checked, 1);
      assert.lengthOf(harness.sentMessages, 1);
      const wake = harness.sentMessages[0]?.text ?? "";
      assert.include(wake, "Check-back");
      assert.include(wake, waiting.title);
      const listed = yield* bots.itemList({ botId: bot.id });
      const events = listed.events.filter((event) => event.kind === "comment");
      assert.lengthOf(events, 1);
      assert.include(events[0]?.text ?? "", "Check-back");
      const second = yield* bots.itemsCheckBack();
      assert.equal(second.checked, 0);
      assert.lengthOf(harness.sentMessages, 1);
      assert.isTrue(listed.items.some((item) => item.id === linked.id));
    }),
  ),
);
