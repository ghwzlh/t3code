import type { BotTemplateSummary } from "@t3tools/contracts/bots";
import { mSource, msg, type M } from "gt-i18n";

// Match the server's exact wording so a newer server can change a template without showing stale instructions.
const messages = [
  msg("Pull request review"),
  msg("Reviews pull requests you're asked to review and lists risky changes."),
  msg(
    "Asks which repos to cover, reviews pull requests waiting on your review and posts findings here with file and line. It doesn't comment on GitHub until you say it can.",
  ),
  msg("When you're asked to review a pull request: review it and post here"),

  msg("Bug investigation"),
  msg("Reproduces a reported bug and finds where it starts."),
  msg(
    "Give it a bug report or issue link. It starts an agent in a new workspace that writes down how to reproduce it, then reports the cause. It writes a fix only after you agree.",
  ),
  msg("When an issue is assigned to you: investigate it"),

  msg("Dependency updates"),
  msg("Checks for outdated and vulnerable packages and proposes upgrades."),
  msg(
    "Lists outdated and vulnerable packages in a repo you pick, most urgent first. After you agree, an agent opens one pull request per group.",
  ),
  msg("Mondays at 9 AM"),
  msg("New advisories and major versions"),

  msg("Unreviewed agent work"),
  msg("A daily list of finished agent work nobody has looked at yet."),
  msg(
    "Lists workspaces whose agent finished with changes you haven't reviewed or turned into a pull request.",
  ),
  msg("Weekdays at 9 AM"),
  msg("Finished work waiting for review"),

  msg("Workspace cleanup"),
  msg("Finds finished or abandoned workspaces and offers to remove them."),
  msg(
    "Lists workspaces whose pull request merged or that haven't changed in two weeks, with any uncommitted changes. It removes only the ones you pick.",
  ),
  msg("Fridays at 4 PM"),
  msg("Workspaces ready to remove"),

  msg("Security check"),
  msg("Looks at merged changes for leaked secrets and risky code."),
  msg(
    "Reviews last week's merged pull requests in a repo you pick and lists anything that needs a second look, with file and line.",
  ),
  msg("When a pull request merges: check it"),
  msg("The week's merged changes"),

  msg("Release readiness"),
  msg("Tracks what's blocking the next release."),
  msg(
    "Keeps a short readiness list: failing checks, pull requests waiting for review, open blockers.",
  ),
  msg("Readiness list"),

  msg("Release notes"),
  msg("Drafts the next release's notes from merged pull requests."),
  msg(
    "Finds the last release tag and drafts notes in three groups: new, fixed, changed. You edit them here.",
  ),

  msg("CI failures"),
  msg("Explains failed checks and keeps a list of flaky ones."),
  msg(
    "Reads the last two weeks of check runs and lists the flaky ones, then explains each failing check on your open pull requests. It starts a fix only after you agree.",
  ),
  msg("When a check fails: say whether it's flaky or real"),
  msg("Flaky checks"),
  msg(
    "GitHub can't filter failures by branch yet, so this bot looks at every failure in the repo and skips the ones that don't matter. Each one costs a turn.",
  ),

  msg("Deploy watch"),
  msg("Posts what changed in each deploy and flags failed ones."),
  msg(
    "Gives you an automation address for your deploy tool to call, then summarizes each deploy from the pull requests it shipped.",
  ),
  msg("When your deploy tool calls: summarize the deploy"),
  msg("No deploy-tool connector: you add the automation's address to your deploy tool by hand."),

  msg("Support triage"),
  msg("Keeps a list of questions nobody has answered."),
  msg(
    "Lists unanswered questions in the Slack channels you pick, with links, and notes which already have an issue.",
  ),
  msg("Weekdays, every 2 hours from 9 AM to 5 PM"),
  msg("Unanswered questions"),

  msg("Feedback digest"),
  msg("Turns feedback into a weekly list of themes."),
  msg(
    "Groups the last month of feedback in the channels you pick into themes, with counts and quotes.",
  ),
  msg("Themes of the week"),

  msg("Bug report intake"),
  msg("Turns bug reports in Slack into tracked issues with repro steps."),
  msg(
    "Reads the channel you pick and drafts an issue for each new bug report. It files them only after you approve.",
  ),
  msg("When someone posts in your bugs channel: draft an issue"),

  msg("GitHub issue triage"),
  msg("Labels new issues, finds duplicates and asks for missing details."),
  msg(
    "Goes through the last week of new issues in a repo you pick and proposes labels and duplicates here.",
  ),
  msg("When an issue is opened: propose labels and duplicates"),

  msg("Project briefing"),
  msg("A weekly brief on the projects you pick."),
  msg("Writes what changed, what's blocked and what needs a decision for the projects you pick."),
  msg("Fridays at 3 PM"),
  msg("The brief"),

  msg("Docs upkeep"),
  msg("Flags docs that no longer match merged code."),
  msg("Reads last week's merged pull requests and lists docs pages that now say something wrong."),
  msg("Wednesdays at 10 AM"),
  msg("Docs to update"),

  msg("Spec drafting"),
  msg("Turns a discussion into a short spec you can share."),
  msg(
    "Give it a Slack thread or a doc. It drafts a one-page spec and asks about anything left open.",
  ),

  msg("Backlog cleanup"),
  msg("Finds stale, duplicate and unowned issues."),
  msg(
    "Lists issues untouched for 60 days, likely duplicates and issues with no owner, for a team you pick.",
  ),
  msg("1st of each month at 9 AM"),
  msg("Cleanup list"),

  msg("Incident notes"),
  msg("Keeps a timeline in an incident channel and drafts the write-up."),
  msg(
    "Follows the incident channel you pick and its threads, keeps a timestamped timeline, and drafts a blameless write-up when it's over.",
  ),
  msg("When someone posts in an incident channel: add it to the timeline"),

  msg("On-call handoff"),
  msg("A weekly summary of alerts, incidents and open follow-ups."),
  msg("Reads your alert channel and incident issues from the past week and writes the handoff."),
  msg("Handoff"),
  msg("No paging-tool connector: it reads alerts only where they're posted in Slack."),

  msg("Replies you owe"),
  msg("Reminds you of replies you still owe."),
  msg(
    "Finds questions to you with no reply, and things you said you'd do, in Slack threads and issue comments.",
  ),
  msg("Daily at 4 PM"),
  msg("What you still owe"),

  msg("Daily standup notes"),
  msg("What you and your agents did yesterday, and what's next."),
  msg(
    "Writes yesterday's notes from your workspaces, merged pull requests and moved issues. You copy them where your team reads them.",
  ),
  msg("Standup notes"),

  msg("Email digest"),
  msg("Twice a day, the emails that need a reply from you."),
  msg(
    "Reads today's inbox and lists emails that need your reply, newest first. It never sends email.",
  ),
  msg("Emails that need you"),
  msg("Weekdays at 2 PM"),

  msg("Meeting prep"),
  msg("Before each meeting, the issues, pull requests and docs it's about."),
  msg("Looks at today's calendar and writes a short prep note for each meeting."),
  msg("15 minutes before a meeting: prep note"),

  msg("Lark bug intake"),
  msg("Turns bug reports in Lark into tracked issue drafts."),
  msg(
    "Reads the Lark chat you pick and drafts an issue with repro steps for each new bug report. It files them only after you approve.",
  ),
  msg("When someone posts a bug in your Lark chat: draft an issue"),
  msg(
    "Lark events only wake this bot here: it drafts issues in Home Chat and never posts back to Lark. Add a Lark connector, authorize it in Settings → Bot connectors, and set the chat ID as the target.",
  ),

  msg("Lark incident notes"),
  msg("Keeps a timeline from an incident chat in Lark and drafts the write-up."),
  msg(
    "Follows the incident chat you pick in Lark, keeps a timestamped timeline, and drafts a blameless write-up when it's over.",
  ),
  msg("When someone posts in an incident Lark chat: add it to the timeline"),
  msg(
    "Lark events only wake this bot here: the timeline and write-up stay in Home Chat. Add a Lark connector, authorize it in Settings → Bot connectors, and set the chat ID as the target.",
  ),

  msg("Lark mention assistant"),
  msg("Answers when someone @mentions the bot in Lark and reports here."),
  msg(
    "When someone @mentions the bot in a Lark chat you pick, it pulls together an answer or summary and posts it here. Replies stay in Home Chat; it never posts back to Lark.",
  ),
  msg("When someone @mentions the bot in Lark: answer and report here"),
  msg(
    "Lark events only wake this bot here: replies are never sent back to Lark. Add a Lark connector, authorize it in Settings → Bot connectors, and set the chat ID as the target.",
  ),
];
const bySource = new Map(messages.map((message) => [mSource(message), message]));

export function localizeBotTemplate(
  template: BotTemplateSummary,
  resolve: M = mSource,
): BotTemplateSummary {
  function translate(source: string) {
    const message = bySource.get(source);
    return message === undefined ? source : resolve(message);
  }

  return {
    ...template,
    name: translate(template.name),
    line: translate(template.line),
    firstChat: translate(template.firstChat),
    schedules: template.schedules.map((schedule) => ({
      ...schedule,
      when: translate(schedule.when),
      what: translate(schedule.what),
    })),
    events: template.events.map((event) => ({ ...event, name: translate(event.name) })),
    ...(template.needsSetup === undefined ? {} : { needsSetup: translate(template.needsSetup) }),
  };
}
