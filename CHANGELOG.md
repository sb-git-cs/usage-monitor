# Changelog

## 1.26.0 — 2027-01-01

- **See when a plan renews or ends.** Each card in the panel shows the date and the days left, where the tool reports it. A cancelled plan is highlighted: **Cancelled · ends Mar 4**, with **Renewal needed to keep this plan**. A plan that renews by itself says so, an overdue payment is pointed out, and a plan that has ended stays marked for 30 days. On a short screen the cancelled and overdue lines stay visible.
- **What each tool reports.** Codex gives the date and whether the plan renews. Cursor does too for plans it bills by the month. For yearly plans, and for plans merged with xAI (also shown on the Grok Build card), only the end of the billing period is known. Windsurf and Amp give that date as well. Claude Code, Gemini, Copilot and the other tools give no date, and the plan badge's tooltip says so. Dates are never estimated.
- Dates are read about once an hour, every ten minutes for a cancelled plan, and right away with **Refresh now**.
- `js-yaml`, which the updater uses to read update files, was updated for a new security advisory.

## 1.25.0 — 2026-12-29

- **Gemini and Grok in History.** Insights reads Antigravity and Gemini CLI conversations and both generations of Grok Build. Model changes within a session count separately. Existing daily history is retained.
- **All 12 tools follow Settings.** History shows time enabled, models and recorded tokens for the chosen period. Turning a tool off keeps its earlier usage. Turning it back on leaves out the gap. Switch times start with this version. For tools already on, available older records are imported.
- **Better reports.** The Models and Sessions tabs, saved months and reports include timestamped local counts from enabled tools. Tools CSV exports the History breakdown. Unpriced models still contribute tokens. A tool with no token counts shows a dash.
- **Faster repeat scans.** Large unchanged Claude Code and Codex files can be reused across app restarts. Clear saved history removes the new local cache too.

## 1.24.0 — 2026-12-28

- **Stay signed in to Antigravity.** If `agy login --status` shows your account, Usage Monitor can now read both Gemini limits through AGY, even without a separate token file. AGY manages its sign-in. Use **Refresh now** after changing accounts.
- **Automatic token renewal.** Older AGY logins with a refresh token renew before expiry or after a rejected access token. A desktop and a paired phone share one renewal. A temporary network problem triggers a retry. Signing out or revoking access still requires `agy login`.
- **Meters appear sooner.** At startup, each ready meter can appear while slower providers are still loading. Background polls reuse connections, avoid repeated searches for missing tools and share duplicate Cursor and Grok dashboard requests.
- **Less work while idle.** Unchanged readings skip unnecessary cache work. AGY readings can be reused for up to 30 seconds, with a fresh check at a quota reset or when you click **Refresh now**.
- Updated the version parser used by the desktop updater.

## 1.23.0 — 2026-12-22

- **Reports go back further than 30 days.** Claude Code deletes its logs after 30 days, and older costs went with them. The app now saves each day's totals on this computer, so months stay available. **Insights** has a **90 days** period and every saved month in the period list, for the page, the report and the CSV and JSON exports. The first reading saves everything the tools' logs still have.
- **Cost by month.** **Insights → Models** lists each month's cost, sessions and tokens and how it changed from the month before. Select one to open it. A month with days that may be missing says so.
- **Longer comparisons.** 30 days, 90 days and months are compared with the period before once all days of both are saved. A period that includes today is compared without it, so an unfinished day never makes costs look lower.
- **Clear saved history** on the same tab deletes the saved totals.

## 1.22.0 — 2026-12-22

- **See what each project costs.** **Insights → Models** lists the cost, share, sessions and tokens of every folder you worked in, highest cost first. Select a project to see its sessions. A Claude Code worktree counts toward its repository. **Project CSV** exports the list.
- **Compare with the period before.** Insights and the report say how much the cost rose or fell, and what each project cost before. The earlier period ends at the same time of day, so an unfinished day is not compared with a full one. It is read after the totals are shown. There is no comparison for 30 days, or when logs may have been deleted or could not be read.
- **Cost by tool.** When more than one tool was used, its cost and share are shown under the companies.
- **A shorter report.** It now starts with the total, the change and the largest project, followed by cost by project, cost by tool and the 20 most expensive sessions instead of the newest 50. Each model is listed once, and one daily table replaces the list of days under every model. The CSV exports keep the full detail.

## 1.21.0 — 2026-12-22

- **Opus 5.6 and Sonnet 5.6 have a price.** Their tokens counted as unpriced, so cost totals left them out. Prices were also added for Gemini 3.8 Flash, Gemini 3 Flash Preview and the Gemini 4 models, for Grok 4.7 prompts of 200,000 tokens or more, and for the Gemini Flash prices that start on 1 January 2027. The table was checked against the providers' pages on 2026-12-22.
- **Workflow agents count toward their session.** Claude Code keeps the transcripts of a workflow's agents in a deeper folder than other sub-agents, and token reports did not look there.
- **More of the computer's tools on the phone.** Windsurf, Kiro, Amp, OpenCode, Qwen Code and Kimi Code now appear on Home and in the widgets when the paired computer reads them, with their saved accounts. They are read on the computer only. Hide any of them under Insights → Display preferences. Copilot stays on the computer.
- **Phone alerts no longer repeat.** Providers report the same reset time with small differences, and each difference counted as a new window, so one warning could arrive several times. The same differences broke the lines in the phone's plan history.
- **Phone meters follow the desktop's rules.** A plan shows 100% only once its limit is reached, Codex shows the plan's own 5-hour window instead of a single model's, and an alert about a reset on another day says which day.
- **Report wording.** Costs under a cent read `<$0.01`, and usage just below a limit is no longer rounded up to 100%.
- **Build tools:** `plist`, used only by the packaging tools, was updated for a new security advisory. The app does not ship or use it.

## 1.20.0 — 2026-12-16

- **See estimated API costs by company and model.** Open **Insights → Models** for a USD total, each company's share of priced usage, and the models behind each subtotal. The same model used through multiple tools counts toward one company. Model details still show the tool that recorded the usage.
- **Include large sessions and archived conversations.** The scanner now reads large Claude Code and Codex logs in chunks, including logs previously skipped above 32 MB. It also reads archived Codex sessions and Gemini CLI chat records for enabled providers. Duplicate records from archived or migrated sessions count once.
- **Price more models.** Added rates for GPT-6.3 Astra, GPT-6.2 Astra and Sol, additional Codex models, and selected Gemini and Grok models. The estimate uses API list prices for recorded tokens. Subscription fees, credits and other charges can make your bill differ. Insights flags incomplete scans and shows unpriced tokens separately.
- **Export the breakdown.** Cost CSV includes one row per company and model across the whole period. The Markdown report and model JSON include company subtotals. The model filter applies to the detailed exports.

## 1.19.0 — 2026-12-12

- **Jump from a chip to its card.** Click a plan or the Sessions chip to open the panel with the matching card highlighted. Each plan chip has a bar for the percentage it displays. A corner flag warns when another quota window reaches the alert threshold, and a dashed outline marks a cached reading.
- **See which plans need attention.** The panel shows the alert threshold, highlights plans at risk and makes usage and reset times easier to scan in both themes. Turn on **Show at-risk plans first** in Settings to move those cards to the top while keeping your chosen chip order.
- **Find a session in Insights.** Search by title, folder, tool or model and sort by activity, tokens or estimated API cost. The table shows 25 sessions per page. Session CSV still includes every page for the selected model.
- **Inspect usage history with the keyboard.** Use the arrow keys to move between readings and Home or End to reach the first or last one. The 24-hour view covers the rolling day up to now. Longer periods follow local calendar days.
- **Less work on each refresh.** Insights skips transcript scans on tabs that do not use them. The app reads only the requested range of history and draws fewer points on dense charts while retaining the readings for inspection and export.

## 1.18.1 — 2026-12-08

- **Grok Build 2.0 no longer stops the Grok meter.** Grok Build's "unified" release (2.0) signs in through Cursor and saves that login (`cursor::session`) in `~/.grok/auth.json` beside the xAI one. The meter took the newest login there, the Cursor one, which Grok's billing service refuses: the meter said "Run grok login (token expired)" and recorded no readings. It now reads with the xAI login only. When there is no xAI login, or it is refused, it reads the shared weekly pool through Cursor's usage service with the Cursor login. The Cursor login is no longer offered as a Grok account in Settings.
- **Cursor reads with Grok Build 2.0's login.** Without the Cursor app or `cursor-agent` signed in, the Cursor meter uses the Cursor login Grok Build 2.0 keeps, and Settings shows Cursor as signed in. A plan merged with xAI reports a weekly pool, which is now shown as weekly with its weekly reset instead of as monthly.
- **Grok Build 2.0 sessions are listed again.** 2.0 keeps each session in `~/.grok/agent-host/sessions/<id>/` (a `meta.json` and a `session.sqlite` in Cursor Agent's format) instead of `~/.grok/sessions`. The Sessions card shows a running 2.0 session's title and model (whether a turn is running comes from its terminal's screen, as 2.0 keeps no turn events), the Recent list and resume include 2.0 sessions, Session files lists their file changes and turns, and the model picker reads the model and effort a 2.0 session last used. A 1.x session that 2.0 imported is listed once, from 2.0's copy; archived 2.0 sessions are left out.
- **Build tools:** `cross-spawn` and `tar`, used only by the packaging tools, were updated for new security advisories; `tar` is pinned to 8.x under electron-builder until it moves there itself. The app does not ship or use either.

## 1.18.0 — 2026-11-17

- **Tokens and cost per session and per model.** Insights and its report now say which coding session used how many tokens, of which model, and what they would cost at API list prices, with a cumulative view per model.
  - **Each session by name.** Sessions are named as the Recent list names them: the title the tool gave the session (Claude Code's generated title, Codex's thread name) and its folder. A Claude Code sub-agent's tokens count toward the session that started it. Message content is never read into the report.
  - **Each model within a session**, with its tokens and cost, and a session total when it used more than one.
  - **Across sessions, per model:** how many sessions used it, its responses, tokens, share, cost, and tokens and cost per session; Insights' model table gains Sessions and API cost columns, and a cost card.
  - **The cost is an API-equivalent figure**, what the tokens would cost at the providers' pay-as-you-go prices: input, cache reads, 5-minute and 1-hour cache writes (as Claude Code records them), long prompts (Haiku 5.5 over 100K tokens, OpenAI models over 272K), fast mode and US-only inference. Prices for every current Claude model and the OpenAI models Codex runs come from the providers' pricing pages as of 2026-11-17. Subscription plans are not billed per token. A model without a published price is shown as unpriced, never guessed, and the totals say how many tokens that left out.
  - **In the report:** the summary's cost line, **Models across sessions** and **Sessions by model**. **Session CSV** exports a row per session and model with every token type and the cost, and the model CSV and JSON exports carry costs and session counts.
  - Codex's newly cached prompt tokens are counted as cache writes instead of uncached input; totals are unchanged.
- **Codex's banked resets, with their dates.** The panel's Codex card lists each banked rate-limit reset you can still use and when it expires, soonest first, with the days left; its tooltip has when it was granted. They are read from Codex's reset list at most once an hour, and again as soon as the count changes. The line is now named **Banked resets** (it was Reset credits), on the phone too. Claude's usage service reports no banked resets, so there is nothing to list for Claude Code.
- **Token reports and Session files run in their own short-lived process.** They read weeks of transcripts; run in the main process, a 30-day report left 34 MB of memory behind there. Now each runs in a utility process that ends a minute (Session files: 90 seconds) after its last use, and the main process keeps under 1 MB of it.
- **macOS and Linux:** the network service runs inside the main process (and on Linux the GPU process too), and Linux builds leave out software Vulkan (`libvk_swiftshader.so`, `libvulkan.so.1`). macOS builds keep every file, as removing any would break the Electron framework's signature. CI now starts each built app in a throwaway profile and checks that nothing crashed, every window painted, the screen shows what was painted, and only the expected processes run. Such a smoke run leaves the macOS and Linux keychain alone, logs each step, and is ended with every process it started if it stalls.
- **Much lighter on Windows.** Measured at idle on the same PC over the same minute, strip docked and panel closed: 3 processes instead of 14, about 137 MB of private memory instead of 763 MB (242 MB working set instead of 1.19 GB), and 0.9 s of CPU a minute instead of 2.0 s. The new build was measured without the network monitor running, which adds a little to the main process.
  - **One small helper instead of PowerShell.** Hardware, battery, coding sessions, the taskbar and Credential Manager are read by one 28 KB helper, `UsageMonitorHelper.exe` (24 MB in memory), instead of three PowerShell processes that stayed open (70–100 MB each). A Gemini or account sign-in check no longer starts PowerShell and compiles C# about once a minute. The helper is built with the C# compiler that ships with Windows and closes with the app.
  - **GPU and disk load come from the performance counters Task Manager uses** instead of a WMI query every 5 seconds. GPU load is no longer rounded to a whole percent.
  - **The main process no longer keeps the Antigravity CLI in memory.** Finding Gemini's sign-in client read the whole `agy` binary (221 MB here) into one string, and the client id and secret kept it alive for as long as the app ran. The binary is now searched a few megabytes at a time; the main process went from 317 MB to 83 MB.
  - **Two fewer Chromium processes.** With software rendering, the GPU and network-service processes run inside the main process.
  - **The panel is created when you open it** and released after 60 seconds hidden, with its state restored when it opens again.
  - **No spellchecker.** It loaded, and on first use downloaded, dictionaries no window here needs.
- **A smaller Windows download.** The Windows build leaves out Chromium's WebGPU, WebGL and Direct3D shader components, which this app never loads with hardware acceleration off: 36.7 MB less installed, about 13 MB less to download.
- **Token reports read transcripts as a stream.** Insights' model usage no longer loads a whole transcript at once; a 30-day report over this PC's transcripts peaked at 122 MB instead of 377 MB.
- **A tidier repository.** The release reviews kept in a root `review.md` moved into `docs/review.md`.

## 1.17.2 — 2026-11-10

- **Session files lists what a session handed over, not what it used to get there.** The window now shows output files only, and a session that produced none is not listed, until you tick **Show working files**.
  - **Outputs** are documents (PDF, Word `.doc`/`.docx`, PowerPoint `.ppt`/`.pptx`, Excel `.xls`/`.xlsx`, OpenDocument, RTF, EPUB), HTML pages, CSV exports and images.
  - **An image that went into something else is not an output.** One whose bytes are inside a Word, PowerPoint, Excel or OpenDocument file the session produced is recognised exactly, from the checksums in that file's list of contents. One made earlier in the same turn that ended with a document or page (the chart drawn just before the PDF it is for) is taken as a step towards it; a PDF cannot be looked into, so for PDFs this timing is the only test.
  - **Batches and review pictures are not outputs.** More than five images from one session in one folder (screenshots, page renders), and images in `qa`, `screenshots`, `screens`, `shots` or `verification` folders, are working files.
  - **Program source and scratch work are not outputs.** A page, CSV file or image under `src`, `templates`, `static`, `assets`, `tests` and similar folders is code; anything in a hidden folder, `tmp`, `temp` or `cache` is scratch work, whatever its type.
  - **Working files** are everything else a session wrote: build scripts, code, notes, archives, and the files left out above. Word's `~$` lock file beside an open document is never listed.
  - The file count on a session's row in the panel counts output files. Opening the window at a session that has none turns **Show working files** on, so the session you asked for is shown.

## 1.17.1 — 2026-11-10

- **Session files for Antigravity and Cursor Agent.** The Session files window lists the files these sessions created, edited or generated, next to the Claude Code, Codex and Grok Build ones, and their recent rows on the Sessions card get a file count.
  - **Antigravity** is read from each conversation's database: the file tools' completed calls (`write_file`, `write_to_file`, `edit_file`, `replace_file_content`, `multi_replace_file_content`), with the time each one finished. A call that failed or was cancelled is not counted; one that a long conversation has since compacted away still is. Antigravity's own "Created" or "Edited" label is used where a step has one; otherwise a written file counts as created unless the conversation had already read or written it. The title and folder come from Antigravity's conversation list, then its prompt history, then the database.
  - **Cursor Agent** is read from each chat's `store.db`: completed edits and deletions, and changes applied from a sub-agent, with their times. No Cursor Agent session with a file write was available where this was built, so this reader follows the record layout in Cursor's own program and has not been checked against a real one.
  - Both databases are opened read-only and nothing is created beside them: one that is not in use is opened as an unchanging file, and one that is being written is read with its pending rows. Only rows added since the last read are read again.

## 1.17.0 — 2026-11-10

- **Session files.** A new window lists the files each coding session produced, session by session, for Claude Code, Codex and Grok Build sessions of the last 7 or 30 days. Open it from the panel's header, from **Files ›** on the Sessions card, from the file count on a session's row (it opens at that session), or from the tray menu (**Session files…**).
  - **Created** and **Edited** come from the session's own record: Claude Code's transcripts (with its sub-agents' and the file changes it recorded for shell commands), Codex's rollouts (completed file changes only) and Grok Build's session updates (completed calls only). A file the session created and later edited stays Created; one it deleted is dropped.
  - **Generated** is a best guess for what a script built: a document, spreadsheet, deck, image, archive or media file that appeared or changed in the session's folder while the session was working on a turn. Dependency, build, cache, upload and scratch folders are not searched, and a file that any session's record says it wrote is never listed as another session's generated file.
  - Each file has **Open**, **Show in folder** and **Copy path**. Open is offered only for documents and media; a script or program gets Show in folder instead, so a click never runs something a model wrote. The page names files by an id, never by a path, and the file is checked on disk again before it is opened.
  - Filter by kind, search by file or folder name, and tick **Show deleted files** for the ones that are gone. A long file name keeps its extension in view.
  - The session records are read in the background, a few megabytes at a time, and only what was appended since the last read; what was found is kept in `session-files.json` under the cache folder, so a restart does not read them again. It holds paths, times and a short title, never file contents.
- **A tidier Sessions card.** Each session is one line in aligned columns: the tool's mark, the name, the model, the state, the time, then the buttons. The state has a coloured dot (green working, blue waiting for you, amber at a limit, red when a resume failed). Recent rows use the same columns for the folder and "18m ago", with the **godmode** tag next to the name. The header says "3 running · 1 at limit", with **Resume after limit** and **Files ›** on the right. A row's file count is a small tag that opens that session's files. The card is no taller than before.

## 1.16.0 — 2026-11-10

- **Six more tools.** Windsurf / Devin, Kiro, Amp, OpenCode, Qwen Code and Kimi Code join the plan meters, the Sessions card and the Recent list. Each stays off the strip until it is installed or signed in on this computer, and each reads only the sign-in the tool already saved, read-only, and never refreshes a token.
  - **Windsurf / Devin** reads Devin Desktop's sign-in from its editor database and shows the **Daily** and **Weekly** allowances with their resets, the plan name and extra usage as credits; when the service does not answer it shows the editor's own cached quota as stale. A `devin auth login` sign-in alone shows signed in with no meter. Devin CLI sessions come from its `sessions.db`, with their model; resume is `devin -r <id>`.
  - **Kiro** reads the Kiro IDE's token (`~/.aws/sso/cache/kiro-auth-token.json`) or the Kiro CLI's database and shows the monthly **Credits** (trial credits as their own bar), the plan title and the account's email; an expired token says to sign in again instead of refreshing it. Kiro CLI sessions come from its session files, with their model; resume is `kiro-cli chat --resume-id <id>`.
  - **Amp** reads `AMP_API_KEY` or the saved `secrets.json` and shows what `amp usage` would print: Amp Free's **Daily** allowance (resets 20:00 New York time), a subscription's monthly **Usage** and **Orbs**, and paid balances as credits; an account with nothing metered says so. Threads come from Amp's thread files, with their model; resume is `amp threads continue <id>`. The desktop app's `Amp.exe` is not mistaken for the CLI.
  - **OpenCode** reads the OpenCode credential from `opencode.db` (or the older `auth.json`) and shows OpenCode Go's **5h**, **Weekly** and **Monthly** limits with their resets, plus any **Budget** set in the console; an account without Go says "No Go subscription". Sessions come from the database, with their model; resume is `opencode --session <id>`.
  - **Qwen Code** shows the subscription sign-in and plan (lite, plus or pro) but no meter, because Qwen reports a quota only when a session hits it; that message is caught on the session's screen instead. Sessions come from its chat records, with their model; resume is `qwen --resume <id>`, with `--approval-mode=yolo` when the session ran that way.
  - **Kimi Code** reads the Kimi Code CLI's saved sign-in (or its API key) and shows the **5h** window and, on plans that have them, **Weekly**, **Monthly** and **Code** windows with their resets, the plan name and the account's email. Sessions come from its session index, with their model; resume is `kimi --session <id>`.
  - Sessions stopped by a limit are recognised by the new tools' own wording ("usage limit has been reached", "used up your weekly credits") as well as the existing phrases.
  - None of the six was installed or signed in where this was built, so each adapter follows the tool's documented or published formats; the Accounts and Sessions behaviour for each needs a real sign-in to confirm.
- **Switch a provider off.** Settings → **Providers** has one switch per tool. Off means Usage Monitor stops reading that tool's sign-in and plan, polls nothing for it, shows nothing for it on the panel, the chips, Insights, the Sessions card or your phone, and sends no alerts for it. Its saved sign-ins and past history are kept, and switching it on again shows its last reading as stale until the next poll. **Plans to show** under Appearance still hides a plan that is still read; a plan that is switched off is marked so there.
- **The model on the Sessions card and the sessions chip.** Each running session names the model it last used, as a muted pill next to its state on the panel and as a short fixed-width tag on the sessions chip (`opus 5.5`, `gpt-5.5`, `grok-code`; the full id in the tooltip). Claude Code, Codex and Grok Build record it, and the six new tools do; the others show no tag. The chip's tag has a fixed width so the strip does not resize between readings. Recent sessions keep the model they ran. Settings → Coding sessions → **Show each session's model** (on by default) turns it off.
- **Resume keeps the session's own switches.** A resumed Kiro, OpenCode, Kimi or Amp session is recognised from its own resume flags (`--resume-id`, `--session`/`-s`, `--session`/`-S`, `threads continue`/`t c`), so it is not logged as a new session.

## 1.15.0 — 2026-11-04

- **Resume a closed session from the panel.** The Sessions card keeps a **Recent** list of the coding sessions whose terminal was closed: title, folder and when it closed, the newest three with **Show all** for the rest. **Resume** opens a terminal in that folder and continues the session with the tool's own command (`claude --resume`, `codex resume`, `grok --resume`, `agy --conversation`, `cursor-agent --resume`, `copilot --resume`, `gemini --resume`), adding the skip-permissions flag only when the session ran with it (a **godmode** tag says so). Sessions from before Usage Monitor started are read from each tool's own records, so the list is there on first launch. A session whose tool is not installed or whose folder is gone says so instead of a button. Insights → Sessions lists every recent session with the same button, and the tray menu has **Resume last session**. The list holds only the last few sessions worked on (eight at most, from the past week), so it is what was open before the last shutdown rather than a history; Settings → Coding sessions turns it off or clears it, and it holds no prompt text.
- **The panel fits the screen.** With the new default text size **Auto** (Settings → Appearance), the panel scales its text to the display's height, so a tall screen no longer has a gap above the footer and a short one no longer scrolls: on a short screen it first tightens the cards, then hides secondary lines and the battery chart, and the extra room on a tall screen goes to the battery chart and the Recent list. A fixed size (100%, 115%, 130%) keeps that size and still compacts the cards; a scrollbar appears only when nothing else fits. Copies that were on the default 100% move to Auto.
- **Model picker: model and effort in one menu.** In the `/model` menu, ←/→ sets the effort on the highlighted model, which shows as `‹ xhigh ›`. Each model shows its description: Codex and Grok Build list their own descriptions, and Claude Code's aliases show what they last ran as (`opus → claude-opus-5-5`). The models you used last sit in a **Recent** group at the top.
- **Tab completion.** Tab completes commands (`/mo` → `/model`), model names (`/model son` → `sonnet`) and effort levels (`/effort x` → `xhigh`). A Tab in a prompt is still a Tab.
- **Pasting works.** A pasted block of several lines is now one prompt, sent by the next Enter. Before, only its first line was sent and the rest was dropped. Pasted lines no longer fill the ↑ history.
- **New commands:**
  - `/retry [name]` asks the last prompt again, with the same model or another one (`/retry codex`), to compare answers.
  - `/history` lists the turns with tool, model, effort, time and tokens.
  - `/copy` puts the last answer on the clipboard.
  - `/new` starts a fresh conversation.
  - `/help` lists the commands and keys.
  - A near miss such as `/modle` is caught instead of being sent to the model. Other slash commands still reach the tool.
- **Carry on later.** Opening the picker again in a folder offers to carry on its last conversation, with every tool's own session.
- **Status line.** After each reply: the number of turns, tokens and cost so far, and what a switch would hand to each other tool (`a switch hands over: Codex 2`).
- **Bell.** A reply that took more than 20 seconds rings the terminal bell when it ends, which flashes the taskbar when the window is in the background.

## 1.14.0 — 2026-10-26

- **Open model picker here is back, and switches only when you ask.** It sits next to **Open in terminal (godmode)** on the folder right-click menu (Windows) instead of replacing it. The terminal starts on the model you used last and keeps it for every reply.
  - **Switching:** type `/model` to pick another tool or model from the menu, or `/model <name>` (for example `/model sonnet`, `/model codex`, `/model default`) to switch straight to it. A name that matches more than one tool or model opens the menu filtered to it.
  - **The new model carries on:** switching models in the same tool resumes that tool's own session. A tool you switch to is given the turns it missed, then keeps its own session.
  - **Shown in the prompt:** the current model sits in front of the prompt in its tool's color.
  - **Effort:** `/effort` shows the levels the current tool and model take, `/effort <level>` sets one for that tool and `/effort default` goes back to the tool's own setting. Claude Code and Antigravity take low, medium, high, xhigh or max. Codex and Grok Build take each model's own levels from their model lists. Cursor has none, because its effort is part of the model's name. A chosen effort shows in the prompt (`● opus · xhigh ›`) and is passed with each turn. Switching to a model that lacks it says so and goes back to the tool's own setting.
  - **What actually ran:** after each reply, the footer names the exact model and effort the tool recorded, for example `claude-opus-5-5 · effort xhigh` for `opus`. Claude Code, Codex and Grok Build keep that record; Antigravity and Cursor do not.
  - **Only real models:** a model id typed under **Other model…** must be in that tool's model list. For Claude Code that means fable, opus, sonnet, haiku or a full name such as `claude-opus-5-5`. A command such as `/model` is never taken as a model. `/model <name>` that matches nothing says so, and ids saved by 1.13 that a tool does not list are dropped.
  - **Typing fixed:** in 1.13, every prompt answered left a hidden reader behind, so each later letter appeared once more per earlier prompt and the menu left pieces of itself on screen. After Esc closed the menu, the next menu ignored all keys on Windows. Esc now closes the menu in a tenth of a second instead of half a second.
  - **Windows 11 menu:** the menu package is updated to 1.2.0.0 with both items on the main right-click menu. Where the package cannot be installed, both items are under Show more options.
  - **Needs Node.js 18+ on PATH.** The terminal says so if it is missing.

## 1.13.3 — 2026-10-26

- **Folder menu updates install again.** 1.13.2 brought back a fault in the menu script: on a PC that had the 1.13 menu, the update put the godmode menu back but could not save its install stamp. The app then also added the classic menu under Show more options and re-ran the script in a minimized PowerShell window at every launch. The script saves its stamp again, and the classic items are removed once the menu is installed.
- **Docked chips stay visible again.** The 1.13.1 fix is back: when Windows 11 puts the taskbar above the docked strip because another window became active, the strip is put back above the taskbar within a fifth of a second.

## 1.13.2 — 2026-10-26

- **Back to 1.12.2.** This release withdraws 1.13.0 and 1.13.1: the app is 1.12.2 again, apart from the Electron 44.9.3 security update, which stays.
  - **Folder menu:** **Open in terminal (godmode)** is back on the folder right-click menu in place of Open model picker here, and the model picker is removed. Where the menu sits under Show more options, the model picker item is deleted.
  - **Docked chips:** the 1.13.1 change that put the strip back above the taskbar is withdrawn too, so on Windows 11 the chips can again slip behind the taskbar while another window is active.

## 1.13.1 — 2026-10-26

- **Docked chips stay visible.** Since 1.12.1, Windows 11 put the taskbar back above the docked strip whenever another window became active, so the chips showed only while the taskbar was clicked. The taskbar helper now puts the strip back above the taskbar within a fifth of a second, and only when the taskbar is above it, so the flicker fixed in 1.12.1 does not return.
- **A clearer model picker.**
  - **Menu:** models are grouped under each tool, in its color, with the model name and id in two columns and ● on the current one. Tab and Shift+Tab jump between tools, and typing filters the list.
  - **While a turn runs:** a status line shows what the tool is doing and for how long. Claude Code, Grok Build and Cursor replies appear as they are written.
  - **Answers:** headings, bold, inline code, code blocks, lists, quotes and links are formatted.
  - **Each turn:** a colored rule names the tool and model, and the footer gives the time, tokens and, where the tool reports it, the cost. ↑ recalls earlier prompts.

## 1.13.0 — 2026-10-26

- **Open model picker here replaces Open in terminal (godmode).** Right-click empty space in a folder (Windows) and a terminal opens there. At the start and after every reply it asks which tool and model answers next. The list covers the installed tools: Claude Code (Fable, Opus, Sonnet, Haiku), Codex (the models in its cache and config), and Grok Build, Gemini (Antigravity) and Cursor (each one's `models` list), plus any model id you type. Enter keeps the current one, and typing filters the list.
  - **Context:** switching models in the same tool resumes that tool's own session. A tool you switch to is given the turns it missed, then keeps its own session.
  - **Running turns:** each turn runs that CLI headless in the folder with its skip-permissions flag, as godmode did. Tool calls show as one line each, and Ctrl+C stops a turn.
  - **Windows 11 menu:** the menu is one item instead of a cascade of five CLIs. Its package is rebuilt, so the first launch after the update may ask once more for administrator approval.
  - **Needs Node.js 18+ on PATH.** The terminal says so if it is missing.
- **Menu updates install again.** Updating an already installed Windows 11 menu package failed with "Illegal characters in path" and fell back to Show more options, because the menu script's stamp text overwrote the stamp file's path.
- **Security updates.** Electron 44.9.3, which distrusts the compromised eMudhra intermediate certificates, plus undici and fast-uri fixes in the build tools.

## 1.12.2 — 2026-10-23

- **Docked chips no longer jump.** The network chip's value box was narrower than its longest values ("1.5 MB/s", "999 KB/s") on the docked strip, so the chip changed width as traffic changed and every change resized the window and re-docked the strip: a jump beside the taskbar every second or two while anything was downloading. Every live value now has a fixed width, and the window is sized in 8px steps so a value that grows by a character cannot move the strip. Covered by the UI smoke test.
- **Keep current sign-in.** Settings → Accounts shows how many sign-ins are saved for quick switching per tool and when the last one was saved, and a **Keep current sign-in** button saves the one in use right now and says whether it could (not signed in, no account name yet, no file to copy, macOS Keychain). Sign-ins are still saved on their own every minute and every 10 seconds after Add account.
- **A narrower strip.** The battery chip is two short lines ("⚡62%" over "▲50m" to full, or "▼2h05" left; Full, Plugged, "…" while estimating) at half its former width, with the words in its tooltip. The CPU, memory, GPU, disk and storage group has smaller labels, tighter spacing and a compact disk rate ("1.5M" instead of "1.5 MB/s"; the tooltip keeps the unit). About 70 px shorter in all.

## 1.12.1 — 2026-10-23

- **Chips: the remaining flicker.** The taskbar helper re-applied the strip's screen-capture exclusion every 8 seconds, which makes Windows redraw the window; it now sets it only when it differs. The strip's system and battery tooltips were rewritten on every sample, which hides and reshows an open tooltip; they are written only when they change.
- **Gemini accounts.** Antigravity keeps its sign-in in Windows Credential Manager with no ID token, so a second Gemini account was neither named nor saved. The account is now identified from the token (Google's userinfo, once per token), saved copies are taken from and put back into Credential Manager, and a switch reads the new sign-in at once instead of after the reader's cache expired.
- **Android: switch accounts with a tap.** The phone keeps several of its own sign-ins per tool (Claude Code, Codex, Grok Build, Cursor); Home's tool details and the Accounts tab show them as tabs, the one in use selected, with **Add account on this phone** to sign in to another without signing out. Signing out forgets only the account in use. While a tool reads from the computer, the computer's saved accounts are the tabs instead: tapping one asks the computer, which confirms, and **Add account on computer** starts the computer's own sign-in there. 

## 1.12.0 — 2026-10-23

- **Switch accounts with one click.** Every card on the panel has an account menu and Settings → Accounts shows the same sign-ins as tabs. Picking one switches the meters and the tool itself: Usage Monitor keeps a copy of each Claude Code, Codex, Gemini and Cursor sign-in it has seen (encrypted with the computer's keychain where Electron can reach it, owner-only on disk either way) and puts the chosen one back into the tool's login file. Grok's and gh's own saved logins are offered the same way; Copilot switches with `gh auth switch`. **Add account…** keeps the current sign-in and opens a terminal with the tool's sign-in command; the new account joins the list within seconds of signing in (the tool's files are read every 10 s for three minutes). Saved copies can be removed in Settings. The account in use is never removed, and a phone can pick any saved sign-in (you still confirm on the computer).
- **Chips no longer flicker.** The strip was re-stacked as "always on top" every 800 ms and its chips were re-created on every reading, which showed as a flicker beside the taskbar. The level is now set only when it changed or was lost, chips are updated in place, and the window is resized only when its measured size changed.

## 1.11.0 — 2026-10-21

- **Panel:** a toolbar of labelled icons (refresh, Insights, network, pair a phone, keep open, settings) and a **Close** button replace the mixed glyphs and the refresh-interval list, which lives in Settings. The header says when the meters were last read. The summary names the plans at risk and the plan and window that resets next. Cards show **% used** instead of `used/100%`, line their bars up, show the exact reset time on hover and wrap long forecasts. Network and battery sit together under **This computer**, and the battery chart's labels are readable. Signed-out and failed plans show a coloured status line, and an empty or all-hidden panel says what to do.
- **Settings:** a section list with the section in view marked, and each option on one row with its explanation. A new **Appearance** section holds the theme, text size, compact cards and **Plans to show** (visibility and order), moved from Insights → Diagnostics. The theme now applies to every window, Settings and Network usage included, and the chips follow the plan order and visibility too. Changes made from the tray or the Network window appear in an open Settings window at once, and a setting that cannot be saved says so.
- **Insights:** plain names for the tabs and sections, a quota-health label that says what it measures, status dots instead of emoji, and messages that say what happened ("Report saved.") instead of "Saved successfully." for every button. The Markdown report uses the same names.
- **Meters:** a chip turns red when any of its plan's windows reaches the warning level (its tooltip names that window), and its forecast tooltip no longer goes stale. A window short of its limit shows at most 99%, so 100% means the limit is reached. Copilot follows the signed-in gh account, so switching accounts no longer continues the previous account's history (existing Copilot history starts again once). Several Gemini model groups stay separate instead of the last one replacing the others. Forecast notifications for weekly and monthly windows include the date, and slow weekly climbs get a forecast. One threshold crossing warns once even when the account label catches up after a switch, the X Subscription pool changes reader, or the reset sits on a rounding edge. A reading taken just after a reset passed is no longer marked stale. A response without the expected fields keeps the last reading, and a plan with nothing to meter says so. Codex windows of other lengths are named by their length, and a model's own 5-hour limit no longer replaces the plan's on the chip. The combined X Subscription card shows a sign-out or error as it is. Switching the X Subscription setting keeps the other plans' history (for people already on the combined setting, their Claude, Codex, Gemini and Copilot history starts again once).
- **Pace and health:** the pace, runway, safe pace, health score and recommendations read only the current reset cycle, so a window rising fast just after its reset is no longer shown as cooling. A window that resets before it runs out is no longer critical, a sustainable five-hour pace is no longer "elevated", recommendations use plan names and never print "null" or "+-", and resumed sessions, data caps and updates no longer lower quota health. The Overview's pace, the History "to limit" and change figures use the current cycle as well; Daily highs plot each day's highest reading, and a window whose reset has passed no longer counts as the fullest.
- **Tokens:** a Claude response repeated in a resumed session's transcript is counted once. The cache share counts cache writes as prompt tokens, empty `<synthetic>` rows are skipped, and a 7-day period is exactly 7 local days, with empty days shown as zero. The newest alerts are listed first instead of the oldest.
- **Network:** an app's average per minute covers only the time its records are kept. A new data cap counts what the app already used this period, caps keep counting while another app is focused, and a cap set while the clock was ahead rolls over. Hourly and daily chart bars follow the local calendar across daylight-saving changes, and the budget bar uses the warning level.
- **App:** keeping the panel open from its own button no longer leaves an invisible layer that swallowed the next click. Windows shutdown, restart and sign-out save history, battery and network counters like a normal quit. A floating strip that grows stays on screen. Turning off automatic updates after a download no longer restarts the app (the update installs when it quits, or with **Install now**), and copies that can't install updates no longer claim they do. "Check now" on the panel keeps the panel open behind its result. An expired pairing code is withdrawn on time, waking to the lock screen still counts as locked, and a paired phone keeps receiving current CPU and memory while the screen is locked. macOS and Linux read the GPU list every 10 minutes instead of every 5 seconds unless it reports utilization, and macOS reads memory every 10 seconds.

## 1.10.0 — 2026-10-21

- **Meters:** a reset time repeated with a second of jitter is the same window, so forecasts form again and a limit warns once. Readings, history and alerts follow the signed-in account rather than its rotating token. Rate limits honour Retry-After and back off up to an hour. A refused or throttled token refresh is not resent every poll, and a lasting Grok 403 no longer rotates the CLI's login on every poll. A 403 from GitHub or chatgpt.com keeps the last reading instead of reporting a sign-out. Gemini reads a new sign-in at once and keeps quota read before a 429. Codex shows per-model limits in the current response layout, and a blank remaining value is no longer 100% used.
- **Security:** refreshed Claude Code and Grok credential files stay owner-only on macOS and Linux. A paired phone swaps the code-derived key for a random one (`/v1/rekey`), each signed phone request that changes something is accepted once, and a wrong phone clock is reported as such. Packaged builds disable running as Node and Node/inspector options. The click-away window gets a strict CSP and only one call. Pairing, updates and auto-resume accept only the flyout. Workflow actions are pinned to commits.
- **Performance:** the taskbar position comes from the one long-lived watcher instead of a new PowerShell (and C# compile) about every 9 seconds, which cost roughly a tenth of a CPU core. Network totals use the minute index and are cached between record flushes, so the live chips no longer scan every saved record each second. Insights reads Claude and Codex transcripts asynchronously, at most every 30 seconds per period and not while hidden, so opening it no longer freezes the chips. Insights history is rewritten only for new readings and events; byte counters alone are saved every 15 minutes. Battery history is written on a state change and otherwise every 10 minutes, and a computer without a battery is checked every 10 minutes. Alert state keeps only alerts that fired. A missing Codex rollout is searched for again after 5 minutes rather than on every scan. Docked chips are not re-placed while the screen is locked.
- **Network helper:** blocking accepts only an existing program on a local fixed drive, checked again after short names and junctions are resolved. Network shares, Windows system programs and Windows Defender are refused. An installed helper offers **Update** in Network usage to pick this up; CI now fails when the helper's self-test fails.
- **Android:** the phone swaps its pairing key for a random one after pairing (and once for existing pairings), tells a wrong clock apart from a lost pairing, and stops direct reading on the computer before it forgets or switches computers. Pairing links accept only private-network addresses and say when they replace the current pairing. Desktop replies and update downloads are size-capped with overall deadlines, and one update check runs at a time. Battery history is appended instead of rewritten every minute, and insights history moved out of the settings file; both load off the main thread. Settings are excluded from cloud backup and device transfer. Codex per-model limits match the desktop, and a phone without a browser no longer crashes on a usage link.
- **Fixes:** resets more than six days away show their date. The sessions chip opens the flyout again. Insights' 14-day period covers 14 days, uses the configured warning level, shows the shortest runway and keeps keyboard focus across refreshes. Hidden providers are left out of the flyout overview. X Subscription sign-in works from Insights. IPC handlers are registered before windows load, and Settings opens even if its QR code cannot be drawn. The installer asks for the Node.js version the project needs.

## 1.9.0 — 2026-10-21

- Open the flyout as a full-height panel snapped to the right edge of its display; keep the header visible and compact the taskbar chips.
- Estimate battery runtime immediately from native power/current readings when available, with a quicker observed fallback and 10-second active sampling on desktop and phone.
- Correct Gemini weekly limits using current model-pool readings from both Google API hosts, including real decreases after resets. Rate-limit errors no longer fabricate 100% usage.
- Make model usage and trends the default Insights report, with per-model filters, daily CSV/JSON exports, corrected cached-token accounting and deduplicated streamed/cumulative records. Move session reports to a separate tab.
- Harden phone request parsing, connection limits and browser-origin handling; restrict POSIX configuration permissions and escape untrusted report/export fields.

## 1.8.0 — 2026-10-20

- Add a desktop battery chip with percentage and approximate time to empty or full, plus a flyout card and Battery tab in Insights.
- Add phone battery estimates to Android Home, the Phone screen and larger device widgets. Record locally during active use and existing background refreshes.
- Keep 30 days of separate battery observations with charging shading, visible gaps, observed sessions and history clearing. Desktop exports include battery JSON/report data and a separate battery CSV.
- Improve chip grouping, light-theme contrast, keyboard focus and battery layouts at larger text sizes. Label quota health explicitly.

## 1.7.4 — 2026-10-17

- **Professional Executive Insights Suite.** Redesigned the Insights window into an executive-grade dashboard with high-polish UI tabs (Overview, Usage, Burn Rate, Token Intelligence, Network & Budget, Audit & Alerts, Diagnostics & Preferences):
  - **Token Intelligence:** Deep scanning across Claude Code and Codex session logs for prompt tokens, completion tokens, prompt cache read/write efficiency %, and turn volume, with model distribution bars and daily token trends.
  - **Burn Rate & Runway Analysis:** Dynamic quota burn rate (%/h), safe pace estimation (maximum %/h to survive until reset), runway hour forecasting, and automated quota health scoring (Grades A-D, 0-100) with smart recommendations.
  - **Interactive Trajectory Charts:** High-DPI canvas charts with interactive crosshair, floating glassmorphism tooltip, time-of-day peak coding hour bar charts, and one-click Executive Markdown Report export.
- **Fixed Gemini 0% usage glitch and sliding window trap.** Quota windows across `cloudcode-pa` and `daily-cloudcode-pa` are now intelligently merged so that the authoritative weekly pool from `cloudcode-pa` is retained without discarding the active 5-hour model pool from `daily-cloudcode-pa`. The monitor no longer replaces real usage with dummy 0% sliding buckets.
- **Antigravity CLI rate limit detection & seconds parsing.** Added terminal detection for Antigravity's `RESOURCE_EXHAUSTED` and `Individual quota reached` messages, and extended the relative reset parser to support seconds formats (e.g. `Resets in 37m43s`).

## 1.7.3 — 2026-10-16

- **Gemini shows its 5-hour limit.** Google's quota summary no longer includes the Gemini group, so the chip was two identical Flash rows. The allowance shared by the Gemini models is now one 5-hour window. A weekly window is shown when the summary still reports it.

## 1.7.2 — 2026-10-16

- **Chips follow the taskbar.** While the taskbar is hidden, the docked strip hides with it. A screen share that does not include the taskbar no longer shows the strip as a bar on its own.

## 1.7.1 — 2026-10-16

- **Open in terminal (godmode) on the main Windows 11 menu after an update.** The signed menu package ships with the app, so the other PC does not need the Windows SDK. The first launch asks once for administrator approval to trust that package, and the item is then on the main right-click menu. A declined prompt is asked again next launch.
- **Auto-resume follows a 5-hour limit.** When a session stops on the 5-hour window, `continue` is typed a minute after that window resets, even if a weekly window is still full. A weekly limit still waits for the weekly reset. Codex's 5-hour window is the one reported at about 300 minutes.

## 1.7.0 — 2026-10-16

- **Lighter on the system.** While the screen is locked, the computer sleeps, or nobody has used it for five minutes, providers are read once a minute instead of at the chosen interval and coding sessions are checked every 30 seconds (limits are still resumed); everything refreshes at once on return. The chips' CPU, memory, GPU and disk readings pause while the screen is locked or the chips are hidden, and network speed stops updating while locked. The SPACE reading comes from the hardware helper that is already running instead of a new PowerShell process every 30 seconds, and on Windows it counts local fixed drives only. Windows are drawn without GPU acceleration, which keeps about 50 MB less memory and uses less CPU. The session helper returns only coding CLIs among `node` processes.
- **Smaller download.** Only Chromium's English language pack is included, and dependency documentation is left out: the Windows installer is about 9 MB smaller (112 MB) and the installed app about 49 MB smaller.
- **Open in terminal (godmode)** on the File Explorer folder-background menu (right-click empty space in a folder; on Windows 11 it is on the main right-click menu). It starts Claude Code, Codex, Grok Build, Gemini or Cursor in that folder with that CLI's own skip-permissions flag (`claude --dangerously-skip-permissions`, `codex --dangerously-bypass-approvals-and-sandbox`, `grok --always-approve`, `agy --dangerously-skip-permissions`, `cursor-agent --force`). Usage Monitor registers the menu for the current user in the background after it starts, and skips that while the installed menu is current. It needs the Windows SDK (for makeappx and signtool), and Usage Monitor must run as administrator once so Windows trusts the menu package; otherwise the menu is not added and nothing is changed. Its signing certificate goes into the machine Trusted People store, never Trusted Root. The flyout, Settings and the tray menu do not have an auto-accept switch and do not launch these terminals.
- **Sessions** card on the flyout and a sessions chip: Claude Code, Codex, Grok Build, Antigravity, Gemini CLI, Cursor Agent and Copilot CLI sessions running in a terminal, shown as working, waiting for you, or stopped by a usage limit with the time to its reset. Hide the chip in **Settings → Chips**.
- **Resume sessions automatically when a usage limit resets** (Windows, off by default): one minute after the reported reset, `continue` is typed into the same terminal where each session hit the limit. Before typing, that terminal's screen is read and must still show the limit message. Nothing happens if that terminal was closed or no longer shows the message, the process ID now belongs to another program, the session is busy, or the meters still read the window as used up. Each reset is resumed once, with up to three attempts a minute apart; results appear in Insights notifications. A Codex terminal that cannot be linked to one rollout (for example two opened together in one folder) is resumed when the limit message is among its newest lines on screen, using the reset its rollouts or the Codex meter reported. macOS and Linux list Claude Code sessions without typing; Codex sessions are detected on Windows only.
- **Auto-resume for every CLI** (Windows): Grok Build, Antigravity (`agy`), Gemini CLI, Cursor Agent and Copilot CLI terminals are found by their process, listed on the Sessions card, and resumed like Claude Code and Codex. Their own screen must show the CLI's usage-limit message among its newest lines (for example "You hit your weekly limit." or "You have exhausted your quota on this model."). The reset comes from the message ("resets 10:10pm", "try again in 2h") or from that provider's meter. Without either, the session is listed as stopped and nothing is typed. A spending cap or an empty credit balance is not treated as a limit that resets. Instances an editor started without a terminal are not listed.
- Grok Build sessions are read from Grok's own records: the session title, and working or waiting from its turn events (also on macOS and Linux, where they are listed without typing). Cursor Agent terminals show the title of their chat. Each CLI's own busy hint is used, so a Cursor dialog's "Esc to cancel" is no longer read as a running turn, and Antigravity and Cursor at an empty prompt show as waiting for you. Copilot CLI's rate-limit messages ("Sorry, you've hit a rate limit … try again in 4 hours", "wait for your limit to reset in 3 hours 49 minutes") and Cursor's "ends on 8/14/2025" give the reset time.
- Fixed: the Windows session helper could not start once its script grew past the 32,767-character command-line limit; the script now goes in on standard input. Folder names and screen text from the helper keep non-English characters.
- Sessions card and chip: a session whose limit has already reset, or whose reset time was not reported, no longer shows a countdown stuck at "now"; it says the limit reset (type `continue` to resume) or that the reset time is unknown. Waiting on meters that still read 100% is shown as such. The card header shows how many sessions are running and how many are at a limit, and the chip tooltip matches the card. Fixed: switching **Resume after limit** while a scan was running could flip the checkbox back for up to ten seconds.
- Flyout light theme: the "Working" state and the network card's "Now:" line are readable. Settings: saved accounts to choose between are laid out on one line with spacing, with **Switch account** below them.

## 1.6.0 — 2026-10-14

- Added a persisted **Use combined X Subscription** toggle on desktop and Android, off by default. Combined mode shows one verified shared weekly meter across chips, flyout, Home, summaries and Plan widgets; Additional Usage credits stay separate and both account controls remain available.
- Shared totals require explicit weekly/reset and product-coverage evidence. Removed invented zero readings and product-percentage summation; monthly fallback usage keeps monthly reset semantics. Unverified usage links to the provider dashboard, and cached readings remain stale.
- Scoped caches, history and pending polls by subscription regime/account; changes during refresh discard the previous selection. Phone snapshots and linked credentials carry backward-compatible regime metadata. Linked replacement readings deduplicate shared-pool warnings by stable account ID.
- Fixed Grok/Cursor HTTP 403 handling, expired direct phone windows, stale account relabelling, missing desktop Cursor/Copilot dashboard routes and unavailable-state hints. Added regression coverage and refreshed sanitized desktop/native Android screenshots for both regimes.
- Stable desktop downloads; Android source and screenshots included. The optimized development APK uses the existing local key and is not attached to the public release when production signing is unavailable.

## 1.5.0 — 2026-10-11

- **Insights** on the desktop flyout/tray and Android toolbar: observed plan history for 24 hours, 7 days or 30 days, separated by account reference and reset segment. Up to 31 days retained; cached readings are excluded. Desktop exports CSV/JSON; Android exports JSON using the system file picker. Percentages are not token counts or costs.
- **Notification centre** records quota and network warnings with delivery-requested, suppressed or unavailable states. Snooze persists across restart; quiet hours still apply. Android offers one-hour snooze and resume.
- Desktop **network budget** counts captured traffic across apps independently of list filters, with a billing day, allowance, warning and observed-pace projection. Recording gaps and traffic the capture source cannot observe are excluded; this is not an ISP total.
- **Diagnostics** shows provider reading status, last successful/read times and capture health, with retry/account/network actions and a redacted JSON support report that excludes credentials, identities and traffic details.
- Desktop **display preferences**: system/light/dark theme, 100/115/130% text, compact flyout, provider visibility/order. Android adds theme, text size and Home provider visibility. System accessibility text scaling is retained.
- Desktop overview shows current reporting coverage, at-risk providers and the next reset. Meter cards support keyboard activation, progressbar semantics and focus preservation across refreshes.
- Forecast history and warning deduplication now separate known accounts. Stale or expired forecasts are not presented as current advice. Large-text flyouts fit the available desktop area and scroll when necessary.
- Android Claude authorization uses the expected state length; a malformed pasted code can be corrected without restarting approval. Null/malformed renewal fields no longer become literal tokens, and Codex can recover account identity and expiry from access-token claims.
- Android screenshots in the README: Home (light and dark), Data and Phone, rendered from the real screens with demo data by `ScreenshotsTest` and kept current by the *Android screenshots* workflow.
- Electron 44.7.0 and systeminformation 5.33.15.
- `npm test` installs the Electron binary first. Electron 44 downloads it on first use, and parallel test files could race to unpack it on Windows.

The Android optimized build uses the existing development signing key for an in-place local update. No public release or production Android signing key is created by this work.

## 1.4.0 — 2026-10-08

- **Pair a phone** on the flyout and in Settings shows a QR code and a typeable code immediately, and turns phone sharing on. The code lasts 10 minutes and stays on the flyout if Settings is closed. **Cancel** withdraws it.
- Android home screen widgets come in **4×2**, **4×1**, **2×1** and **1×1**. All presets can grow or shrink in both directions and refresh automatically in the background.
- Settings, the flyout and the Android app show which account each plan meter is reading. **Switch account** opens that tool's browser sign-in page; the meter follows the account signed in to its CLI. When Grok has more than one saved sign-in, pick the one the meters should follow. A paired phone can ask for the same switch; the computer asks you to confirm it.
- **Cursor** and **GitHub Copilot** meters when that account is signed in on this computer. Cursor shows Included, Auto and API usage for the current billing cycle. Copilot shows the chat, completions and premium allowances the plan includes. A Free plan is shown with those allowances. The strip leaves either one off when it is not installed. Copilot is excluded from Android; Codex remains available on both platforms.
- **Phone reads accounts directly.** On Android, **Accounts → Link sign-ins** asks the computer (you confirm there) to hand the phone its current Claude Code, Codex, Gemini, Grok and Cursor access tokens, so meters stay current away from the computer until each token expires. Refresh tokens never leave the computer. **Stop direct reading** in Settings → Phone, or on the phone, ends it.
- **Sign in on the phone** to Claude Code, Codex, Grok Build or Cursor for meters that work without the computer at all. Each phone sign-in is separate from the computer's, stays encrypted with an Android Keystore key, and is used only to read usage. Gemini reads through the computer link.
- Android Home is one compact list: each tool's main window as a bar and a large percentage, with one line for its reset or forecast and its next window. The computer's CPU, memory, GPU and disk are one line. Readings made on the phone are tagged **Direct** or **Phone**.
- Phone sign-ins survive temporary renewal failures; concurrent background refreshes cannot rotate the same refresh token twice. Sign-in verifies the first usage report, and cancelled attempts cannot overwrite a newer sign-in.
- Widgets retain cached percentages with an **Old** label and distinguish **Sign in** from **Retry**. Cached text readings and forecasts are preserved.
- Android release builds shrink unused code and resources while preserving background worker and widget identities.
- Cursor and Copilot reject missing or malformed quota values instead of displaying false 0% or 100% readings. Invalid Cursor billing dates no longer discard valid usage.
- Revoking a phone or stopping direct reading also blocks token requests that are still in progress.
- Updated desktop build dependencies to remove reported high and critical security vulnerabilities.

This release publishes desktop downloads only. Android changes are included in the source;
an Android APK is not attached.

## 1.3.0 — 2026-09-29

### Android app, settings window and forecasts

- **Settings window** (tray menu → Settings…, or ⚙ in the flyout): start at login, refresh interval, the "warn at" percentage (50–95%, was fixed at 80%), limit and forecast notifications, quiet hours, which chips the strip shows, automatic updates with a Stable or Beta channel, and phone sharing.
- **Burn-rate forecast**: the flyout shows when a plan window will reach 100% at the current pace, if that happens before it resets, and an optional notification says so once per window when it is half used.
- **Phone sharing** for the new Android app: pair a phone with a QR code and it shows this computer's plan meters. Off by default; the phone only receives the numbers, encrypted, and your logins never leave the computer.
- **Android app** (Android 10 and later, `UsageMonitor-<version>.apk` on each release):
  - **Plans**: the computer's Claude Code, Codex, Gemini and Grok Build meters with reset times and forecasts, plus its CPU, memory, GPU, disk and network, read over Wi-Fi every 30 seconds while open.
  - **Data**: live download and upload speed, mobile and Wi-Fi data today and this billing cycle, and data per app, from Android's own counts (needs Usage access).
  - **Data plan and caps**: billing day, monthly and daily mobile caps, a projection to the end of the cycle, and a notification when a cap reaches your warning level or runs out.
  - **This phone**: CPU clock per core, memory, storage, battery level, temperature and current, and heat status.
  - **Status bar speed** that updates every second, with a Quick Settings tile to switch it on and off.
  - **Widgets**: Plan meters, Data usage and Phone status. They refresh every 15 minutes in the background, every minute while the status bar speed is on, and whenever the app is opened.
  - **Alerts** like the desktop's (plan warning, limit reached, forecast), with quiet hours.
  - **Updates itself** from GitHub releases: it checks when opened and every six hours, checks the download's SHA-256 and signature, and installs it. Stable or Beta channel.
- Windows: GPU and disk readings come from one PowerShell process that stays running, instead of starting PowerShell every 5 seconds, which roughly halves the CPU the readings cost.

## 1.2.0 — 2026-09-29

### Two-row chips and system readings

- The chips strip is now two compact rows: each provider's mark with a short percentage, and download stacked over upload. Beside them are **CPU**, **MEM**, **GPU** (only when one is detected), **DISK** and **SPACE**. An unavailable reading shows a dash, and a value of 80% or more turns amber.
- CPU and memory refresh every 2 seconds, GPU and disk activity every 5 seconds, and storage every 30 seconds. On Windows DISK is the busiest physical disk's active time and SPACE is the fullest volume; hover either for per-drive values. On Windows the GPU and disk readings come from a short PowerShell query every 5 seconds. On macOS and Linux DISK shows read + write throughput, and GPU depends on driver support.
- Docked on the Windows taskbar, the strip is sized to the taskbar height and centered with an equal inset above and below, including on a 48px taskbar.

## 1.1.0 — 2026-09-28

### Automatic updates

- Usage Monitor now updates itself. It checks GitHub about 8 seconds after it starts, 30 seconds after the computer wakes or is unlocked, and every six hours, retries after 1, 5 and 15 minutes when offline, then installs the new version and restarts with a notification. It waits while you are working in the Network usage window or a menu.
- **Windows installer** and **Linux AppImage**: the new release is downloaded (only the changed blocks when possible), its SHA-512 checked, installed silently and started.
- **git clone**: fast-forwards to GitHub. Dependencies are reinstalled after the app has quit (`scripts/post-update.js`), because `npm ci` would delete the Electron binary the app runs from. Uncommitted changes, local commits and detached checkouts are left alone and reported.
- **Portable exe, zip, tar.gz and macOS**: one notification per new version with a direct download link, since these can't replace themselves.
- **Install updates automatically** replaces **Check for updates at startup** (an opt-out carries over). **Check for updates now** always works. The flyout footer shows the version and update status with **Check now** / **Download**.
- Releases now publish `latest.yml`, `latest-linux.yml`, `latest-mac.yml` and `*.blockmap` for installed copies to read.

### Fixes from the 2026-09-28 audit

See [`docs/audit-2026-09-28.md`](docs/audit-2026-09-28.md) for details.

- Updating a clone no longer breaks the app: the old updater ran `npm ci` while running, deleting its own Electron binary (A-01). Clones without an upstream branch update from `origin/main` (A-02); diverged history and hidden git credential prompts no longer look like failures (A-03, A-04); restarts go through normal shutdown so settings and network records are saved (A-05).
- Windows: Gemini no longer starts PowerShell and compiles a Credential Manager reader on every poll when you aren't signed in to Gemini (A-08). The `agy` binary is read asynchronously and only once per version when looking for its OAuth client (A-09).
- Chips and flyout move back onto a remaining screen when a monitor is unplugged (A-10).
- Errors, crashes and update activity are written to `logs/main.log` (1 MB, previous file kept) instead of being lost, and an uncaught error no longer opens a modal error box (A-11).
- The snapshot and alert caches are no longer rewritten every poll when nothing changed (A-12).
- Network usage: a failed CSV export shows why (A-13); a banner warns when records can't be saved, for example on a full disk or a removed records drive (A-14); domain updates for recorded connections use an index (A-17).

## 1.0.0 — 2026-09-26

First release: plan meters for Claude Code, Codex, Gemini and Grok Build; per-app network usage on Windows, macOS and Linux; installers for all three platforms.
