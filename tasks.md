# Task List
# Project: Meeting Bot — Minimal Join Pipeline

**Version:** 0.2.0
**Last Updated:** 2025-06-21
**Changelog:** v0.2.0 — Added TASK-05 (exit mode system), TASK-06 (meeting-end
              detection), TASK-07 (integration tests for both modes).
              Renumbered former TASK-05 onwards.

---

## How to use this file

- Pick the next `Pending` task in order (lowest number first)
- Read every file listed under "Read before starting" for that task
- Implement, verify end-to-end on a real meeting, then mark `Done`
- If blocked (broken selector, unexpected platform behaviour), mark `Blocked`
  and add a note explaining what failed and what you tried

Status values: `Pending` | `In Progress` | `Done` | `Blocked`

---

## TASK-01 — Project scaffold and environment setup

**Status:** Done
**Read before starting:** prd.md, architecture.md, agents.md

**What to build:**
Set up the project folder with the correct file structure, install all
dependencies, and verify the dev environment is working.

**Acceptance criteria:**
- [ ] Folder structure matches architecture.md section 2 exactly
- [ ] `package.json` has `name`, `version`, `main`, and all three dependencies
      with pinned minor versions
- [ ] `.env` created with `PORT=3000` and `BOT_DURATION_SECONDS=120`
- [ ] `node orchestrator.js` starts without errors and logs the port
- [ ] `curl http://localhost:3000/bots` returns `{ "active": 0, "bots": [] }`
- [ ] `npx playwright install chromium` completes without error

**Files to create:**
`package.json`, `.env`, `orchestrator.js` (stub), `bot.js` (stub),
`names.js` (stub)

---

## TASK-02 — Random name generator

**Status:** Done
**Read before starting:** architecture.md section 3 (names.js), agents.md section 3.8
**Depends on:** TASK-01

**What to build:**
Implement `names.js` with a pool of first and last names and two exported
functions: `randomName()` and `uniqueNames(count)`.

**Acceptance criteria:**
- [ ] `randomName()` returns a string in "FirstName LastName" format
- [ ] `uniqueNames(5)` returns an array of 5 strings with no duplicates
- [ ] `uniqueNames(20)` returns 20 unique names without hanging
- [ ] First name pool has at least 20 names
- [ ] Last name pool has at least 15 names
- [ ] Both functions exported via `module.exports`
- [ ] No external dependencies — Node.js built-ins only

**Files to edit:** `names.js`

---

## TASK-03 — Orchestrator HTTP server (base routes)

**Status:** Done
**Read before starting:** prd.md section 5, architecture.md sections 3–5,
agents.md sections 3.1 and 3.5
**Depends on:** TASK-02

**What to build:**
Implement the Express HTTP server in `orchestrator.js` with all three routes,
the `activeBots` Map, and `fork()` spawning logic. Bot.js can be a stub that
just logs and exits — full bot logic comes in later tasks.

**What to implement in this task:**
- `POST /populate` — validate body, spawn bots via `fork()`, return response
- `GET /bots` — return active bot list from Map
- `POST /clear` — kill all child processes
- SIGTERM / SIGINT shutdown handler (kill children then exit)
- 800ms stagger between bot launches

**`exitMode` wiring (implement now, even though bot.js is a stub):**
- Accept `exitMode` field (`"timed"` | `"meeting_end"`) with default `"timed"`
- Accept `duration` field with default `BOT_DURATION_SECONDS`
- Compute `durationArg` using the sentinel pattern from architecture.md section 4:
  ```js
  const durationArg = exitMode === "meeting_end" ? "meeting_end" : String(duration);
  ```
- Pass `durationArg` as the third CLI arg to each bot child process
- Store `exitMode` and `duration` (null for meeting_end) in `activeBots` Map

**Acceptance criteria:**
- [ ] `POST /populate` with valid body returns 200 with bots array + exitMode field
- [ ] `POST /populate` with missing `meetingUrl` returns 400
- [ ] `POST /populate` with non-Zoom/Meet URL returns 400 "Unsupported platform"
- [ ] `POST /populate` with `botCount > 20` returns 400
- [ ] `POST /populate` with invalid `exitMode` returns 400
- [ ] `POST /populate` with `exitMode: "meeting_end"` returns
      `duration: "until meeting ends"` in response
- [ ] `GET /bots` shows `exitMode` and `duration` per bot
- [ ] `POST /clear` kills all child processes
- [ ] SIGTERM kills all children before orchestrator exits
- [ ] `activeBots` Map cleaned up on child exit

**Files to edit:** `orchestrator.js`

---

## TASK-04 — Google Meet join flow

**Status:** Blocked
**Blocked note (2026-06-21):** Code/selectors work — with the host present the bot
navigates, sets name, mutes mic, turns off camera, and clicks Join. Google then shows
"You can't join this video call — No one can join unless invited or admitted by the
host" and refuses entry, even with the host genuinely sitting in the call ready to
admit (verified). A human anonymous guest gets an "Ask to join" knock in the same
situation; the automated client is refused outright. This is Google's anti-abuse /
anonymous-join restriction, not a broken selector. Same class of wall as Zoom (TASK-05).
Getting past it would require sign-in (out of scope per PRD §10) or anti-bot evasion
(out of bounds). Headless anonymous guest-join is not feasible for Google Meet.
**Read before starting:** architecture.md section 5 (data flow),
agents.md sections 3.3 and 3.4
**Depends on:** TASK-03

**What to build:**
Implement the Google Meet join flow in `bot.js`. Bot reads `durationArg` from
`process.argv` but only needs to implement timed mode for this task —
meeting-end mode comes in TASK-06.

**What to implement:**
1. Read `meetingUrl`, `displayName`, `durationArg` from `process.argv`
2. Detect platform from URL (`meet.google.com` → google_meet)
3. Launch headless Chromium with all required flags
4. `joinGoogleMeet(page)`:
   - Navigate to URL
   - Dismiss guest sign-in prompt if present
   - Fill display name
   - Toggle mic off, camera off
   - Click "Join now" / "Ask to join"
   - Confirm inside (wait for captions button or participant panel)
5. If `TIMED_MODE`: `page.waitForTimeout(DURATION_MS)` then exit
6. `browser.close()` in `finally` block always

**Acceptance criteria:**
- [ ] Bot appears in Google Meet participant list with correct name
- [ ] Bot shows as muted with camera off
- [ ] Bot leaves after configured duration (timed mode)
- [ ] All Playwright calls have `try/catch` with `browser.close()` in `finally`
- [ ] Logs: navigating, name set, mic off, camera off, join clicked,
      confirmed inside, timed mode message, left
- [ ] Works on a real Google Meet link (guest access enabled)

**Test:**
```bash
node orchestrator.js
curl -X POST http://localhost:3000/populate \
  -H "Content-Type: application/json" \
  -d '{"meetingUrl":"https://meet.google.com/YOUR-CODE","botCount":1,"exitMode":"timed","duration":30}'
```
Verify bot appears, stays 30s, then leaves.

**Files to edit:** `bot.js`

---

## TASK-05 — Zoom join flow

**Status:** Blocked
**Blocked note (2026-06-21):** Code/selectors work — bot reaches the "Enter Meeting
Info" screen, fills the name, and clicks Join. Zoom then shows "Sign in to join — We
detected you may be a bot. Automated bots aren't allowed to join this meeting or
webinar and must use Zoom RTMS." This is Zoom platform-level bot detection, not a
broken selector. Sanctioned paths are authenticated sign-in (out of scope per PRD §10)
or Zoom RTMS/SDK (different architecture, out of v0.2 scope). Defeating the detection
would require anti-bot evasion, which is out of bounds. Headless guest-join via the web
client is no longer feasible for Zoom.
**Read before starting:** architecture.md section 5, agents.md section 3.4
**Depends on:** TASK-04

**What to build:**
Add the Zoom join path to `bot.js` as a `joinZoom(page)` function. Platform
detection (`meet.google.com` → google_meet, `zoom.us` → zoom) routes to the
correct join function.

**What to implement:**
1. `detectPlatform(url)` function — returns `"google_meet"` | `"zoom"` | `null`
2. Return 400-equivalent (log error + `process.exit(1)`) if platform is null
3. `joinZoom(page)`:
   - Rewrite URL: `zoom.us/j/` → `zoom.us/wc/join/`
     (handle both `zoom.us` and `us02web.zoom.us` prefixes)
   - Navigate to rewritten URL
   - Fill display name (`input#inputname`)
   - Click join button (`.preview-join-button`)
   - Click "Join with Computer Audio" (`.join-audio-by-voip__join-btn`)
   - Confirm inside (wait for `[aria-label="Participants"]`)

**Acceptance criteria:**
- [ ] Bot appears in Zoom participant list with correct name
- [ ] Bot shows as muted with camera off
- [ ] Bot leaves after configured duration (timed mode)
- [ ] URL rewriting handles both `zoom.us/j/` and `us02web.zoom.us/j/`
- [ ] All class-name selectors have a comment with date confirmed working
- [ ] Unsupported platform URL logs error and exits with code 1
- [ ] `detectPlatform()` is a standalone named function, not inlined

**Test:**
```bash
curl -X POST http://localhost:3000/populate \
  -H "Content-Type: application/json" \
  -d '{"meetingUrl":"https://zoom.us/j/YOUR-ID","botCount":1,"exitMode":"timed","duration":30}'
```
Verify bot appears, stays 30s, then leaves.

**Files to edit:** `bot.js`

---

## TASK-06 — Meeting-end exit mode (detection logic)

**Status:** In Progress
**Read before starting:** prd.md section 4 (F-03, F-04),
architecture.md section 4 (exit mode system — read this carefully),
agents.md section 3.4 (exit mode rules)
**Depends on:** TASK-05

**What to build:**
Implement meeting-end exit mode in `bot.js`. When `durationArg === "meeting_end"`,
the bot stays in the meeting and polls the DOM every 5 seconds until it detects
the meeting has ended, then exits cleanly.

**What to implement:**
`waitForMeetingEnd(page, platform)` — returns a Promise that resolves when
the meeting ends. Must check both signals per platform:

Google Meet:
1. `page.locator('text="You\'ve left the meeting"').isVisible()`
2. `[data-participant-count]` attribute ≤ 1

Zoom:
1. `page.locator('text="This meeting has been ended by the host"').isVisible()`
2. `.participants-count` text content parsed as integer ≤ 1

Rules:
- Poll interval: exactly 5 000 ms
- `clearInterval` before resolving (no orphaned timers)
- All DOM checks inside the interval wrapped in `try/catch`
- `TIMED_MODE = durationArg !== "meeting_end"` — this exact check, nothing else

**Acceptance criteria:**
- [ ] Bot with `exitMode: "meeting_end"` stays in meeting indefinitely
- [ ] Bot exits within 5s of host ending Google Meet
- [ ] Bot exits within 5s of host ending Zoom meeting
- [ ] Bot exits within 5s of all other participants leaving (count ≤ 1)
- [ ] `POST /clear` still works on meeting_end bots (SIGINT kills process)
- [ ] No `setInterval` left running after the Promise resolves
- [ ] All poll-loop DOM checks wrapped in `try/catch`
- [ ] `GET /bots` shows `"exitMode": "meeting_end"` and `"duration": null`
      for these bots

**Test (meeting-end — host ends):**
```bash
curl -X POST http://localhost:3000/populate \
  -H "Content-Type: application/json" \
  -d '{"meetingUrl":"https://meet.google.com/YOUR-CODE","botCount":1,"exitMode":"meeting_end"}'
```
Verify bot joins, stays, then exits when you (the host) end the meeting.

**Test (meeting-end — everyone leaves):**
Same as above but leave the meeting yourself instead of ending it.
Bot should detect count ≤ 1 and exit.

**Files to edit:** `bot.js`

---

## TASK-07 — Multi-bot parallel launch test (both exit modes)

**Status:** Pending
**Read before starting:** prd.md section 9 (success criteria), agents.md section 7
**Depends on:** TASK-06

**What to build:**
No new code — this is an integration test task. Verify that multiple bots
work correctly in parallel across both platforms and both exit modes.

**Test matrix — run all of these:**

| # | Platform     | botCount | exitMode     | What to verify                          |
|---|--------------|----------|--------------|-----------------------------------------|
| 1 | Google Meet  | 5        | timed (60s)  | All 5 appear, leave after 60s           |
| 2 | Google Meet  | 3        | meeting_end  | All 3 stay, leave within 5s of host end |
| 3 | Zoom         | 5        | timed (60s)  | All 5 appear, leave after 60s           |
| 4 | Zoom         | 3        | meeting_end  | All 3 stay, leave within 5s of host end |
| 5 | Google Meet  | 3        | meeting_end  | Leave within 5s of last human leaving   |
| 6 | Either       | 3        | timed (120s) | POST /clear removes all immediately     |

**Acceptance criteria:**
- [ ] All 6 test cases pass
- [ ] `GET /bots` count is accurate during and after each test
- [ ] One intentionally bad URL returns 400 without affecting other requests
- [ ] No orphaned Chromium processes after bots exit (check with `ps aux | grep chromium`)
- [ ] Orchestrator stays stable across all 6 tests without restart

**Files to edit:** None (test-only task)

---

## TASK-08 — Error handling and edge cases

**Status:** Pending
**Read before starting:** prd.md section 7, agents.md sections 3.2 and 8
**Depends on:** TASK-07

**What to build:**
Harden error handling in both files for the edge cases most likely in practice.

**Cases to handle:**

| Scenario | Expected behaviour |
|---|---|
| URL is valid but not Zoom or Meet | 400: "Unsupported platform" |
| `exitMode` is any other string | 400: 'exitMode must be "timed" or "meeting_end"' |
| `botCount` is 0 or negative | 400: "botCount must be a number between 1 and 20" |
| `botCount` is not a number | 400: "botCount must be a number between 1 and 20" |
| `duration` ≤ 0 in timed mode | 400: "duration must be a positive number (seconds)" |
| Join button not found within 15s | Bot logs timeout, closes browser, exits with code 1 |
| Meeting requires sign-in (restricted link) | Bot logs "access denied", exits cleanly |
| Orchestrator receives SIGTERM | Kill all children before exiting |
| Bot exits before duration (crash) | Orchestrator removes from Map, logs exit code |
| `fork()` fails for one bot | Log error, continue spawning remaining bots |

**Acceptance criteria:**
- [ ] All cases in the table behave exactly as described
- [ ] No unhandled promise rejections in either file
- [ ] SIGTERM on orchestrator: all children receive SIGINT, then orchestrator exits
- [ ] Failed fork does not stop remaining bots from being spawned

**Files to edit:** `orchestrator.js`, `bot.js`

---

## TASK-09 — README and usage documentation

**Status:** Pending
**Read before starting:** prd.md, architecture.md
**Depends on:** TASK-08

**What to build:**
A `README.md` that lets a developer clone the repo and have bots running
in under 10 minutes.

**Must include:**
- [ ] Prerequisites (Node.js 20+, supported OS)
- [ ] Installation (`npm install`, `npx playwright install chromium`)
- [ ] `.env` setup with every variable and its default explained
- [ ] How to start the server
- [ ] All three API endpoints with complete curl examples
- [ ] Exit mode explanation — what `timed` and `meeting_end` mean and when
      to use each, with a curl example for each
- [ ] Google Meet requirements (guest access must be enabled)
- [ ] Zoom requirements (web client must be allowed, join before host optional)
- [ ] Known limitations (20 bot cap, RAM requirements, 5s detection delay)
- [ ] Warning: only use on meetings you own

**Files to create:** `README.md`

---

## Summary

| Task    | Description                               | Status  | Depends on     |
|---------|-------------------------------------------|---------|----------------|
| TASK-01 | Project scaffold & env setup              | Done    | —              |
| TASK-02 | Random name generator                     | Done    | TASK-01        |
| TASK-03 | Orchestrator HTTP server (all routes)     | Done    | TASK-02        |
| TASK-04 | Google Meet join flow (timed mode)        | Blocked | TASK-03        |
| TASK-05 | Zoom join flow (timed mode)               | Blocked | TASK-04        |
| TASK-06 | Meeting-end exit mode detection           | In Progress | TASK-05    |
| TASK-07 | Multi-bot parallel launch test (both modes) | Pending | TASK-06      |
| TASK-08 | Error handling & edge cases               | Pending | TASK-07        |
| TASK-09 | README & usage docs                       | Pending | TASK-08        |
