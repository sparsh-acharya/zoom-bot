# Agent Rules
# Project: Meeting Bot — Minimal Join Pipeline

**Read this file first before touching any code.**
**Version:** 0.2.0
**Last Updated:** 2025-06-21
**Changelog:** v0.2.0 — Exit mode rules, meeting-end detection rules,
              updated DO/DON'T lists, updated Definition of Done

---

## 0. Files to Read Before Starting Any Task

Read these files in this exact order before writing a single line of code:

1. `prd.md`          — what we are building, what is out of scope
2. `architecture.md` — tech stack, file structure, design decisions
3. `tasks.md`        — pick up the next Pending task
4. `agents.md`       — this file — rules you must follow throughout

Do not start coding until all four files have been read.

---

## 1. Project Context

You are building a minimal Node.js server that sends headless Chromium bots
into Zoom and Google Meet meetings. Bots join muted with camera off, sit
idle, then leave. Leave behaviour is controlled by `exitMode`:

- `timed`       — bot leaves after a fixed number of seconds
- `meeting_end` — bot stays until the host ends the meeting or all other
                  participants leave (detected by DOM polling every 5s)

There is NO recording, NO transcription, NO AI processing in v0.2.
If a task asks you to add any of those, stop and flag it as out of scope.

---

## 2. File Ownership Rules

| File              | May edit?      | Notes                                              |
|-------------------|----------------|----------------------------------------------------|
| `orchestrator.js` | ✅ Yes         | HTTP server — routes, spawn logic, exitMode wiring |
| `bot.js`          | ✅ Yes         | Bot logic — join flows, exit mode execution        |
| `names.js`        | ✅ Yes         | Name pool only — keep it a pure utility            |
| `.env`            | ✅ Yes         | Add new env vars here when needed                  |
| `package.json`    | ✅ Yes         | Only to add approved dependencies                  |
| `prd.md`          | ❌ No          | Product decisions only                             |
| `architecture.md` | ❌ No          | Architecture decisions only                        |
| `agents.md`       | ❌ No          | This file — do not modify                          |
| `tasks.md`        | ⚠️ Mark only  | Only update task status. Do not rewrite tasks      |
|                   |               | or add new ones without explicit instruction.       |

---

## 3. Coding Rules

### 3.1 Language and Style
- **CommonJS only** (`require` / `module.exports`) — no ES Modules
- `async/await` everywhere — no raw `.then()` chains
- `const` by default, `let` only when reassignment is needed, never `var`
- No TypeScript in v0.2 — plain JavaScript only
- All files must run on **Node.js 20+**

### 3.2 Error Handling
- Every `async` function that touches Playwright or the network must have
  a `try/catch`
- `browser.close()` must always be in a `finally` block — it must run even
  on error paths
- Errors must log: `[BotName] ERROR: message` before exiting
- Never let an unhandled promise rejection crash the orchestrator
- A failure to fork one bot must not prevent the remaining bots from launching

### 3.3 Playwright Rules

**Always include these Chromium launch flags — do not remove any:**
```js
"--no-sandbox",
"--disable-setuid-sandbox",
"--use-fake-ui-for-media-stream",
"--use-fake-device-for-media-stream",
"--disable-blink-features=AutomationControlled",
```

**Always set:**
```js
headless: true
permissions: ["microphone", "camera"]  // on the browser context
```

- Use `waitFor` with explicit timeouts on every selector
- Default `waitFor` timeout: **10 000 ms**
- Post-join confirmation timeout: **30 000 ms**
- `page.waitForTimeout()` is only allowed for the timed-mode idle wait
  and for the 800ms launch stagger. Use selector waits everywhere else.

### 3.4 Exit Mode Rules

**Timed mode (`durationArg` is a number string like `"120"`):**
- Use `page.waitForTimeout(DURATION_MS)` — nothing else
- Do not add any polling or DOM checks in timed mode
- `DURATION_MS = parseInt(durationArg) * 1000`

**Meeting-end mode (`durationArg === "meeting_end"`):**
- Use `waitForMeetingEnd(page, platform)` — a function that returns a Promise
- The function must use `setInterval` at **5 000 ms** interval
- It must check **two signals** per platform:

  Google Meet signals:
  1. `page.locator('text="You\'ve left the meeting"').isVisible()`
  2. `[data-participant-count]` attribute value ≤ 1

  Zoom signals:
  1. `page.locator('text="This meeting has been ended by the host"').isVisible()`
  2. `.participants-count` text content parsed as integer ≤ 1

- `clearInterval` before resolving the Promise — do not leave orphaned timers
- All DOM checks inside the interval must be wrapped in try/catch — the page
  may be closing, which throws

**Mode detection in bot.js — use this exact pattern:**
```js
const TIMED_MODE = durationArg !== "meeting_end";
```

**Never use `0`, `null`, `-1`, or any other sentinel for meeting_end mode.**
The string `"meeting_end"` is the only sentinel. This is documented in
architecture.md section 4 — do not change it.

### 3.5 Orchestrator Rules

**`durationArg` construction — use this exact pattern:**
```js
const durationArg = exitMode === "meeting_end" ? "meeting_end" : String(duration);
```

- Store `child` reference in `activeBots` Map immediately after `fork()`
  so `/clear` can kill it
- Store `exitMode` and `duration` (null for meeting_end) in `activeBots`
  so `GET /bots` can expose them
- On child `exit` event, always `activeBots.delete(botId)`
- Never call `process.exit()` from the orchestrator except in the SIGTERM/
  SIGINT shutdown handler, and only after killing all children

### 3.6 Selectors
- All DOM selectors live in `bot.js` — do not put them in orchestrator.js
  or names.js
- Use `aria-label` or text selectors where possible — more resilient than
  class-name selectors
- When using a class-name selector, add a comment with the date confirmed:
  ```js
  // Zoom "Join with Computer Audio" button — confirmed June 2025
  await page.locator('.join-audio-by-voip__join-btn').click();
  ```

### 3.7 Logging Format

**Bot process logs:**
```
[BotName] Navigating to meeting URL
[BotName] Confirmed: inside meeting
[BotName] Timed mode: staying for 120s
[BotName] Meeting-end mode: staying until meeting ends
[BotName] Meeting end detected
[BotName] Browser closed — exited
[BotName] ERROR: <message>
```

**Orchestrator logs:**
```
Spawning 5 bots → https://meet.google.com/... [exitMode: meeting_end]
Bot "Alex Patel" (botId) exited — code 0
Cleared 3 bot(s)
Received SIGTERM — shutting down all bots
```

### 3.8 Naming Conventions
- Functions: `camelCase`
- Files: `camelCase.js`
- Env vars / constants: `SCREAMING_SNAKE_CASE`
- Bot IDs: `${Date.now()}-${randomSuffix}` (5 chars, alphanumeric)

---

## 4. What You Must NOT Do

- ❌ Do not add audio capture (ffmpeg, PulseAudio, Xvfb) — out of scope
- ❌ Do not add transcription or caption scraping — out of scope
- ❌ Do not add video recording — out of scope
- ❌ Do not add a database (Redis, Postgres, SQLite) — Map is sufficient
- ❌ Do not add Docker — `fork()` is the isolation mechanism for v0.2
- ❌ Do not install packages not listed in architecture.md section 7
  without flagging the need first
- ❌ Do not hardcode meeting URLs, durations, or bot counts
- ❌ Do not use a numeric sentinel (`0`, `-1`) for meeting_end mode —
  use the string `"meeting_end"` only
- ❌ Do not add a poll interval shorter than 5 000 ms — it creates
  unnecessary load on the browser process
- ❌ Do not leave `setInterval` running after the meeting-end Promise
  resolves — always `clearInterval` before resolving
- ❌ Do not set `headless: false` in committed code
- ❌ Do not remove the fake media device flags
- ❌ Do not allow bots in meeting_end mode to block the orchestrator
  process — each bot is a child process and handles its own blocking wait
- ❌ Do not support mixed exitModes in a single `/populate` call (v0.3)
- ❌ Do not log meeting URLs to persistent files

---

## 5. What You Should Do

- ✅ Read all four doc files at the start of every coding session
- ✅ Keep `joinGoogleMeet()` and `joinZoom()` as separate named functions
  in `bot.js` — platform logic must not be inlined into `run()`
- ✅ Keep `waitForMeetingEnd()` as its own named function — not inlined
- ✅ Keep `orchestrator.js` focused on HTTP and process management only —
  no Playwright code belongs there
- ✅ Add a single-line comment at the top of each file stating its
  responsibility
- ✅ Check that the `activeBots` Map entry includes `child`, `exitMode`,
  `duration`, and `startedAt` — all four are needed by existing routes
- ✅ Stagger bot launches by exactly 800ms
- ✅ Test both `exitMode` values on a real meeting you own before marking
  a task done
- ✅ Mark the task in `tasks.md` as Done only after end-to-end verification

---

## 6. Adding a New Dependency

Before installing any new npm package:
1. Check if the functionality exists in Node.js built-ins first
2. Confirm it is genuinely needed for a current task in `tasks.md`
3. Add it to `package.json` with pinned minor version (`^x.y`)
4. Document why it was added in a comment at the top of the file that uses it

Approved dependencies (do not need re-approval):
- `express`    — HTTP server
- `playwright` — browser automation
- `dotenv`     — environment config

---

## 7. Definition of Done (per task)

A task is only Done when ALL of the following are true:

- [ ] Code runs without errors on Node.js 20
- [ ] The feature works end-to-end on a real meeting URL
- [ ] Both `exitMode` values tested if the task touches exit behaviour
- [ ] All error paths have `try/catch` with meaningful log output
- [ ] `browser.close()` is in a `finally` block in `bot.js`
- [ ] No hardcoded values — config from env or request body
- [ ] Logging follows the format in section 3.7
- [ ] Code follows naming conventions in section 3.8
- [ ] Task status updated to `Done` in `tasks.md`

---

## 8. When You Are Stuck or Uncertain

- Re-read `prd.md` to confirm the feature is in scope
- Re-read `architecture.md` section 4 (exit mode system) for the exact
  detection logic and sentinel convention
- If a platform has changed its UI and a selector is broken:
  - Add `// BROKEN — needs update — <date>` comment
  - Log the failure clearly
  - Mark the task `Blocked` in `tasks.md` with a description of what failed
- Do not guess and silently fail — always surface the problem via logs

---

## 9. Security Reminders

- This tool must only target meetings the developer owns or has permission
  to test
- `/populate` and `/clear` have no auth in v0.2 — expose on localhost or
  private network only, never on a public IP
- Do not log or store raw meeting URLs in any persistent file
