# Appearance and themes

Customize T3 Code's theme, light/dark appearance, math rendering, motion, and custom CSS. Appearance settings are saved per device or browser.

## Switch themes and appearance

- **Web and desktop**: Open **Settings → Appearance** to choose a theme and light, dark, or system mode. Select the light or dark preview on a theme card to pair different themes with each mode.
  - Open theme picker from anywhere: `Cmd+Option+A` (macOS) or `Ctrl+Alt+A` (Windows/Linux), or **Change theme** in the command palette.
  - Cycle System / Light / Dark: `Cmd+Option+Shift+A` (macOS) or `Ctrl+Alt+Shift+A` (Windows/Linux), or **Change appearance** in the command palette.
- **Mobile**: Open **Settings → Appearance**. Mobile uses its own themes and text/code/terminal preferences and does not follow environment themes.
  - On Android 12+, **Material You** pulls colors from your wallpaper (configurable separately for light and dark), and **Material You Layout** controls Material You shapes and spacing independently of the theme.

To replace the desktop interface with your own build or try live edits, see [Custom frontends on desktop](./custom-frontends.md).

## Composer context

Git-backed projects show branch and worktree controls below the composer before the first message. Turn on **Settings → Appearance → Composer context** (web and desktop) to keep those controls visible after the thread starts.

## Desktop companions and reminders

In the desktop app, enable **Reasoning effort slider** or **Tray sessions** under **Settings → Appearance → Desktop enhancements**. The slider uses the selected model's supported reasoning levels. Tray sessions show activity, latest replies, quotas, and usage across your visible environments. Enable **Close to tray** to keep the app running after closing its window; use **Quit T3 Code** in the tray menu to exit.

Enable **Window edge reminders** and **Desktop pets** under **Settings → Threads → Desktop enhancements**, for an environment or a project override. Edge reminders highlight approvals, questions, errors, and new completions. Pets stand above the composer. Choose Codex, Clawd, Moffy, or Dafeiyu in the pet's menu, or import your own.

Hover to wave, click to jump, or drag each pet along the composer's upper edge. Drop one near another to make them bump heads. An idle pet occasionally wanders and looks toward the pointer. Subagent pets arrive to work, then take turns saying goodbye with a high five or a wave; failed tasks leave with a droop. Select an approval or question sign to open that subagent's thread. The **+N** badge shows pets that do not fit; when it has an alert, select it to open the first subagent waiting for you.

Right-click a pet or use its **Pet settings** button to change its appearance, maximum subagent count, and motion. With the pet focused, Enter jumps, arrow keys reposition it, and Shift+F10 opens settings. **Quiet mode** and the system's reduced-motion preference keep pets still. Animations pause while the window is hidden, and queued completions play when you return.

Import a pet image from your device, or enter a PNG, WebP, or JPEG path from the conversation's project. Project imports also work with remote environments and require filesystem read permission. Up to ten pets are stored on this device. To create an original image, choose **Create a pet with your agent**, describe your request, then review and send the draft with a provider that supports image generation. Attach references and request revisions in the conversation; import the finished image by its project path.

## Rhine Lab

Choose **Rhine Lab** in the theme picker for its light or dark palette and workspace decoration. Its appearance settings let you disable custom cursors, background decoration, or looping animations. The folded logo rotates and unfolds in the conversation background; working conversations pulse in the sidebar and show a three-color scan in the timeline. Motion pauses when the app is in the background or a settings page is open, and respects the system's reduced-motion preference. You can also play the folded-logo preview once.

## Math

Turn on **Settings → Appearance → Render math** (per device) to render LaTeX in agent replies and Markdown previews on web, desktop, and mobile.

- Supports `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, and fenced `math` blocks outside of code.
- Currency like `$5 and $10` stays plain text; use `\$` to escape other literal dollar signs.
- Copying a formula or exporting a table preserves the raw TeX. The composer and sent prompts do not typeset math.

## Motion

Sidebars, the right panel, and the terminal drawer open immediately by default. Adjust **Settings → Appearance → Panel animations** (0–400 ms) to enable transitions, unless OS reduced motion is enabled.

## Custom themes

On web and desktop, choose **Create theme** in **Settings → Appearance** to edit a palette, import a T3 Code or VS Code theme, or export your theme as JSON. An imported VS Code theme also colors code with its syntax colors.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and non-`data:`/`#id` `url()`) is blocked for security. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `t3 theme set t3-chat` on the server or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

### Ask an agent

An agent running on the same machine as the server in **Full access** mode can restyle T3 Code for you (for example, "give T3 Code a solarized theme"). It publishes an [environment theme](#environment-themes) and switches connected web and desktop clients to it. Ask the agent to switch back to a built-in theme to undo. It can also arrange thread rows in the sidebar and the mobile thread list (for example, "put the branch on the top line and hide the project name"). Each device applies the layout once; your own later edits in **Settings → Appearance** (mobile: **Settings → Thread rows**) win.

## Environment themes

Environment themes come from the server serving your web app or the desktop app's local environment (or local [background service](./background-service.md) when the built-in local environment is off). Hosted `app.t3.codes` and remote connections do not apply them.

Select a published theme in **Settings → Appearance** to track server updates, or **Duplicate** it for an independent editable copy.

Manage the server default from the CLI:

```bash
t3 theme set nightfall   # Set default and switch connected/reconnecting clients once
t3 theme clear           # Remove the default without changing current client themes
t3 theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.t3/userdata/themes/` on the server (or `themes/` under your custom state directory). The filename sets the theme ID (e.g. `nightfall.json` → `t3 theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format—T3 Code generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (e.g. `nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.
