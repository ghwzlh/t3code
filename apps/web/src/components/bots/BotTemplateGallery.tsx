import { localizeBotTemplate } from "@t3tools/client-runtime/state/bots";
import type { BotTemplateCategory, BotTemplateSummary } from "@t3tools/contracts/bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  AtSignIcon,
  BookOpenIcon,
  BotIcon,
  BugIcon,
  CalendarClockIcon,
  CalendarDaysIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleXIcon,
  CloudUploadIcon,
  CodeXmlIcon,
  FileTextIcon,
  FolderOpenIcon,
  HeadphonesIcon,
  InboxIcon,
  ListChecksIcon,
  ListFilterIcon,
  MailIcon,
  MessageSquareIcon,
  NotebookPenIcon,
  PackageIcon,
  PenLineIcon,
  PlugIcon,
  PlusIcon,
  RadioTowerIcon,
  RepeatIcon,
  ReplyIcon,
  RocketIcon,
  ScrollTextIcon,
  SearchIcon,
  ShieldCheckIcon,
  TagIcon,
  TimerIcon,
  UserIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { botTemplates } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { NewBotDialog } from "./NewBotDialog";

const categories = {
  coding: { icon: CodeXmlIcon, color: "bg-blue-500/10 text-blue-600 dark:text-blue-400" },
  releases: { icon: RocketIcon, color: "bg-violet-500/10 text-violet-600 dark:text-violet-400" },
  support: { icon: HeadphonesIcon, color: "bg-teal-500/10 text-teal-600 dark:text-teal-400" },
  planning: { icon: FileTextIcon, color: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  ops: { icon: RadioTowerIcon, color: "bg-rose-500/10 text-rose-600 dark:text-rose-400" },
  personal: { icon: UserIcon, color: "bg-sky-500/10 text-sky-600 dark:text-sky-400" },
} satisfies Record<BotTemplateCategory, unknown>;

const connectorNames: Record<string, string> = {
  github: "GitHub",
  gitlab: "GitLab",
  google: "Google",
  lark: "Lark",
  linear: "Linear",
  slack: "Slack",
};

const templateIcons: Record<string, typeof BotIcon> = {
  "pr-review": PullRequestGlyph.pullRequest,
  "bug-investigation": BugIcon,
  "dependency-updates": PackageIcon,
  "unreviewed-work": ListChecksIcon,
  "workspace-cleanup": FolderOpenIcon,
  "security-check": ShieldCheckIcon,
  "release-notes": ScrollTextIcon,
  "ci-failures": CircleXIcon,
  "deploy-watch": CloudUploadIcon,
  feedback: MessageSquareIcon,
  "lark-mentions": AtSignIcon,
  "lark-bug-intake": InboxIcon,
  "lark-incident-notes": TimerIcon,
  "bug-intake": InboxIcon,
  "issue-triage": TagIcon,
  "docs-upkeep": BookOpenIcon,
  "spec-drafts": PenLineIcon,
  "backlog-cleanup": ListFilterIcon,
  "incident-notes": TimerIcon,
  "oncall-handoff": RepeatIcon,
  followup: ReplyIcon,
  standup: NotebookPenIcon,
  "email-digest": MailIcon,
  "meeting-prep": CalendarDaysIcon,
};

function TemplateIcon({ template }: { template: BotTemplateSummary }) {
  const { icon, color } = categories[template.category];
  const Icon = templateIcons[template.id] ?? icon;
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", color)}>
      <Icon className="size-5" />
    </span>
  );
}

export function BotTemplateGallery({
  environmentId,
  onCreated,
}: {
  environmentId: EnvironmentId;
  onCreated: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(botTemplates({ environmentId, input: {} }));
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<BotTemplateCategory | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BotTemplateSummary | "blank" | null>(null);
  const labels = {
    coding: gt`Coding`,
    releases: gt`Releases`,
    support: gt`Support`,
    planning: gt`Planning`,
    ops: gt`Operations`,
    personal: gt`Personal`,
  };
  const source = query.data?.templates ?? [];
  const templates = source.map((template) => localizeBotTemplate(template, m));
  const filters = [...new Set(templates.map((template) => template.category))];
  const term = search.trim().toLowerCase();
  const matches = templates.filter(
    (item, index) =>
      (!category || item.category === category) &&
      (!term ||
        [
          item.name,
          item.line,
          source[index]?.name,
          source[index]?.line,
          labels[item.category],
          ...item.connectors,
        ].some((value) => value?.toLowerCase().includes(term))),
  );
  const selected = matches.find((item) => item.id === selectedId) ?? matches[0];
  return (
    <div className="@container mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            selectedId && selected && "@max-[52rem]:hidden",
          )}
        >
          <div className="space-y-4 px-4 pt-5 pb-2 @sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight">{gt`Bot templates`}</h2>
              <Button size="sm" variant="outline" onClick={() => setDraft("blank")}>
                <PlusIcon />
                {gt`Blank bot`}
              </Button>
            </div>
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon className="text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={gt`Search templates`}
                placeholder={gt`Search templates`}
                value={search}
                onChange={(event) => {
                  setSearch(event.currentTarget.value);
                  setSelectedId(null);
                }}
              />
              {search && (
                <InputGroupAddon align="inline-end">
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={gt`Clear search`}
                    onClick={() => setSearch("")}
                  >
                    <XIcon />
                  </Button>
                </InputGroupAddon>
              )}
            </InputGroup>
            <div className="flex flex-wrap gap-1">
              {[null, ...filters].map((value) => (
                <button
                  key={value ?? "all"}
                  type="button"
                  aria-pressed={category === value}
                  className="cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-ring aria-pressed:bg-foreground aria-pressed:text-background"
                  onClick={() => {
                    setCategory(value);
                    setSelectedId(null);
                  }}
                >
                  {value ? labels[value] : gt`All`}
                </button>
              ))}
            </div>
          </div>
          <div key={category} className="min-h-0 flex-1 overflow-y-auto px-2 pb-5 @sm:px-4">
            {query.error && (
              <p role="alert" className="p-3 text-sm text-destructive">
                {query.error}
              </p>
            )}
            {!matches.length && !query.error && (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {query.isPending ? gt`Loading...` : gt`No templates found`}
              </p>
            )}
            {filters.map((group) => {
              const rows = matches.filter((item) => item.category === group);
              if (!rows.length) return null;
              return (
                <section key={group}>
                  <h3 className="sticky top-0 z-10 bg-background px-2 py-2 text-xs font-medium text-muted-foreground">
                    {labels[group]}
                  </h3>
                  {rows.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      aria-pressed={selected?.id === item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-3 rounded-xl p-2.5 text-left hover:bg-muted/60 focus-visible:outline-ring focus-visible:-outline-offset-2",
                        selected?.id === item.id &&
                          "@min-[52rem]:bg-primary/8 @min-[52rem]:hover:bg-primary/10",
                      )}
                    >
                      <TemplateIcon template={item} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{item.name}</span>
                        <span className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">
                          {item.line}
                        </span>
                      </span>
                      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/60" />
                    </button>
                  ))}
                </section>
              );
            })}
          </div>
        </div>
        {selected && (
          <aside
            key={selected.id}
            className={cn(
              "flex min-w-0 flex-1 flex-col @min-[52rem]:w-[39%] @min-[52rem]:flex-none @min-[52rem]:border-l @min-[52rem]:border-border/70",
              !selectedId && "@max-[52rem]:hidden",
            )}
          >
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 @sm:p-6">
              <div className="@min-[52rem]:hidden">
                <Button size="sm" variant="ghost-muted" onClick={() => setSelectedId(null)}>
                  <ArrowLeftIcon />
                  {gt`Bot templates`}
                </Button>
              </div>
              <div className="flex items-center gap-3">
                <TemplateIcon template={selected} />
                <h3 className="text-lg font-semibold tracking-tight">{selected.name}</h3>
              </div>
              <p className="text-sm leading-relaxed">{selected.line}</p>
              <div className="space-y-2 rounded-xl border border-border/60 bg-muted/50 p-4 text-sm leading-relaxed">
                <h4 className="flex items-center gap-2 font-medium">
                  <BotIcon className="size-4" />
                  {gt`First chat`}
                </h4>
                <p className="text-muted-foreground">{selected.firstChat}</p>
              </div>
              {[
                {
                  icon: PlugIcon,
                  label: gt`Connectors`,
                  lines: selected.connectors.map((id) => connectorNames[id] ?? id),
                },
                {
                  icon: CalendarClockIcon,
                  label: gt`Schedules`,
                  lines: selected.schedules.map(
                    (schedule) => schedule.when + " (" + schedule.cron + ")",
                  ),
                },
                {
                  icon: ZapIcon,
                  label: gt`Event automations (set up in the first chat)`,
                  lines: selected.events.map((event) => event.name),
                },
              ].map(
                ({ icon: Icon, label, lines }) =>
                  lines.length > 0 && (
                    <div key={label} className="space-y-1.5 text-sm">
                      <h4 className="flex items-center gap-2 font-medium">
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        {label}
                      </h4>
                      <p className="text-muted-foreground">{lines.join(" · ")}</p>
                    </div>
                  ),
              )}
              {selected.needsSetup && (
                <p className="text-xs leading-5 text-muted-foreground">{selected.needsSetup}</p>
              )}
            </div>
            <div className="grid border-t border-border/60 px-6 py-4">
              <Button onClick={() => setDraft(selected)}>
                <CheckIcon />
                {gt`Use template`}
              </Button>
            </div>
          </aside>
        )}
      </div>
      {draft && (
        <NewBotDialog
          environmentId={environmentId}
          template={draft === "blank" ? undefined : draft}
          onClose={() => setDraft(null)}
          onCreated={onCreated}
        />
      )}
    </div>
  );
}
