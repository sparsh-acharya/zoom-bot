# Architecture Document
# Project: Meeting Bot — Minimal Join Pipeline

**Version:** 0.2.0
**Last Updated:** 2025-06-21
**Changelog:** v0.2.0 — Exit mode system (timed vs meeting_end), meeting-end
              detection polling, updated data flow and env vars

---

## 1. High-Level Architecture

```
Developer / QA
     │
     │  POST /populate { meetingUrl, botCount, exitMode, duration }
     ▼
┌──────────────────────────────────────────────┐
│              Orchestrator                     │  orchestrator.js
│              (Express HTTP server)            │
│                                               │
│  - validates request + exitMode              │
│  - generates unique names                    │
│  - forks one child process per bot           │
│  - passes exitMode + durationArg to child    │
│  - tracks activeBots Map                     │
│  - handles SIGTERM / SIGINT gracefully       │
└──────────────┬───────────────────────────────┘
               │  fork("bot.js", [url, name, durationArg])
               │  durationArg = "120" | "meeting_end"
       ┌───────┴────────┬─────────────────┐
       ▼                ▼                 ▼
 ┌──────────┐    ┌──────────┐    ┌──────────┐
 │  Bot 1   │    │  Bot 2   │    │  Bot N   │   bot.js
 │          │    │          │    │          │
 │Chromium  │    │Chromium  │    │Chromium  │
 │Playwright│    │Playwright│    │Playwright│
 │          │    │          │    │          │
 │exit mode:│    │exit mode:│    │exit mode:│
 │ timed    │    │ meeting  │    │ timed    │
 │ (120s)   │    │  _end    │    │ (120s)   │
 └────┬─────┘    └────┬─────┘    └────┬─────┘
      │               │               │
      ▼               ▼               ▼
  Google Meet / Zoom  (web client)
  — bot appears as muted participant —
```

---

## 2. File Structure

```
meeting-bot-minimal/
│
├── orchestrator.js   HTTP server. Spawns bots. Tracks state. Exposes API.
├── bot.js            Single bot logic. Handles both timed and meeting-end exit.
├── names.js          Random name generator. Ensures no duplicates per batch.
├── .env              Environment config (port, default duration).
└── package.json      Dependencies and npm scripts.
```

---

## 3. Technology Stack

### Runtime — Node.js
- **What:** JavaScript runtime for server-side code
- **Version:** 20+ (LTS)
- **Why:** Native async/await, built-in `child_process.fork()`, same language
  as Playwright. No additional runtime needed.
- **Used in:** All files

### Web Framework — Express
- **What:** Minimal HTTP server framework for Node.js
- **Why:** Three routes (`/populate`, `/bots`, `/clear`) — nothing heavier needed
- **Install:** `npm install express`
- **Used in:** orchestrator.js

### Browser Automation — Playwright (Microsoft)
- **What:** Library that controls a real Chromium browser programmatically
- **Why:** Lets code perform exactly what a human would do to join a meeting —
  navigate, click, fill inputs, wait for elements
- **Browser:** Chromium (open-source Chrome)
- **Install:** `npm install playwright` then `npx playwright install chromium`
- **Used in:** bot.js

**Key Chromium launch flags (do not remove these):**

| Flag | Purpose |
|------|---------|
| `--no-sandbox` | Required in Linux server environments |
| `--disable-setuid-sandbox` | Required alongside no-sandbox |
| `--use-fake-ui-for-media-stream` | Auto-grants mic/camera permission prompts |
| `--use-fake-device-for-media-stream` | Sends silence — no real mic/camera captured |
| `--disable-blink-features=AutomationControlled` | Reduces bot-detection signals |
| `headless: true` | No visible window — no display server required |

### Process Management — `child_process.fork()` (Node.js built-in)
- **What:** Spawns a new Node.js child process running a given file
- **Why:** Each bot is isolated — one crash does not affect others.
  Simpler than Docker for v0.2; no image builds or container networking.
- **Used in:** orchestrator.js

### Configuration — dotenv
- **What:** Loads `.env` file into `process.env`
- **Install:** `npm install dotenv`
- **Used in:** orchestrator.js

---

## 4. Exit Mode System

This is the core new mechanism in v0.2. The `durationArg` passed to each
`bot.js` child process controls which exit path it takes.

```
orchestrator.js decides durationArg:
  exitMode === "timed"        →  durationArg = "120"   (number as string)
  exitMode === "meeting_end"  →  durationArg = "meeting_end"  (sentinel string)

bot.js reads durationArg:
  if durationArg !== "meeting_end"  → TIMED_MODE = true
  if durationArg === "meeting_end"  → TIMED_MODE = false
```

### Timed mode flow
```
bot joins meeting
    └─ page.waitForTimeout(DURATION_MS)
       (browser sits idle for N seconds)
    └─ timeout resolves
    └─ browser.close() → process exits
```

### Meeting-end mode flow
```
bot joins meeting
    └─ waitForMeetingEnd(page, platform)  ← returns a Promise
       │
       │  setInterval every 5 seconds:
       │
       │  [Google Meet checks]
       │    - page.locator('text="You\'ve left the meeting"').isVisible()
       │    - [data-participant-count] attribute value <= 1
       │
       │  [Zoom checks]
       │    - page.locator('text="This meeting has been ended by the host"')
       │    - .participants-count text content <= 1
       │
       └─ either check becomes true → clearInterval → Promise resolves
    └─ browser.close() → process exits
```

### Why polling instead of event-driven?
Neither Zoom nor Google Meet exposes a DOM event or WebSocket message for
"meeting ended". Polling the DOM every 5 seconds is the only reliable
cross-platform approach without hooking into platform-specific internals.
5 seconds is acceptable — it means bots leave within 5 seconds of a meeting
ending, not instantly.

---

## 5. Data Flow — Full Request Lifecycle

```
POST /populate { meetingUrl, botCount: 3, exitMode: "meeting_end" }
    │
    ├─ validate meetingUrl → detect platform
    ├─ validate botCount (1–20)
    ├─ validate exitMode ("timed" | "meeting_end")
    ├─ durationArg = "meeting_end"
    │
    ├─ uniqueNames(3) → ["Alex Patel", "Jordan Chen", "Morgan Smith"]
    │
    ├─ fork("bot.js", [url, "Alex Patel",   "meeting_end"])  → botId-1
    ├─ sleep(800ms)
    ├─ fork("bot.js", [url, "Jordan Chen",  "meeting_end"])  → botId-2
    ├─ sleep(800ms)
    ├─ fork("bot.js", [url, "Morgan Smith", "meeting_end"])  → botId-3
    │
    ├─ activeBots.set(botId-1, { name, exitMode: "meeting_end", child, ... })
    ├─ activeBots.set(botId-2, { ... })
    ├─ activeBots.set(botId-3, { ... })
    │
    └─ respond 200 { message, exitMode, duration: "until meeting ends", bots }


Each child process (bot.js):
    │
    ├─ launch Chromium (headless, fake media flags)
    ├─ detect platform from URL
    │
    ├─ [Google Meet] → joinGoogleMeet(page)
    │     navigate → guest button → fill name → mic off → cam off → join
    │
    ├─ [Zoom] → joinZoom(page)
    │     rewrite URL → navigate → fill name → join → computer audio
    │
    ├─ confirmed inside (participant panel / captions button visible)
    │
    ├─ [timed]       → page.waitForTimeout(N ms) → done
    │
    ├─ [meeting_end] → waitForMeetingEnd(page, platform)
    │     poll every 5s:
    │       check "meeting ended" overlay visible  → resolve
    │       check participant count <= 1          → resolve
    │
    └─ finally: browser.close() → process.exit()


When child exits:
    └─ orchestrator's child.on("exit") fires
       └─ activeBots.delete(botId)
```

---

## 6. Environment Variables

| Variable               | Default | Description                                     |
|------------------------|---------|-------------------------------------------------|
| `PORT`                 | `3000`  | Port the orchestrator HTTP server listens on    |
| `BOT_DURATION_SECONDS` | `120`   | Default duration for timed mode (per-request    |
|                        |         | `duration` field overrides this)                |

---

## 7. API Request Field Reference

| Field       | Type   | Required | Default              | Valid values                    |
|-------------|--------|----------|----------------------|---------------------------------|
| meetingUrl  | string | Yes      | —                    | Google Meet or Zoom URL         |
| botCount    | number | No       | 5                    | 1–20                            |
| exitMode    | string | No       | "timed"              | "timed" \| "meeting_end"        |
| duration    | number | No       | BOT_DURATION_SECONDS | Any positive integer (seconds)  |

`duration` is only used when `exitMode` is `"timed"`. It is ignored and
omitted from the response when `exitMode` is `"meeting_end"`.

---

## 8. Dependencies Summary

| Package      | Version | Purpose                               |
|--------------|---------|---------------------------------------|
| `express`    | ^4.18   | HTTP server for the orchestrator API  |
| `playwright` | ^1.44   | Browser automation (Chromium)         |
| `dotenv`     | ^16.0   | Load .env config into process.env     |

All other modules used (`child_process`, `path`) are Node.js built-ins.

---

## 9. Key Design Decisions

### Sentinel string `"meeting_end"` as durationArg
Child processes receive all config via `process.argv` (command-line args).
Using a sentinel string `"meeting_end"` instead of a flag or a 0/null value
makes the child's mode detection a single readable check:
`const TIMED_MODE = durationArg !== "meeting_end"`.
No booleans to parse, no special-casing `NaN`.

### Polling over DOM events for meeting-end detection
Platform-specific events (WebSocket messages, CDP events) would be more
elegant but require deep coupling to each platform's internals, which break
silently when platforms update. DOM polling is slower but more resilient —
the "meeting ended" text and participant count are both stable, user-visible
elements that platforms are unlikely to remove.

### `duration: null` in activeBots for meeting_end bots
`GET /bots` exposes `duration` per bot. For meeting_end bots, this is `null`
rather than a sentinel value — null is unambiguous JSON for "not applicable"
and is what a consumer would expect to check against.

### In-memory Map remains sufficient
v0.2 still has no persistent state requirement. Bot sessions are short-lived,
the orchestrator process owns all its children, and a restart cleanly kills
everything. Redis is still deferred to v0.3.

---

## 10. What Is Intentionally Absent in v0.2

| Missing piece   | Reason absent              | Added in |
|-----------------|----------------------------|----------|
| Docker          | Unnecessary complexity now | v0.3     |
| Redis           | No persistent state needed | v0.3     |
| Postgres        | No data to persist         | v0.4     |
| Xvfb            | No screen capture needed   | v0.4     |
| PulseAudio      | No audio capture needed    | v0.4     |
| ffmpeg          | No recording               | v0.4     |
| Whisper / ASR   | No transcription           | v0.4     |
| Webhooks        | No events to deliver       | v0.3     |
| Mixed exitModes | All bots in a batch share  | v0.3     |
|  per batch      | one exitMode for simplicity|          |
