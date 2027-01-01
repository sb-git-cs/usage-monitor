<div align="center">

# Usage Monitor

**See how much of your Claude Code, Codex, Gemini, Grok, Cursor, GitHub Copilot, Windsurf, Kiro, Amp, OpenCode or Kimi Code plan you've used — and which apps are eating your bandwidth — without leaving your taskbar.**

[![Checks](https://github.com/sb-git-cs/usage-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/sb-git-cs/usage-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-lightgrey)
[![GitHub stars](https://img.shields.io/github/stars/sb-git-cs/usage-monitor?style=social)](https://github.com/sb-git-cs/usage-monitor/stargazers)

![Usage Monitor flyout](docs/screenshots/tray-flyout.png)

[Quick start](#quick-start) · [Features](#what-you-see) · [Network usage](#network-usage) · [Settings](#settings) · [Android app](#android-app) · [Install](#install) · [Privacy](#privacy) · [Troubleshooting](#troubleshooting)

</div>

## Why Usage Monitor?

- **Never hit a limit by surprise.** 5-hour and weekly plan meters for **Claude Code**, **Codex**, **Gemini** and **Grok Build**, always visible as small chips on your taskbar.
- **Zero setup for the meters.** Reuses the logins your CLIs already stored. No API keys, no accounts, no extra cost.
- **Find the bandwidth hog.** Live per-app download/upload speed, per-minute history, data caps and one-click blocking (Windows).
- **Private by design.** Runs entirely on your machine. Stores byte counts only, never traffic contents.
- **Stays current on its own.** Checks for a new version at launch, when your laptop wakes and every six hours, installs it and restarts. No manual updating.
- **See it coming.** A burn-rate forecast tells you when a window will hit 100% at your current pace, before it happens.
- **On your phone too.** The Android app shows your computer's plan meters, your phone's mobile and Wi-Fi data against your data plan, and its CPU, memory and battery, with home screen widgets.
- **API costs by company and model.** Open **Insights → Models** to see the estimated USD total for 24 hours 7, 14, 30 or 90 local calendar days, or any saved month. Each company shows a subtotal and the costs of its models, highest first. **Cost CSV** exports one row per company and model across all tools. The Model filter below the cards applies to the detailed tables, charts and model or session exports.
- **API costs by project, and what changed.** The same tab lists what each project folder cost, with its share, its sessions and its cost in the previous period, and shows how the total compares with the period before. Select a project to see its sessions. **Project CSV** exports the list, and **Export report** saves it all as Markdown with the most expensive sessions.
- **Months of history.** Claude Code deletes its logs after 30 days. Usage Monitor saves each day's token and cost totals on your computer and keeps them for three years, so **Cost by month**, the 90-day view, reports and exports still have them. The first reading saves what the logs still hold; earlier days cannot be recovered. A period is compared with the one before only when all days of both are saved.
- **What the estimate covers.** Insights reads timestamped local counters from enabled tools. These include Claude Code, Codex and its archives, Gemini CLI, Antigravity, Grok Build, Cursor, Copilot CLI, Windsurf / Devin, Kiro, Amp, OpenCode, Qwen Code and Kimi Code. Some versions of these tools only report quota or credit usage. Those readings are never converted to tokens. The estimate uses API list prices where the model and request size are known. Fees and subscription charges can differ. Unpriced tokens still count in totals.
- **Time enabled.** Open **Insights → History** for the tools, models and token totals in the selected period, or use **Tools CSV** to export the table. Time enabled measures how long the provider switch in Settings was on, including idle time. Switching off keeps earlier usage and excludes new records until you switch back on. Hiding a chip leaves monitoring on. On first launch with 1.25.0, Insights imports available logs from currently enabled tools going back up to 90 days. Earlier switch times were never recorded.
- **Model reports and trends.** Filter by model to inspect daily totals, then export CSV or JSON. In **Sessions**, search by title, folder, tool or model and sort by recent activity, tokens or API cost. Each page shows 25 sessions. The CSV includes every page for the selected model. In **History**, use the arrow keys to inspect individual readings, or Home and End to jump to the first and last readings.
- **Battery and remaining time.** The desktop battery chip and Android Phone screen show percentage and approximate time to empty or full. Battery history retains 30 days of local readings and observed charge/discharge sessions. Native power/current readings provide immediate approximate estimates when supported; otherwise the observed fallback needs a percentage change and at least 30 seconds. Estimates show “Estimating…” when usable data is unavailable; plugged-in batteries that are not charging are labelled accordingly. Desktop sampling continues while chips are hidden and pauses during sleep. Android records during active use and scheduled refreshes, with visible gaps when observations are missing. Computer and phone histories stay separate. Open Insights → Battery on desktop or Phone → Battery history on Android to inspect or clear them.
- **Cross-platform.** Windows 10/11, macOS 12+, 64-bit Linux, and Android 10+.

## Quick start

```sh
git clone https://github.com/sb-git-cs/usage-monitor.git
cd usage-monitor
npm install
npm run setup   # installs any missing CLIs (Windows), then starts the app
```

Sign in once to the tools you want metered (`claude`, `codex login`, `agy login`, `grok`, and Cursor or `gh auth login` when you use those) and the chips fill in within seconds. Needs [Node.js](https://nodejs.org/) 22.13+. Prefer an installer? Download one from [**Releases**](https://github.com/sb-git-cs/usage-monitor/releases/latest) (Windows `.exe`, macOS `.dmg`, Linux `.AppImage`). Either way, [updates install automatically](#automatic-updates).

> If Usage Monitor saves you from a surprise rate limit, please ⭐ **star the repo** — it helps other developers find it.

## What you see

**New in 1.26.0** — The panel shows when each plan renews or ends, where the tool reports it. A cancelled plan is highlighted with its last day and a note that it has to be renewed.

**New in 1.25.0** — Gemini in Antigravity and Grok Build now appear in model history. See time enabled and available tokens for every provider in **Insights → History**. Reopening reports reuses unchanged large transcripts.

**New in 1.24.0** — Gemini recognizes your existing Antigravity sign-in and renews eligible tokens automatically. At startup, ready meters appear while slower tools are loading. Background polling uses fewer connections and file checks.

**New in 1.23.0** — Reports go back further than 30 days. The app saves each day's token and cost totals on your computer, so **Insights → Models** has a 90-day view, a **Cost by month** table and every saved month, also after Claude Code deletes its logs.

**New in 1.22.0** — See what each project costs in **Insights → Models**, how the total compares with the period before, and the split by tool. The exported report is shorter and starts with the largest costs.

**New in 1.21.0** — API costs now include Opus 5.6, Sonnet 5.6 and newer Gemini models, and count the agents Claude Code runs in workflows. The Android app shows Windsurf, Kiro, Amp, OpenCode, Qwen Code and Kimi Code from the paired computer, and no longer repeats an alert.

**New in 1.20.0** — See API cost estimates by company and model in **Insights → Models**. Export the breakdown as CSV and check which tokens have no known price. Usage reports now include large logs, archived Codex sessions and Gemini CLI chats for enabled tools.

**New in 1.19.0** — Click a plan or Sessions chip to jump to its card. The refreshed panel shows your alert threshold and can put at-risk plans first. Insights now lets you search and sort sessions, step through history with the keyboard and browse large reports more quickly.

**New in 1.18.1:** works with **Grok Build 2.0**. Its "unified" release signs in through Cursor and keeps that login beside the xAI one; the Grok meter no longer mistakes it for the Grok account (it showed "token expired" and recorded nothing), and the Cursor meter now finds it, so Cursor reads without the Cursor app installed. Grok Build 2.0 sessions, kept in a new place, are back in the Sessions card, Recent list, Session files and the model picker.

**New in 1.18.0:** Insights and its report show which coding session used how many tokens, of which model, and what they would cost at API list prices, with a cumulative view per model (subscription plans are not billed per token; **Session CSV** exports it all). The panel's Codex card lists your banked resets and when each one expires. The app is also much lighter: on Windows it idles at about 137 MB of private memory in 3 processes instead of about 763 MB in 14, one small helper replaces the PowerShell processes it kept open, and the Windows download is about 13 MB smaller.

**New in 1.17.1:** the **Session files** window also lists **Antigravity** and **Cursor Agent** sessions, read from their own conversation databases, so the PDFs, documents and code an Antigravity conversation wrote show up next to the Claude Code, Codex and Grok Build ones. Recent rows of both tools get a file count on the panel's Sessions card.

**New in 1.17.0:** a **Session files** window lists the files each coding session produced, session by session: the ones it **created**, the ones it **edited**, and the ones it **generated**, such as a PDF, Word file or deck built by a script it ran. Each file has **Open**, **Show in folder** and **Copy path**. Open it from the panel's header, from **Files ›** on the Sessions card, from the file count on a session's row (which opens the window at that session) or from the tray menu. Claude Code, Codex and Grok Build sessions are covered. The panel's **Sessions** card is laid out again: one line per session with the mark, name, model, state, time and buttons in aligned columns, a coloured dot for the state, and a header that says how many sessions are running and how many are at a limit.

![Session files window](docs/screenshots/session-files.png)

**New in 1.16.0:** six more tools have meters and sessions: **Windsurf / Devin** (daily and weekly), **Kiro** (monthly credits), **Amp** (daily allowance or subscription usage), **OpenCode** (OpenCode Go's 5-hour, weekly and monthly limits) and **Kimi Code** (5-hour, weekly and monthly), plus **Qwen Code**'s sign-in and sessions (it reports no quota). Each is off the strip until it is installed. **Settings → Providers** has one switch per tool: off means Usage Monitor stops reading that tool altogether and shows nothing for it anywhere, while its saved sign-ins and history are kept. The Sessions card and the sessions chip now name the **model** each running session last used (`opus 5.5`, `gpt-5.5`, …) when its tool records it; **Settings → Coding sessions → Show each session's model** turns the tag off.

**New in 1.15.0:** closed a terminal with Claude Code, Codex, Grok Build, Antigravity, Cursor Agent or Copilot CLI in it? The panel's **Sessions** card now keeps a **Recent** list of the sessions you closed, read from each tool's own records, and **Resume** opens a terminal in that session's folder and continues it with the tool's own resume command (`claude --resume`, `codex resume`, …), with the same permissions it ran with. Insights → Sessions lists them all, and the tray menu has **Resume last session**. The panel also fits the screen now: it scales its text to the display's height and compacts its cards on a short screen instead of leaving a gap or a scrollbar (Settings → Appearance → Panel text size → **Auto**). The model picker's `/model` menu sets the effort too: use ←/→ on a model. It shows what each model is, and keeps your recent models at the top. Tab completes commands and names, and a pasted block stays one prompt. `/retry codex` asks the last prompt again with another model, and `/history`, `/copy`, `/new` and `/help` are new. A status line shows the conversation's size and cost, and a new window in the same folder offers to carry on the last conversation.

**New in 1.14.0:** **Open model picker here** joins Open in terminal (godmode) on the folder right-click menu (Windows). It opens a terminal in that folder for one conversation across Claude Code, Codex, Grok Build, Gemini (Antigravity) and Cursor. It starts on the model you used last. Type `/model` to choose another tool or model from a menu, or `/model sonnet` to switch straight to one, and `/effort xhigh` to set the effort. After each reply the footer names the exact model and effort that ran (for example `claude-opus-5-5 · effort xhigh`). The next reply comes from the new model, which picks up the conversation: the same tool resumes its own session, and a different tool is given the turns it missed. Each turn runs with that CLI's skip-permissions flag. Needs Node.js 18+ on PATH. You can also run it anywhere with `node src/model-picker/cli.js`.

**New in 1.11.0:** a redesigned panel, Settings and Insights. The panel has a toolbar with labelled icons (refresh, Insights, network, pair a phone, keep open, settings, close), a summary that names the plans at risk and the next reset, cards that show **% used** with the exact reset time on hover, and the network and battery cards grouped under **This computer**. Settings has a section list and a new **Appearance** section with the theme, text size, compact cards and which plans to show, in which order; the chips now follow that order too. The theme applies to every window. Insights uses plain names (Models, Overview, History, Pace & runway, …). Pace, runway, health and recommendations read only the current reset cycle, so a window rising fast just after its reset is no longer reported as cooling.

**New in 1.7.4:** Executive Insights Suite (Token Intelligence across Claude Code & Codex, Burn Rate & Runway analysis, Safe Pace estimation, Quota Health scoring, interactive trajectory charts, and Markdown report export). Fixed Gemini 0% usage glitch by merging weekly and active 5h model pools, and added Antigravity CLI terminal rate-limit detection.

**New in 1.7.3:** Gemini shows one 5-hour meter. The quota summary no longer includes the Gemini group, so the chip was two identical Flash rows; the allowance those models share is the 5-hour window. A weekly window appears when the summary still reports it.

**New in 1.7.2:** the chips strip hides when the taskbar hides, so a screen share that leaves the taskbar out does not show the strip on its own.

**New in 1.7.1:** **Open in terminal (godmode)** is on the main Windows 11 right-click menu after an update. The first launch asks once for administrator approval so Windows can trust the menu. A session stopped by a 5-hour limit resumes when that window resets, even if a weekly window is still full.

**New in 1.7.0:** the flyout's **Sessions** card and a sessions chip list coding sessions running in a terminal: Claude Code and Codex, and on Windows Grok Build, Antigravity, Gemini CLI, Cursor Agent and Copilot CLI. With **Resume after limit** on (Windows), a session stopped by a usage limit gets `continue` typed into its own terminal a minute after the limit resets. In File Explorer, right-click empty folder space for **Open in terminal (godmode)**.

**New in 1.6.0:** Settings → **Use combined X Subscription** replaces the separate Grok and Cursor meters with one shared weekly pool. It defaults to off, including after an upgrade. Additional Usage credits remain separate. Paired/linked phone readings follow the computer's selection; phone sign-ins follow the phone toggle. Unverified shared usage shows unavailable with a dashboard link, and cached readings stay marked stale.

The meter requires an explicit total, a weekly period/reset, and reported Cursor coverage in the billing response. It never adds product percentages or converts a monthly allowance to a weekly quota. Provider responses that do not expose that evidence remain unavailable. See the [official shared-pool description](https://docs.x.ai/x-subscription/usage-limits) and [account migration FAQ](https://docs.x.ai/x-subscription/faq).

| Separate meters | Shared weekly pool |
| --- | --- |
| ![Legacy flyout with separate Grok and Cursor meters](docs/screenshots/flyout-legacy.png) | ![Combined X Subscription flyout](docs/screenshots/flyout-combined.png) |

**New in 1.5.0:** open **Insights** from the desktop flyout/tray or the Android toolbar for plan history, a notification centre with snooze, and redacted diagnostics exports. The desktop also includes a captured-traffic billing-cycle budget and theme/text/provider display controls. Android keeps its existing mobile/Wi-Fi totals and mobile data-plan controls. See [feature details and limitations](docs/product-improvements.md).

| Surface | What it does |
| --- | --- |
| **Panel** | Opens at the right edge of the screen, full height, and fits that height: with the text size on **Auto** it scales its text to the display, and on a short screen it compacts the cards (smaller gaps, then secondary lines, then the battery chart) before it ever shows a scrollbar. The header says when the meters were last read and holds **Refresh**, **Insights**, **Session files**, **Network usage**, **Pair a phone**, **Keep panel open** (Windows), **Settings** and **Close**. A summary names the plans that need attention and the next reset. On short screens, **Details** reveals forecasts, banked resets and account controls. Plan cards show each window's **% used** and time until it resets (hover for the exact time); click a card for that product's usage page. Below them are coding **Sessions** (running, and **Recent** ones with a **Resume** button), then **This computer**: a **Network** card with live download and upload speed, the last hour's data and the apps using the network now (click it for the full window), and a **Battery** card. The footer shows the version and the [automatic update](#automatic-updates) status (**Up to date**, **Downloading 1.2.0… 42%**, …) with **Check now**. Press **Esc**, click **Close** or click outside the panel to close it, unless it is kept open. |
| **Chips** | Compact two-row strip with provider marks and percentages, stacked network speeds (click to open Network usage), and live system readings. On Windows, **Snap chips to taskbar** keeps the strip in an empty gap; if there is no room, it pops out above the taskbar. The strip hides when the taskbar hides, so a screen share that leaves the taskbar out does not show the strip on its own. On macOS/Linux it floats and can be dragged anywhere. Click a provider or the sessions chip to open the panel and highlight the matching card. Right-click for the menu. |
| **Session files window** | The files each coding session produced, for Claude Code, Codex, Grok Build, Antigravity and Cursor Agent sessions of the last 7 or 30 days. It lists output files: documents (PDF, Word `.doc`/`.docx`, PowerPoint `.ppt`/`.pptx`, Excel `.xls`/`.xlsx`, OpenDocument `.odt`/`.ods`/`.odp`, RTF, EPUB), HTML pages, CSV exports and images. Some of those are not results and are left out: anything in a hidden or scratch folder (`.work`, `tmp`, `temp`, …); a page, CSV file or image inside a program's source folders (`src`, `templates`, `static`, `assets`, `tests`, …), which is code; and an image that is a step towards something else — one whose bytes are inside a Word, PowerPoint, Excel or OpenDocument file the session produced, one made earlier in the same turn that ended with a document or page, one in a review folder (`qa`, `screenshots`, `screens`, `shots`, `verification`), or one of more than five images the session made in the same folder (a batch of screenshots or renders). The scripts, code and notes a session wrote, and everything left out above, are its working files; tick **Show working files** to list those too. The left side lists the sessions that produced at least one listed file (title, folder, last activity, file count, and a dot on the ones running now); the right side lists the selected session's files with their kind, folder, time and size. **Created** and **Edited** come from the session's own record of what it wrote, including files written by its sub-agents and by shell commands the tool recorded; for Antigravity and Cursor Agent it is read from the conversation's database (only tool calls that completed count). **Generated** is a best guess: a document, page, CSV file or image that appeared or changed in the session's folder while the session was working, which is how a PDF, Word file, spreadsheet or deck built by a script shows up. Dependency, build, cache, upload and scratch folders (`node_modules`, `build`, `vendor`, `tmp`, `storage`, `media`, …) are left out of that search, and a file another session's record says it wrote is not listed as generated. Filter by kind, search by file or folder name, and tick **Show deleted files** for files that are gone. **Open** starts the file's default app and is offered only for documents and media; scripts and programs get **Show in folder** instead, so a click never runs something a model wrote. **Copy path** copies the full path, and **Open folder** opens the session's folder. Open the window from the panel's header, from **Files ›** on the Sessions card, from a session row's file count, or from the tray menu (**Session files…**). |
| **Network usage window** | Live download and upload speed for every app, history for the chosen time range, per-minute charts, data caps, blocking and connection logs. Open it from the tray menu (**Network usage…**) or start the app with `--network`. |
| **Tray icon** | A Usage Monitor icon in the notification area / menu bar; its tooltip shows the live network speed. **Click** it to show the chips again. **Right-click** for the menu (on Linux the menu opens on click). **Double-click** opens the flyout. |
| **Notifications** | A silent notification the first time a plan bar crosses your warning level (80% unless you change it), when a window is on course to run out before it resets, when an app reaches its network data cap, and when Usage Monitor updates itself. None are shown during quiet hours. |
| **Forecast** | Under each provider card in the flyout: when the window reaches 100% at the current pace (from the last hour of readings, or six hours for weekly windows), shown only if that is before it resets. |
| **Plan renewal** | At the bottom of a provider card: when the plan renews or its billing period ends, with the days left. A cancelled plan is highlighted with its last day and **Renewal needed to keep this plan**. Codex reports both the date and whether it renews; Cursor does for plans it bills by the month, and otherwise only the end of the period, as do Grok Build signed in through Cursor, Windsurf and Amp. Claude Code, Gemini, Copilot and the others report no date, which the plan badge's tooltip says. |
| **Sessions** | Claude Code and (on Windows) Codex, Grok Build, Antigravity, Gemini CLI, Cursor Agent, Copilot CLI, Devin CLI, Kiro CLI, Amp, OpenCode, Qwen Code and Kimi Code sessions running in a terminal, as a card in the flyout (working, waiting for you or running, or stopped by a usage limit with the time to its reset, and the model it last used where the tool records one) and a chip with the session count and the next resume countdown. The card's header says how many sessions are running and how many are at a limit, and each row lines up in columns: mark, name, model, state with a coloured dot, time, then a count of the output files it produced, which opens the **Session files** window at that session (Claude Code, Codex, Grok Build, Antigravity and Cursor Agent) and, on recent rows, **Resume**. With **Resume sessions automatically** on (Windows, off by default), a session stopped by a limit gets `continue` typed into the same terminal where it hit the limit, a minute after the limit resets. That terminal's screen must still show the limit message; nothing is typed if it doesn't, if the terminal was closed, while the session is busy, or while the meters still show the window used up. **Recent** sessions: when a session's terminal is closed, it moves to the card's Recent list (the newest three, **Show all** for the rest) with its title, folder and when it closed, and sessions from before Usage Monitor started are read from each tool's own records (Claude Code's history and transcripts, Codex's session index, Grok Build's, Cursor Agent's and Antigravity's session files, Copilot CLI's and Gemini CLI's where present, and the Devin CLI's, Kiro CLI's, Amp's, OpenCode's, Qwen Code's and Kimi Code's own session stores). **Resume** opens a terminal in that folder and runs the tool's own resume command for that session (`claude --resume <id>`, `codex resume <id>`, `grok --resume <id>`, `agy --conversation <id>`, `cursor-agent --resume <id>`, `copilot --resume=<id>`, `gemini --resume <id>`, `devin -r <id>`, `kiro-cli chat --resume-id <id>`, `amp threads continue <id>`, `opencode --session <id>`, `qwen --resume <id>`, `kimi --session <id>`), adding the skip-permissions flag only when the session ran with it (shown as a **godmode** tag). A session whose tool is not installed or whose folder is gone says so instead. Insights → Sessions has the full list, and the tray menu offers **Resume last session**. Turn the list off or clear it in Settings → Coding sessions. In File Explorer, right-click the empty space in a folder and choose **Open in terminal (godmode)** to start Claude Code, Codex, Grok Build, Gemini or Cursor in that folder with that CLI's own skip-permissions flag. On Windows 11 it is on the main right-click menu. The first launch on a PC asks once for administrator approval so Windows can trust the menu; the Windows SDK is not required. |

The chips stack in **two compact rows**. The small bar below each plan shows the same usage as its percentage. A red corner flag means a different quota window has reached the alert threshold. Hover to see both readings. A dashed border marks a cached reading. The blue down arrow shows download speed and the purple up arrow shows upload speed. **CPU**, **MEM**, **GPU** (when detected), **DISK** activity and **SPACE** used sit alongside them. CPU and memory refresh every 2 seconds, GPU/disk activity every 5 seconds, and storage every 30 seconds. Hover DISK or SPACE for drive details: DISK shows the busiest physical HDD/SSD on Windows; SPACE shows the fullest mounted volume. On macOS/Linux, DISK shows read/write throughput and GPU utilization depends on driver support. An unavailable reading is shown as a dash.

![Chips, flyout and network window](docs/screenshots/overview.png)

| Mark | Provider | Windows shown |
| --- | --- | --- |
| Anthropic | Claude Code | 5-hour and weekly |
| OpenAI | Codex | 5-hour and weekly |
| Gemini | Gemini (Antigravity CLI / Gemini CLI) | 5-hour and weekly |
| xAI | Grok Build | Weekly; monthly billing fallback when reported (no 5-hour bar) |
| Cursor | Cursor | Monthly plan allowance (weekly on a plan merged with xAI); extra-usage credits separately |
| GitHub | GitHub Copilot | Monthly premium requests and chat/completions where the plan meters them |
| Windsurf | Windsurf / Devin | Daily and weekly allowances; extra usage as credits |
| Kiro | Kiro | Monthly credits (and trial credits while they last) |
| Amp | Amp | Daily allowance (Amp Free) or the subscription's monthly usage; paid balances as credits |
| OpenCode | OpenCode | OpenCode Go's 5-hour, weekly and monthly per-model limits, and any budget set in the console |
| Qwen | Qwen Code | None (Qwen reports no quota); sign-in and plan only |
| Kimi | Kimi Code | 5-hour, and the weekly and monthly ones on plans that have them |

Grok's subscription percentage is shown as **weekly**; if the API only reports monthly billing usage and a monthly limit, that fallback is labeled **Monthly**. Gemini shows the Gemini group's 5-hour and weekly windows from the quota summary. The chip stays on the 5-hour window; weekly is on the flyout, as with Claude and Codex. One quota host no longer includes that group, so the app keeps reading the host that does. When neither host reports the group, the shared model allowance is the 5-hour window only.

**Antigravity sign-in**

If you are already signed in to Antigravity, use **Refresh now**. Otherwise run `agy login` once. When AGY manages the login, Usage Monitor checks `agy login --status` and reads `agy usage --json`. AGY handles renewal. Usage Monitor reuses the reading for up to 30 seconds, or until a quota reset. **Refresh now** skips that wait. You can change the account in **Settings → Accounts**.

Older AGY logins with a refresh token renew automatically just before expiry or after a rejected access token. A temporary network failure triggers a retry. If you sign out or revoke access, run `agy login` again. Setting `adapters.gemini.refresh_tokens` to `false` in `config.json` disables automatic renewal and the AGY usage command.

## Network usage

See exactly which apps are using your internet, live and over time.

![Network usage window](docs/screenshots/network.png)

| Feature | Details |
| --- | --- |
| Live per-app usage | Download and upload speed for every app, updated every second. |
| History and averages | Keeps the last hour by default (older records are deleted automatically). Pick a range from 5 minutes to all records; each app shows its average per minute and a per-minute chart with its busiest minute. |
| Keep forever | Mark an app to keep its records indefinitely; they are never pruned. |
| Block internet per app | One click adds or removes a Windows Firewall rule for the app (Windows). |
| Data caps | Set a limit that counts until you reset it, per day, or per month. When an app reaches it you get a notification, and on Windows its internet access is blocked. Reset, raise or remove the cap to restore access. |
| Connection recording | Optionally record the domains and IP addresses an app talks to (off by default, per app, deletable, pruned with the rest of the history). |
| Pause the view | Freeze the list so you can read and click while recording continues. |
| Grouping | Every instance of a program (for example each `chrome.exe`, or every helper inside a macOS app bundle) is combined into one row with a process count. |
| Names and icons | Apps show their friendly name and real icon. |
| Search and sort | Filter by name or path and sort by any column. **Auto-sort** keeps re-sorting as the numbers change; turn it off to keep rows in place. |
| Focus and ignore | **Only track this app** records just the apps you choose; **Ignore this app** stops recording and hides it. Both lists are in Settings. |
| Records folder | Choose any folder for the records database (`network.db`). Existing records move with it, or you can switch to a database already in that folder. |
| Runs in the background | Closing the window keeps recording from the tray; **Start with Windows** / **Open at login** / **Start at login** starts it hidden. |
| Full control of data | Delete one app's records, records older than a chosen age, or everything. |
| Export | Save the current view (filtered and sorted) as CSV. |

### How it measures, per platform

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Source | Kernel network events (Event Tracing for Windows), read by a small helper | `nettop` (built in) | Kernel socket statistics via `ss` (iproute2) |
| Admin rights | Once, to install the helper | No | No |
| Counts | TCP and UDP, including QUIC | TCP and UDP | TCP only |
| Domains | From DNS answers seen on the PC | Optional reverse DNS | Optional reverse DNS |
| Blocking | Windows Firewall rule per program | Not available | Not available |
| Data caps | Notify and block | Notify | Notify |

**Windows helper.** The first time you open **Network usage**, click **Set up (needs administrator)** and approve the prompt. Usage Monitor compiles its helper from source (`helpers/windows/NetCapture.cs`) with the C# compiler built into Windows, installs it under `C:\Program Files\Usage Monitor Network Helper\<your account>`, and registers a scheduled task (`\UsageMonitor\NetCapture-<your account>`) that runs it as SYSTEM at sign-in and whenever Usage Monitor starts. Only administrators can change those files. The helper only talks to your own Usage Monitor over a local named pipe, and it only adds or removes block rules it created (group **Usage Monitor** in Windows Firewall). When a new version of the helper ships, the window offers **Update helper**. To remove it, open **Settings → Network helper → Remove helper**; do this before uninstalling Usage Monitor.

**Honest limits.** None of this uses a packet driver, so full HTTPS URLs and packet contents can't be seen. They stay encrypted, and connection recording shows domains and IP addresses, not URLs. Speed throttling isn't included; use blocking or data caps to control heavy apps. Caps count while Usage Monitor is running. On Linux, UDP/QUIC traffic isn't countable without root, connections that open and close within a second can be missed, and apps owned by other users appear as **Other** unless Usage Monitor runs as root. macOS only allows per-app blocking through a signed network extension, so blocking isn't offered there.

## Settings

Open **Settings…** from the right-click menu, or the gear button on the panel. The section list on the left jumps to each section.

| Section | What it does |
| --- | --- |
| General | Start at login and how often the plan meters are read. |
| Providers | Switch a tool off to stop new plan and session reads, hide it from desktop views and exports, and stop its alerts. Saved sign-ins and past history stay on the computer. A paired phone drops the computer-linked sign-in on its next successful direct-reading sync. Independent phone sign-ins stay available. |
| Appearance | Theme (match Windows, light or dark) for every Usage Monitor window, panel text size (**Auto** fits the panel to the screen's height; 100%, 115% or 130% keep that size and compact the cards when the screen is short), compact plan cards, and **Plans to show**: tick a plan to show it and use the arrows to order the panel and the chips. **Show at-risk plans first** moves plans that reach the warning threshold or may run out before reset to the top of the panel. The chips keep your chosen order. Hidden plans still contribute to history and alerts. To stop reading a plan, switch it off under Providers. |
| Taskbar chips | Show the chips, snap them to the taskbar (Windows), and which plans, sessions, network speed, battery and system readings sit on the strip. |
| Alerts | The warning level (50–95%) at which bars and chips turn red and the plan notification fires, limit and forecast notifications, and quiet hours (for example 22:00 to 07:00). |
| Coding sessions | **Resume sessions after a usage limit resets** (Windows; off by default). Also on the panel's Sessions card. **Show recently closed sessions** (on by default) keeps the Recent list with its Resume buttons on the panel and in Insights; **Clear recent sessions** empties it. **Show each session's model** (on by default) names the model each running session last used, as a tag on the panel's Sessions card and on the sessions chip (Claude Code, Codex and Grok Build record it). In File Explorer, right-click empty folder space and choose **Open in terminal (godmode)** to start Claude Code, Codex, Grok Build, Gemini or Cursor in that folder, or **Open model picker here** for one conversation you can switch between tools and models with `/model`. On Windows 11 both are on the main right-click menu. The first launch asks once for administrator approval so Windows can trust the menu. |
| Accounts | The combined X Subscription, and every sign-in saved for each tool as tabs: click one to switch, **Add account** to sign in to another without losing the current one, **×** to remove a saved copy. |
| Phone | Share this computer's plan meters with the Android app. **Pair a phone** shows a QR code and a code immediately. See and remove paired phones. |
| Updates | Install updates automatically, the **Stable** or **Beta** channel, and **Check now**. |

## Android app

Download `UsageMonitor-<version>.apk` from [**Releases**](https://github.com/sb-git-cs/usage-monitor/releases/latest) on an Android 10+ phone and open it (Android asks once to allow installs from your browser).
Version 1.4.0 publishes desktop downloads only; build Android from source using the
[Android build instructions](android/README.md).

<p align="center">
  <img src="docs/screenshots/android/home.png" width="200" alt="Android Home: plan meters for each tool and the computer's load">
  <img src="docs/screenshots/android/home-dark.png" width="200" alt="Android Home in dark mode">
  <img src="docs/screenshots/android/data.png" width="200" alt="Android Data: live speed, today, billing cycle and data per app">
  <img src="docs/screenshots/android/phone.png" width="200" alt="Android Phone: battery, memory, storage and CPU clocks">
</p>

| Screen | What it shows |
| --- | --- |
| **Home** | Your computer's Claude Code, Codex, Gemini, Grok Build and Cursor meters, and Windsurf, Kiro, Amp, OpenCode, Qwen Code and Kimi Code when the computer reads them, with reset times and forecasts, plus its CPU, memory, GPU, disk and network. Read over your Wi-Fi every 30 seconds while the app is open. Tap a tool for every window and its saved accounts as tabs: the phone's own sign-ins, or the computer's (the computer confirms a switch). GitHub Copilot remains available in the desktop app. |
| **Data** | Live download and upload speed; mobile and Wi-Fi data today and this billing cycle; data per app. Needs **Usage access**, which the app asks for. |
| **Phone** | CPU clock per core, memory, storage, battery level, temperature and current, heat status. |
| **Settings** | Pairing, status bar speed, data plan (billing day, monthly and daily caps, warning level), alerts and quiet hours, updates, permissions. |

- **Widgets**: *Plan meters*, *Data usage* and *Phone status*, each at **4×2**, **4×1**, **2×1** and **1×1**. Every preset can be resized in both directions. They refresh every 15 minutes in the background, every minute while the status bar speed is on, and whenever you open the app.
- **Status bar speed**: the current speed as the notification icon, updated every second, with today's data in the notification. Switch it from Settings or the **Network speed** Quick Settings tile.
- **Alerts**: plan warning, limit reached and forecast (like the desktop), and your mobile data cap at the warning level and when used up. Quiet hours apply.
- **Updates itself**: checks GitHub when opened and every six hours, verifies the download's SHA-256 and that it is signed with the same key, then installs it. Android asks you to allow installing updates once, and to confirm the first update; from Android 12 later ones install on their own.

**Pairing.** On the computer, click **Pair** on the flyout, or **Pair a phone…** in **Settings → Phone**. Sharing turns on, and a QR code and a code appear immediately. The code is good for 10 minutes for one phone, including after Settings closes; **Cancel** withdraws it. In the app, tap **Pair** and scan the QR code (or type the address and code). The phone and computer must be on the same network. The phone keeps a key derived from the code; the computer answers only signed requests from paired phones and encrypts every reply. Your CLI logins stay on the computer unless you allow a phone to read usage directly (the phone asks; you confirm here). It then receives only current access tokens, never refresh tokens, and you can stop it in **Settings → Phone**. The phone can also sign in to Claude Code, Codex, Grok Build or Cursor itself. See [`docs/phone-protocol.md`](docs/phone-protocol.md) and [`docs/phone-accounts.md`](docs/phone-accounts.md).

**Honest limits.** Android doesn't let apps read how busy the CPU is, so the app shows how fast the cores run against their top speed. Android's data counts are kept in 2-hour blocks, so "today" can include a little of the evening before. Widgets can't refresh more often than every 15 minutes on their own. Away from the computer's network the Home screen and widget show the last reading.

**Building it.** `cd android && ./gradlew assembleDebug` (JDK 17 and the Android SDK). Release APKs are built and signed by the Release workflow; see [`android/README.md`](android/README.md) for the signing key.

## Requirements

- Windows 10/11, macOS 12 or newer, or a 64-bit Linux desktop with `ss` (iproute2; installed by default on most distributions)
- [Node.js](https://nodejs.org/) 22.13 or newer (source installs/builds only)
- For the plan meters, signed in to the tools you want metered:
  - [Claude Code](https://code.claude.com/) (`claude`)
  - [Codex](https://github.com/openai/codex) (`codex`)
  - [Antigravity CLI](https://antigravity.google/) (`agy`) or [Gemini CLI](https://github.com/google-gemini/gemini-cli) (`gemini`)
  - [Grok Build](https://grok.com/) (`grok`)
  - [Cursor](https://cursor.com/) (signed in in the app, `cursor-agent login`, or Grok Build 2.0's sign-in)
  - [GitHub Copilot](https://github.com/features/copilot) (signed in to GitHub in the editor, or `gh auth login`)
  - [Windsurf / Devin](https://devin.ai/) (signed in in Devin Desktop; the `devin` CLI's own login shows sign-in state only), [Kiro](https://kiro.dev/) (signed in in the Kiro IDE, or `kiro-cli login`), [Amp](https://ampcode.com/) (`amp login`), [OpenCode](https://opencode.ai/) (`opencode auth login`), [Qwen Code](https://github.com/QwenLM/qwen-code) (`/auth` inside the app; sign-in and sessions only, as Qwen reports no quota) and [Kimi Code](https://www.kimi.com/code) (`kimi login`)

You do not need every tool. A missing login shows as gray with a sign-in hint. Cursor, Copilot and the six tools above stay off the strip until that app or login is on this computer; a signed-in Free plan is shown with the allowance it includes. **Several accounts per tool.** Each card on the panel has an account menu, and Settings → Accounts lists the same sign-ins as tabs. Pick one and both the meters and the tool itself switch to it at once: Usage Monitor keeps a copy of each Claude Code, Codex, Gemini and Cursor sign-in it has seen (encrypted with the computer's keychain where Electron can reach it, owner-only on disk either way) and puts the chosen one back into the tool's own login file. Grok's and gh's own saved logins are offered the same way; Copilot switches with `gh auth switch`. **Add account…** keeps the current sign-in and opens a terminal with the tool's sign-in command (`claude auth login`, `codex login`, `grok login`, `cursor-agent login`, `gh auth login`); the new account joins the list as soon as it is done. Readings, history and alerts are kept per account. A saved copy whose token has expired asks you to sign in to that account again. On macOS, Claude Code keeps its login in the Keychain; Usage Monitor reads it there (macOS may ask once to allow access), never rewrites it, and cannot switch it.

## Install

### Packaged app

Download the installer for your platform from [**Releases**](https://github.com/sb-git-cs/usage-monitor/releases/latest), or build it yourself. Build outputs land in `dist/`:

| Platform | Command | Files |
| --- | --- | --- |
| Windows | `npm run dist` | `UsageMonitor-Setup-1.3.0.exe` (installer; updates itself), `UsageMonitor-portable-1.3.0.exe` (single-file portable), `Usage Monitor-1.3.0-win.zip` (unpacked folder) |
| macOS | `npm run dist:mac` (on a Mac) | `UsageMonitor-1.3.0-<arch>.dmg`, `.zip` |
| Linux | `npm run dist:linux` (on Linux) | `UsageMonitor-1.3.0-x86_64.AppImage` (updates itself), `.tar.gz` |

```sh
npm install
npm run dist        # or dist:mac / dist:linux
```

Builds are unsigned. On macOS, open the app with right-click → **Open** the first time.

To publish a release, bump `version` in `package.json`, add a section to [`CHANGELOG.md`](CHANGELOG.md) and commit, then either push a matching tag (`git tag v1.1.1 && git push origin v1.1.1`) or open **Actions → Release → Run workflow** and tick **publish**. The workflow tests, builds all three platforms, creates the tag if needed and attaches the installers plus the update metadata (`latest.yml`, `latest-linux.yml`, `latest-mac.yml`, `*.blockmap`) to a GitHub release. Installed copies pick the release up on their next check.

Sign in to the tools once (`claude`, `codex login`, `agy login`, `grok`, and Cursor or `gh auth login` when you use those) so the meters can read usage. A packaged copy still uses those same local logins; it does not replace the tools.

### From source

```sh
git clone https://github.com/sb-git-cs/usage-monitor.git
cd usage-monitor
npm install
npm run setup
```

On Windows, `npm run setup` runs `scripts/install.ps1`, which:

1. Installs **Claude Code**, **Codex**, **Antigravity** (`agy`, Gemini), and **Grok Build** using each product’s official Windows installer
2. Skips any CLI already on your PATH
3. Starts Usage Monitor (`npm start`)

You can also double-click `scripts\install.cmd` or run `.\scripts\install.ps1` from the repo root. On macOS and Linux, `npm run setup` installs dependencies, lists where to get each CLI, and starts the app.

Sign in once per tool so the meters can read usage (a missing login shows as a gray chip):

```sh
claude
codex login
agy
grok
cursor-agent login
gh auth login
```

Usage Monitor only:

```sh
npm start
```

`npm start` **detaches** from the terminal: you can close the console and the app keeps running. Quit only from the right-click **Quit** menu. Use `npm run start:fg` if you want logs in the terminal (that process *will* die if you close the console).

The first launch:

- Shows the compact **chips** widget (snapped onto the Windows taskbar in an empty gap; floating on macOS and Linux)
- Registers **Start with Windows** / **Open at login** / **Start at login**. Uncheck it in the right-click menu to turn that off.
- Starts recording network usage (on Windows, once the helper is set up)

## Start at login

- **Windows:** a hidden **`Usage Monitor.vbs`** in the Startup folder runs Electron with no console. The network helper starts on its own through its scheduled task.
- **macOS:** a login item (packaged app only; a source checkout isn't registered).
- **Linux:** `~/.config/autostart/usage-monitor.desktop` (uses the AppImage path when packaged).

To disable, right-click the flyout, chips or tray icon and uncheck the login option.

## Automatic updates

With **Install updates automatically** on (the default), Usage Monitor checks GitHub about 8 seconds after it starts, 30 seconds after the computer wakes or is unlocked (at most every 30 minutes), and every six hours while it runs. If it is offline it retries after 1, 5 and 15 minutes. When there is a new version it installs it and restarts by itself, with a notification; it waits while you are working in the Network usage window or a menu.

| How you installed it | What happens |
| --- | --- |
| `git clone` + `npm start` | Fetches GitHub and fast-forwards your branch (its upstream, or `origin/main`). If `package.json` or `package-lock.json` changed, `scripts/post-update.js` runs `npm ci` after the app has quit, then starts it again. Needs `git` and `node` on PATH. Skipped (and shown in the flyout) when you have uncommitted changes, local commits that are not on GitHub, or a detached checkout. |
| Windows installer (`UsageMonitor-Setup-*.exe`) | Downloads the new installer from the GitHub release (only the changed blocks when it can), checks its SHA-512, installs silently into the same folder and restarts. No administrator prompt. |
| Linux AppImage | Downloads the new AppImage, replaces the old one and restarts. **Start at login** follows the new file. |
| Portable `.exe`, `.zip`, `.tar.gz`, macOS `.dmg` | These can't replace themselves (macOS only allows in-place updates for signed apps), so you get one notification per new version; click it, or **Download** in the flyout, to get the file for your system. |

**Check for updates now** (right-click menu, or **Check now** in the flyout footer) runs a check at any time, also when automatic updates are off. Activity is written to `logs/main.log` (and `logs/update.log` for dependency reinstalls) in the local data folder listed under [Privacy](#privacy). Copies older than 1.1.0 need one manual update to get this.

## Use

- **Left-click** chips → panel. Click anywhere outside the panel, press **Esc** or click **Close** to close it (unless it is kept open).
- **Tray icon** → show chips if they vanished. Right-click that icon for the menu. Double-click for the flyout.
- **Right-click** flyout, chips, or the tray icon → menu
  - **Network usage…** — open the network window
  - **Settings…** — see [Settings](#settings)
  - **Show chips** — bring the meters back if they went invisible
  - Hide / show chips
  - **Show network speed on chips** (on by default)
  - Refresh now
  - **Refresh every** — 5, 15, 30, or 60 seconds (default **5s**)
  - **Open flyout** / **Hide flyout**
  - **Start with Windows** / **Open at login** / **Start at login** (on by default after first launch)
  - **Install updates automatically** (on by default); see [Automatic updates](#automatic-updates)
  - **Check for updates now**, followed by the current version and update status
  - Windows only: **Snap flyout to taskbar** / **Unsnap flyout from taskbar**, **Snap chips to taskbar** / **Unsnap chips from taskbar**
  - Quit
- Drag floating chips **from the dotted grip** to move them anywhere. Their position is saved.
- Click a provider card to open that product’s official usage page (Claude, Codex, [Antigravity](https://antigravity.google), Grok)
- In **Network usage**: click an app for its chart, cap, block and record controls; right-click for the full menu; **Ctrl+F** / **Cmd+F** jumps to search; arrow keys move between apps.

Meters show **% used** (for example `82%`), not remaining. A window short of its limit shows at most `99%`, so `100%` means the limit is reached.

Chips show the current short window: 5-hour usage first, then daily usage when available. If neither is reported, they show another available quota such as weekly. Hover over a chip to see which window it shows. Warnings begin at 80%, or the level you choose in [Settings](#settings); a chip turns red when any of that plan's windows reaches it, and its tooltip names that window. Cached readings are marked stale (dashed chip borders); after a reported reset time passes, usage becomes unknown until the provider confirms the new reading. The app never assumes a reset means zero usage or invents the next reset date.

## Development checks

```sh
npm ci
npm test                      # unit tests, including network parsers, store, engine and helper protocol
npm run test:ui               # real Electron windows offscreen, including the network window
node scripts/probe-capture.js # macOS/Linux: live capture of a curl download
npm run screenshots           # regenerate docs/screenshots from the real UI with demo data
(cd android && ./gradlew testDebugUnitTest --tests '*ScreenshotsTest*' -PscreenshotsDir=../docs/screenshots/android)  # phone screenshots
npm audit --audit-level=high
npm run dist
cd android && ./gradlew testDebugUnitTest lintDebug assembleDebug   # Android app (JDK 17, Android SDK)
```

The screenshots in `docs/screenshots` are produced by `npm run screenshots`, which renders the real flyout, chips, network window and Session files window offscreen with demo data (no real logins, usage or paths). The phone images in `docs/screenshots/android` come from `ScreenshotsTest`, which renders the real Home, Data and Phone screens, light and dark, with Robolectric and demo data; the *Android screenshots* workflow regenerates and commits them when the phone UI changes on a branch. The tests use synthetic credentials, responses and network samples. The UI smoke test uses hidden offscreen Electron windows and saves images under `.qa/`; it does not enable autostart or read your CLI logins. CI runs on Windows, macOS and Linux: unit and UI tests everywhere, the live capture probe on macOS and Linux, a compile and self-test of the Windows network helper with Windows PowerShell 5.1 and of the app's Windows helper (`helpers/windows/UsageMonitorHelper.cs`, which reads hardware, battery, coding sessions, the taskbar and Credential Manager from one small process), and an unpacked build per platform. See [`docs/review.md`](docs/review.md) for the defect list and [`docs/handoff.md`](docs/handoff.md) for release verification and remaining acceptance checks.

## Privacy

- Runs only on your computer; nothing about network usage leaves it
- The network monitor stores byte counts per app per minute, and domains/addresses only for apps where you turn on connection recording. It never reads packet contents
- Reverse DNS for recorded addresses is off by default; when on, lookups go to your DNS server
- Reads the credentials the tools already wrote (`~/.claude`, `.codex`, `.gemini`, `.grok`; Cursor's `auth.json` and the `cursorAuth/cachedEmail` entry in its editor database; GitHub CLI `hosts.yml` or, on Windows, the Credential Manager entry `git:https://github.com`; on Windows also the Credential Manager entry `gemini:antigravity`; on macOS the Keychain item `Claude Code-credentials`; Devin Desktop's `windsurfAuthStatus` entry in its editor database; Kiro's `kiro-auth-token.json` under `~/.aws/sso/cache` or the Kiro CLI's `data.sqlite3`; Amp's `secrets.json` or `AMP_API_KEY`; OpenCode's `opencode.db` credential table or `auth.json`; Qwen Code's `subscription_credentials.json`; Kimi Code's `credentials/*.json` or `config.toml`). A tool switched off under Settings → Providers is not read at all.
- AGY-managed tokens stay with Antigravity. For older AGY logins, automatic renewal updates the original AGY token file or Windows credential only if the same login is still present. The separate Gemini CLI credential file is left untouched. Refresh tokens stay on this computer.
- Polls each provider’s usage endpoint, and for Codex and Cursor asks the same service for the plan's renewal date; never sends prompts, files, or chat history
- Lists running sessions from Claude Code's session records (`~/.claude/sessions`) and the end of their transcripts, and from Codex rollouts (`~/.codex/sessions`) matched to running `codex` processes by folder. It reads only the last turn's status and limit reset. With automatic resume on, it reads the bottom of that session's terminal screen to confirm the limit message, and the only input it ever types is `continue` and Enter, into that terminal
- The Recent sessions list is built from the sessions it saw running and from each tool's own session records (Claude Code's `history.jsonl` and the first part of a transcript for its title, Codex's `session_index.jsonl` and a rollout's first line, Grok Build's `summary.json` files, Cursor Agent's chat `meta.json` files, Antigravity's conversation metadata, Copilot CLI's or Gemini CLI's session files where present, the Devin CLI's `sessions.db`, Kiro CLI's `session.json` files, Amp's thread files, OpenCode's `opencode.db` sessions, Qwen Code's chat records and Kimi Code's session index). It keeps only the last few sessions (eight at most, from the past week), and of each only its id, folder, a title of at most 80 characters, the model it last used and its times, in `recent-sessions.json` under the cache folder. **Resume** starts the tool's own resume command in a new terminal in that folder; nothing is typed into an existing terminal
- The Session files window reads Claude Code's transcripts (`~/.claude/projects`, including sub-agent transcripts), Codex's rollouts (`~/.codex/sessions`) Grok Build's session records (`~/.grok/sessions`), Antigravity's conversation databases (`~/.gemini/antigravity-cli/conversations`) and Cursor Agent's chat databases (`~/.cursor/chats`) for the paths of the files a session wrote and the times it was working, and looks in the session's folder for documents, pages, CSV files and images that appeared in those times. To tell whether an image went into a document, it reads the list of contents at the end of a Word, PowerPoint, Excel or OpenDocument file (names, sizes and checksums, nothing unpacked) and, only for an image of exactly a listed size, the image's bytes to compute its checksum. Apart from that checksum it reads file names, sizes and times only, never a file's contents. The databases are opened read-only and are never written to. It keeps, per session record, the paths, their kind and time, the session's folder, its working times and a title of at most 80 characters (the tool's own title, or the start of the first prompt when the tool gave none) in `session-files.json` under the cache folder, so the records are not read again. Files open only when you click **Open**, and only documents and media can be opened that way
- The cache folder holds daily and hourly token totals for up to three years in `token-history.json`. Rows include the tool, model, counts, estimated cost and the session's folder and tool-provided title. When you switch off a tool, a snapshot of recent response times and counts keeps rolling reports available without reading that tool again. Large Claude and Codex logs have a separate local index of counts, times, hashed identifiers and session labels. Neither file stores message bodies. **Insights → Models → Clear saved history** removes both. The app can then reread eligible local logs. Switch times stay in `config.json` so disabled intervals remain excluded.
- Phone sharing is off until you turn it on or click **Pair a phone**. When on, the computer listens on your local network (port 47329) and answers only phones paired with a code shown on its screen, with encrypted plan meters and system readings. Remove a phone in **Settings → Phone**
- The Android app reads your phone's data counts with Usage access and keeps them on the phone. It only contacts your paired computer and GitHub (for updates)
- Update checks only contact GitHub: `git fetch` for a clone, the release feed and files for an installed copy, and the public releases API for portable/zip/macOS copies. No personal data is sent
- Settings, logs (`logs/main.log`) and caches stay under `%APPDATA%\UsageMonitor` and `%LOCALAPPDATA%\UsageMonitor` (Windows), `~/Library/Application Support/UsageMonitor` (macOS), or `~/.config/UsageMonitor` and `~/.local/share/UsageMonitor` (Linux). Network records are in `network.db` there unless you choose another folder

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| Gray company mark | Open that tool once and sign in (`claude`, `codex login`, `agy login`, `grok`, `cursor-agent login`, `gh auth login`). If a coding CLI is missing, run `npm run setup`. |
| No chips on the taskbar | Right-click flyout → **Show chips on taskbar**. They sit in an empty gap, not over the clock. |
| Chips jump or leave a gap on the taskbar | Right-click → **Snap chips to taskbar**, then drag the dotted grip to the gap you want. They stay there instead of re-snapping on every refresh. |
| Chips vanish while the app is still running | The strip should show **loading…** and recover on its own. If they still go missing, click the Usage Monitor tray icon, or right-click → **Show chips**. |
| Flyout missing | Right-click chips → **Open flyout**. Click outside the flyout to close it. |
| Claude stuck / stale | The usage API rate-limits aggressive polling. The app backs off and keeps the last good numbers |
| Network usage says **Setup needed** (Windows) | Click **Set up (needs administrator)** and approve the prompt. If you decline, nothing is installed. |
| **Helper not running** (Windows) | Click **Start helper**. If that fails, **Settings → Reinstall helper**. Details are in `helper.log` in the helper folder. |
| Block has no effect (Windows) | Windows Firewall must be on for the current network; the window warns when it is off. |
| An app is missing on Linux | UDP-only and very short-lived connections can't be counted without root; see **Settings → What this can and can't see**. |
| Does not start at login | Leave the login option checked; on Windows confirm `Usage Monitor.vbs` exists in the Startup folder. |
| Update didn't install | The flyout footer says why (for example uncommitted changes in a clone, or offline). Use **Check for updates now** for the full message, and see `logs/main.log`. A clone needs `git` (and `node` when dependencies change) on PATH; the portable, zip, tar.gz and macOS builds only notify, see [Automatic updates](#automatic-updates). |
| Something else went wrong | Errors are logged to `logs/main.log` in the local data folder (`%LOCALAPPDATA%\UsageMonitor`, `~/Library/Application Support/UsageMonitor` or `~/.local/share/UsageMonitor`). |
| Extra Electron window / dies with the terminal | Use a packaged build or `npm start` (detached). Quit only from the right-click **Quit** menu. |
| Quit | Right-click chips or flyout → **Quit**. Hiding the flyout or closing the network window only hides them. |

## Contributing

Bug reports, feature ideas and pull requests are welcome. Open an [issue](https://github.com/sb-git-cs/usage-monitor/issues) describing what you saw (OS, which CLI, and what the chip showed), or send a PR. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests and the project layout. Report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
