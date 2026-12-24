# Codex Peek — Claude Code ↔ Codex / Codex ↔ Codex Harness

**Claude Code builds it, Codex verifies it.** Talk to Claude Code in VS Code the way you always do. The harness carries the work through build → verify → fix → verify again, and a dashboard shows exactly where it stands. Nobody copies answers from one AI to the other. If you prefer, Codex can be the implementer too (Codex ↔ Codex), chosen per project.

![Overview — the current instruction's verification, past instructions, and this project's map, rules and parking lot](https://raw.githubusercontent.com/kimbyungsu/codex-peek/main/docs/dashboard.en.png)

*Every picture here is the real dashboard; what is inside is a made-up sample project (my-shop).*

## What it does for you

| When this happens | The harness |
|---|---|
| "Done!" — but it doesn't actually work | Before the answer ends, Codex opens the code itself and gives a verdict. Without a real verdict on record, ending the turn is blocked. |
| Something is edited after it passed | That pass no longer counts; it is verified again. |
| Something you asked for gets dropped or changed on the way | Your own words are attached to the verification request, verbatim. The implementer cannot pick or remove them. |
| Verification goes round and round | You set how many rounds one instruction may take. At the cap it says "cap reached", never "pass", and sorts out what is left. |
| The verifier's evidence looks doubtful | Cited files and lines are checked for existence. A file with no trace of being read is asked about once more in the same conversation. |
| The model or reasoning effort changed without you noticing | A yellow warning appears when the answer used something other than what you picked, and a record is kept of when it appeared and went away. |
| The same finding keeps coming back | Rule candidates are drawn from your chat and the verification log. You alone decide what goes in. |
| A program was killed in the middle of a verification | The next verification clears the leftovers by itself and carries on. |

It cannot guarantee that a model's judgment is right. See [Honest limits](#honest-limits).

## See it

### Live Verify — who is doing what right now

![Live Verify — steps, the model each role actually used, results by round with findings](https://raw.githubusercontent.com/kimbyungsu/codex-peek/main/docs/readme-verify.en.png)

It shows which step you are in, which round it is, and how long it usually takes. Click a round for its findings, the files they cite and whether each one was fixed; open **Full conversation** to read the Codex answer as it was written. The role cards show the **model and effort that actually answered**, not just the ones you configured.

### Verify Setup — when, how widely, how many rounds

![Verify Setup — harness mode, when to verify, how widely to look, rounds per instruction, recon](https://raw.githubusercontent.com/kimbyungsu/codex-peek/main/docs/readme-setup.en.png)

These values apply to this project only. Further down are the **rule boxes** you write yourself and the **rulebook** of rules you approved.

### Scout — how far does this change reach? (3-track only)

![Scout — the latest run, what it received and judged, and its effect](https://raw.githubusercontent.com/kimbyungsu/codex-peek/main/docs/readme-scout.en.png)

When code or config files change, a scout AI looks for places the change may affect and hands them to the implementer. It never decides pass or fail. The same screen shows, in numbers, whether scouting actually helped.

### Verify Stats — how it has been going

![Verify Stats — pass rate, verdict distribution, 14-day trend, activity by hour](https://raw.githubusercontent.com/kimbyungsu/codex-peek/main/docs/readme-stats.en.png)

There are also screens for **Sessions** (which Codex conversation to link), **Project Map** (the repository's files and their known links) and **Settings** (theme, models, verify principles, timeout, language).

## From one message to a verified answer

![Your message, the implementer, the verifier, the answer — and what the harness enforces](https://raw.githubusercontent.com/kimbyungsu/codex-peek/main/docs/architecture.en.png)

## Requirements

- **Claude Code** (hooks support) and **OpenAI Codex** — the codex binary is found automatically (ChatGPT VS Code extension, `PATH`, or `CODEX_BIN`).
- **Node.js 20+** (used by the hooks; the setup flow checks that the path actually runs).

## Getting started

1. Install this extension.
2. A notification appears if the verification hooks aren't registered yet. Click **Review & install**, check what will change (the file, its backup, the 4 hook lines), then click **Install**. You can reopen it any time from the command palette: `Codex Bridge: Claude Code 검증 훅 설치`.
3. Click **Codex** in the status bar to open the dashboard, go to **Verify Setup** and pick *When to verify*. It starts as Off.
4. Talk to Claude Code as usual. The first verification creates and links this project's Codex conversation.

Verification takes effect right away: Claude Code watches the settings file, so a session that already had this file picks the change up without restarting. A session that started when the file did not exist needs a restart.

## Install from GitHub

For the complete extension, bridge, hooks, and developer scripts (retro/reconcile/sync — the 3-track recon runtime itself is bundled in the marketplace build as well), download **[codex-peek-0.1.113-installer.zip](https://github.com/kimbyungsu/codex-peek/releases/download/v0.1.113/codex-peek-0.1.113-installer.zip)**, extract it, then run `install.cmd` on Windows or `sh install.sh` on macOS/Linux. Node.js 20+ is the only prerequisite; the bundle includes a prebuilt VSIX, so `npm install` is not required. Finish with **Developer: Reload Window** in VS Code.

If `0.1.113` is already installed, the bundled installer backs up and overlays only the changed runtime files instead of asking VS Code to force-delete the live extension directory. For an extension-only install (verification, dashboard and 3-track recon all work), install **[codex-bridge-0.1.113.vsix](https://github.com/kimbyungsu/codex-peek/releases/download/v0.1.113/codex-bridge-0.1.113.vsix)** with **Extensions: Install from VSIX...**; existing `0.1.113` installations should use the full bundle for a safe same-version refresh. Checksums are published as `SHA256SUMS.txt` on the **[v0.1.113 release page](https://github.com/kimbyungsu/codex-peek/releases/tag/v0.1.113)**.

---

## How it works in detail

### Two harness modes

- Pick **Claude Code ↔ Codex** (default) or **Codex ↔ Codex** at the top of Verify Setup. The choice is saved per project and per language, and role names, who receives the rules, and the work-token card follow it. Rules are kept separately per mode; stage principles, the scout journal and the Project Map are shared by the project.
- In **Codex ↔ Codex**, the Codex conversation you start or resume is pinned as the implementer (with the first prompt as a fallback when a list click does not resume it). The verifier is the same conversation Claude Code ↔ Codex uses unless you pick another; one conversation can never hold both roles.
- **Codex hooks are reviewed first.** With your consent, four lines (SessionStart, UserPromptSubmit, PostToolUse, Stop) are merged into `~/.codex/hooks.json`, with a backup and your other hooks preserved. The extension also checks that Codex trusts them, and shows a red alert you cannot dismiss while they are not running. Reopen the review with `Codex Bridge: Codex 구현 훅 설치`.

### Linking and the timeout

- A workspace is linked to one Codex conversation, and the link survives reloads, compaction and restarts. Only one verification runs per workspace at a time. If only the window that was waiting closed, don't resend; look at the dashboard or `ask-active status`.
- If the verification itself was cut off (you stopped the conversation, or a program was killed), the next one checks that it and its Codex have really ended and clears the leftover markers by itself. A verification that did not finish does not count as verified.
- **Settings → Timeout** takes 1–60 minutes (default 8, shared by all projects) and is the real deadline of the verification job, even if the caller's own 10-minute window closes first.
- Raw `codex` calls **from Claude Code** are guarded so they go through the bridge. Your own terminal is untouched.

### Your rules

- One line is one rule. Implementer rules are added every turn (or only in plan mode); Codex rules go in front of every verification request. An empty box adds nothing.
- With the **checklist** on, each answer must end with *complies / violated / n/a — reason* for every rule; a missing checklist sends the answer back. The harness checks that it was written, not that it is true.
- **Vibe-coding recommended rules** (Claude rule box) adds one prepared guideline after your own lines.
- Rules belong to one project. Nothing is inherited by another.

### Verification

- **When** — Off (default), on code change, on plan confirm or code change, or every turn. Changes are detected from edit-tool records and, in a git repository, from `git status` — no tokens spent, no keyword guessing. Outside git, for ignored files, or if `git status` fails, only edit-tool records are used.
- **What counts** — a real, successful Codex answer given after your latest message and after the last change. Echoed commands, empty answers and earlier turns don't count.
- **How widely** — **Core** (default, recommended): the implementer carries on until the feature you asked for works, and the verifier judges only your request, the approved rules, and the existing behavior this change directly touches. Situations assumed only for the verification, or newly invented expectations, are noted, not failures. These guidelines are registered as a checklist (not added while verification is Off). **Integrity** searches widely across call sites, races, regressions and docs, for use before a release.
- **How many rounds** — 2, 3 (recommended), 5, unlimited (default) or your own number, counted again from each message you send. At the cap no more verification runs: the implementer sorts the last findings into *fixed / rebutted with evidence / parked / yours to decide*, and asks only if the last group is not empty. If even that is missing, a red **cap closeout missing** alert stays.
- The notice that blocks an unverified ending repeats at most three times per turn; after that a red alert is left and the turn may end, so nothing hangs forever.
- **Stage baselines** (Settings → Verify principles → **Stage Baselines**) — the built-in guidelines for each stage can be viewed, edited and restored.

### Rulebook, decisions and parking lot

- The **rulebook** is what the verifier uses to decide what to block and what not to. Some rules always apply; archived ones are attached only when they match the work. Candidates come from what you said in chat and from repeated findings or unused rules in the log. **The rulebook changes only when you approve.** If a new rule overlaps or contradicts an old one, you first see what would be removed or trimmed, and a single approval tidies both.
- The **decision ledger** holds only what the implementer cannot decide alone (product direction, accepted risk, scope).
- The **parking lot** keeps findings beyond the current work and things you asked to postpone; the implementer sees postponed items again before changing code.
- Both ledgers are under **Live Verify → Records**, next to evidence rechecks, rule self-checks, cap closeouts and model & effort warnings.

### Alerts, models and language

- **Red** — verification failed, a turn ended unverified, cap closeout missing, linked conversation not found, Codex hooks not running. **Yellow** — hold/unable, doubtful evidence, model or effort differs from what you picked, install mismatch and similar. Alerts close by themselves once the cause is resolved; only those with no later success to check wait for you to acknowledge them.
- **Claude's model and effort** — when you change them in a window, that window tells you right away, and also when an answer came out different without a change. What you pick is remembered for that project in its `.claude/settings.local.json`, so another project's change doesn't leak in (a project you never picked for is remembered with what it was using; only the model and effort are touched). Turn it off with `codexBridge.pinClaudeChoicePerProject`, or unpin on the dashboard. The effort `max` is a value Claude Code does not save, so reopening such a project tells you the window may have opened with another effort. The file has no lock shared with Claude Code, so a Claude Code save landing within about 1 ms of this write can be lost.
- When a model or effort warning appeared and when it went away is kept under **Live Verify → Records → Model & effort warnings** (per project, last 30 days, up to 40).
- **Korean / English** — Settings → Language, shared by every project. It switches the screens, the guidelines given to the AIs and the verdict line. Rules, stage baselines and recon settings are stored in **per-language slots**; the scout-target folder is a fact rather than language content, so an empty slot uses the other slot's value.

### Recon (3-track) at a glance

2-track (default) is build and verify; 3-track adds the scout. Four steps, each marked by whether it calls an AI:

1. **Change sensing** — files you are editing plus files that used to change with them (formerly "scope ledger"). No AI call.
2. **Scout result** — a scout AI previews how far the change reaches (formerly "impact map"). One AI call: Claude scout = no separate billing, within the usage you already have (the default in Claude↔Codex mode) / DeepSeek scout with a key / Codex scout within your existing Codex account usage (the default in Codex↔Codex mode).
3. **Field journal** — what turned out right or wrong accrues automatically through verification (formerly "observed/MAP ledger"). No extra AI call.
4. **Field manual** — stamp items into repository docs (docs/MAP.md) only if you want to. After you run the cutover command yourself, the old document is frozen and new approvals go to the Project Map.

- The harness runs the scout when code or config files changed and the last result is not current, right before a verification or at the end of the turn. If the scout's CLI or key is missing, the dashboard says why and nothing impossible is demanded. After two missing results in a row it stops and offers **Retry**.
- **Plan gate** (on in 3-track): if the scout result is missing or stale, a scout run is requested before a plan is confirmed, at most twice per session; errors never block. Turn it off with `node "<bridge home>/scope-gate.js" <repo> off`.
- "Changed together" hints come from local git history. Without history they say "no data", which is normal; scouting still works from recently modified files. If the folder you opened differs from the repository you develop, the harness notices from where the cited files live and offers a one-click setup card.
- A journal link becomes **Verified** after one later verification selects it and actually reads and cites both files. When a run only cites the two files together without selecting the link, two separate runs are needed, and a run counts only if it passed, really opened both files, and the harness had not sent that pair to it together. Verified means "included first next time", not "changed in your code".

### Project Map

A map of the repository's files and their known links, kept in `project-map/`.

- **First draft** — created after you consent when switching 3-track on. It only scans files: no AI call, nothing sent.
- **Automatic semantic enrichment (separate opt-in)** — pick a provider (Claude / DeepSeek / Codex / auto) and consent to automatic runs. When the map is new or sources change, the draft and source excerpts are sent to that provider to fill in meaning and links. Only answers whose quotes match the text that was sent are accepted, and meaning that needs judgment goes through a Codex verdict. **Excerpt scope**: choose files and characters per file — Light 8/2,000 · Recommended 10/3,000 (default) · Large 15/4,000 · Max 20/4,000. **Re-asking**: after a rejected answer the map draft and source excerpts are sent again as in the first request, plus a classification of which items were dropped and at which step; the previous answer's sentences are not part of that classification. One exception: when a DeepSeek answer has the wrong format, it is asked once more on the spot with the first request and that answer attached.
- **Waiting, choices, recovery** — changes that could not be verified wait on their own without stopping the rest; proposals Codex cannot judge are closed without being added; proposals interrupted halfway are released by the harness and done again. You are asked only when two of your own policies oppose each other. A damaged map is restored in two confirmed steps, with a backup.
- **Project Map operations** (on the Project Map screen) — how current the map is, how recent enrichment went, what waits for your choice, and external calls by purpose. The screen covers 28 days, logs are kept for 60 days, and the numbers are neither a service bill nor a map-accuracy score. In 2-track mode the cards are hidden and the two statistics logs and Project Map reader are not read.
- Large repositories: up to 100,000 entries and 20 folder levels, about 10,000 journal events and the latest 30 scout results. Reaching a limit is reported as partial, never as complete.

### Statistics

Verifications and clean-pass rate for 7 days, verdict distribution for 28 days, a 14-day trend, activity by weekday and hour, tokens by model and effort, the implementer's work tokens, and a per-project comparison. In 3-track, the **3-track contribution card** is on the Scout screen and Project Map operations is on the Project Map screen. Everything is computed from records on this PC.

## Safety & privacy

- **No telemetry and no server of our own.** All bridge data stays in local files. Data leaves the machine by exactly four routes: a Codex verification, a DeepSeek key you registered, the Claude scout, and the Codex scout. The CLIs run are *your* local `codex` and `claude`; their traffic to OpenAI/Anthropic is what those CLIs normally do.
- **Codex verification** sends the request plus automatic attachments: map slices, coupling lines, the harness's base guidelines, and the messages you wrote for this work (what you typed and what you chose in question windows). Long key-shaped strings, email addresses, links that start with http, and file paths that start with a drive letter, `/folder/`, `~/` or `\\` are masked; `folder/file` paths, whatever follows a space inside a path, addresses written without http, short passwords, phone numbers, names and business content are not. The harness's own copy is deleted after 30 days, but what was sent stays in Codex's own conversation records.
- **The Claude scout** sends its evidence package through your Claude CLI, and **the Codex scout** through your codex CLI as one forced-read-only run separate from verification.
- **A DeepSeek key adds two flows** (key registration = consent): ① the evidence package, when a DeepSeek scout *runs* — you start it (in a folder without git history the dashboard's *Run the scout now* does the same; after two missing results in a row, so does *Retry*), or the harness runs it in 3-track on a turn that changed code or config files while the result was not current (and once more without a code change after the provider answers again or the scout, its settings or the installation change; it stops after two missing results in a row); ② a single connection check when you newly pick DeepSeek as the scout. Viewing the dashboard sends nothing.
- **Verification runs read-only with networking off** by default. `ask --net` allows networking for that one run, still read-only.
- Codex session files are **read-only**, except when you press and confirm "permanently delete".
- `settings.json` is changed only after your consent, with a timestamped backup; other hooks are preserved. Uninstalling the extension removes only what it installed — your links, rules and stats are kept.
- Full policy docs: [PRIVACY](https://github.com/kimbyungsu/codex-peek/blob/main/PRIVACY.md) · [SECURITY](https://github.com/kimbyungsu/codex-peek/blob/main/SECURITY.md) · [COMPATIBILITY](https://github.com/kimbyungsu/codex-peek/blob/main/COMPATIBILITY.md)

## Honest limits

- The harness enforces that a real verification happened. It cannot guarantee that the verifier's *judgment* is correct, which is why the dashboard shows the actual conversation instead of just a green badge.
- Rules stay in front of the model every turn, but a model can still follow them only on paper.
- Model and effort comparison uses answers from the last 7 days in the same conversation. After a longer break, warnings stay quiet until the first new answer.
- "Doubtful evidence" is a hint, not a verdict; piped or truncated commands can cause a false one.
- A Codex update can change its log format or commands. If something breaks, run `node ~/.codex-bridge/codex-bridge.js doctor`.

## Docs & source

Full documentation (Korean): **https://github.com/kimbyungsu/codex-peek**
Issues & feedback: https://github.com/kimbyungsu/codex-peek/issues

## License

MIT
