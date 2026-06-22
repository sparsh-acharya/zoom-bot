# Product Requirements Document
# Project: Meeting Bot — Minimal Join Pipeline

**Version:** 0.2.0
**Status:** Active
**Last Updated:** 2025-06-21
**Changelog:** v0.2.0 — Added configurable exit modes (timed vs meeting-end)

---

## 1. Project Summary

A lightweight Node.js server that sends multiple virtual bots into a Zoom or
Google Meet meeting via browser automation. Each bot joins with a randomly
generated human-sounding name, muted microphone, and disabled camera.

Bots can exit in one of two modes, configured per request:
- **Timed mode** — leave after a fixed number of seconds
- **Meeting-end mode** — stay until the host ends the meeting or all other
  participants leave

This is a developer/QA tool controlled entirely via a REST API. No consumer UI.
No recording, no transcription, no AI processing.

---

## 2. Problem Being Solved

Testing meeting features — waiting rooms, participant limits, host controls,
UI behaviour at scale — requires real participants. Manually joining the same
meeting from multiple devices is slow and impractical.

Different test scenarios need different bot behaviours:
- Load testing a UI for 60 seconds → timed mode
- Verifying "last participant leaves" cleanup logic → meeting-end mode
- Simulating a full meeting lifecycle from join to host-end → meeting-end mode

One API call should cover both.

---

## 3. Who Uses This

A developer or QA engineer who **owns** the meeting being tested.

> ⚠️  This tool must only ever be used on meetings the caller owns or has
> explicit permission to test. Joining third-party meetings without consent
> violates platform Terms of Service and is prohibited.

---

## 4. Core Features

### F-01 — Populate a meeting with N bots
- Single `POST /populate` call accepts a meeting URL and bot count
- Bots spawned in parallel, each as an isolated child process
- Each bot gets a unique randomly generated full name
- Hard maximum: 20 bots per request

### F-02 — Bot joins muted with camera off
- Headless Chromium navigates to the meeting URL
- Mic and camera permissions auto-granted but a fake/silent device is used
- Mic and camera toggled off on pre-join screen before clicking Join
- Bot appears in participant list as a normal muted participant

### F-03 — Timed exit mode
- Bot leaves automatically after `duration` seconds
- `duration` is set per request (defaults to `BOT_DURATION_SECONDS` env var)
- Useful for load testing, UI stress tests, fixed-window scenarios

### F-04 — Meeting-end exit mode
- Bot stays in the meeting until one of two signals is detected:
  - The host ends the meeting (platform shows "meeting ended" overlay)
  - Participant count drops to 1 (only the bot remains — everyone else left)
- Bot then closes the browser and exits cleanly
- Useful for full-lifecycle testing, "last to leave" scenarios

### F-05 — List active bots
- `GET /bots` returns all running bots: id, name, meeting URL, exit mode,
  duration (if timed), start time

### F-06 — Kill all bots immediately
- `POST /clear` terminates all active bot processes right now

---

## 5. API Contracts

### POST /populate

**Request body**
```
{
  "meetingUrl"  : "https://meet.google.com/abc-defg-hij",   // required
  "botCount"    : 5,                                         // optional, default 5, max 20
  "exitMode"    : "timed",                                   // optional, "timed" | "meeting_end", default "timed"
  "duration"    : 120                                        // optional (timed mode only), seconds, default BOT_DURATION_SECONDS
}
```

**Response 200**
```
{
  "message" : "5 bot(s) dispatched",
  "exitMode": "timed",
  "duration": 120,
  "bots"    : [
    { "botId": "1718956800-a3f2k", "name": "Alex Patel",   "exitMode": "timed" },
    { "botId": "1718956801-b9x1m", "name": "Jordan Chen",  "exitMode": "timed" }
  ]
}
```

When `exitMode` is `"meeting_end"`, the `duration` field in the response is
the string `"until meeting ends"`.

**Errors**
```
400 — meetingUrl missing
400 — Unsupported platform (not Zoom or Google Meet)
400 — botCount not between 1 and 20
400 — exitMode is not "timed" or "meeting_end"
400 — duration is not a positive number (timed mode only)
```

---

### GET /bots

```
Response 200:
{
  "active": 3,
  "bots": [
    {
      "botId"     : "1718956800-a3f2k",
      "name"      : "Alex Patel",
      "meetingUrl": "https://meet.google.com/abc-defg-hij",
      "exitMode"  : "timed",
      "duration"  : 120,
      "startedAt" : "2025-06-21T10:00:05.000Z"
    },
    {
      "botId"     : "1718956901-c7y3n",
      "name"      : "Morgan Smith",
      "meetingUrl": "https://meet.google.com/abc-defg-hij",
      "exitMode"  : "meeting_end",
      "duration"  : null,
      "startedAt" : "2025-06-21T10:00:06.000Z"
    }
  ]
}
```

---

### POST /clear

```
Response 200:
{ "message": "Killed 3 bot(s)" }
```

---

## 6. Exit Mode Behaviour Reference

| Scenario                          | exitMode      | What happens                                 |
|-----------------------------------|---------------|----------------------------------------------|
| Timer reaches zero                | timed         | Bot closes browser and exits                 |
| Host ends meeting (timed)         | timed         | Bot's page closes — process exits naturally  |
| Host ends meeting (meeting-end)   | meeting_end   | Poll detects overlay — bot exits cleanly     |
| All participants leave            | meeting_end   | Poll detects count ≤ 1 — bot exits cleanly   |
| POST /clear called                | both          | SIGINT sent — bot closes browser and exits   |
| Bot crashes                       | both          | Orchestrator removes from registry, logs code|

---

## 7. Platform Support

| Platform        | v0.2 | Join method                                        |
|-----------------|------|----------------------------------------------------|
| Google Meet     | ✅   | Web client — guest join, no Google account needed  |
| Zoom            | ✅   | Web client (zoom.us/wc/join/) — name only          |
| Microsoft Teams | ❌   | Out of scope                                       |

---

## 8. Constraints & Assumptions

- Each bot is a full Chromium process (~300–500 MB RAM). Cap at 20 bots.
- Minimum host machine: 8 GB RAM for 5–10 concurrent bots.
- Google Meet links must allow guest access.
- Zoom links must allow joining without the host, or host is already present.
- Meeting-end detection uses polling (5s interval) — there is up to a 5-second
  delay between a meeting ending and the bot exiting.
- Mixed exit modes in the same batch are not supported — all bots in one
  `/populate` call share the same `exitMode` and `duration`.

---

## 9. Success Criteria

| Criterion                                                   | Measure                         |
|-------------------------------------------------------------|---------------------------------|
| N bots appear in meeting participant list                   | Within 30s of API call          |
| All bots muted with camera off                              | Visual check in meeting UI      |
| Timed bots auto-leave after `duration` seconds              | No bots remain after timer      |
| Meeting-end bots leave within 5s of host ending meeting     | Verified in manual test         |
| Meeting-end bots leave within 5s of last human leaving      | Verified in manual test         |
| POST /clear removes all bots from meeting                   | No bots remain in participant list |
| One bot crash does not affect other bots                    | Others continue normally        |

---

## 10. Out of Scope — Future Phases

| Feature                              | Target Phase |
|--------------------------------------|--------------|
| Docker-based process isolation       | v0.3         |
| Waiting room / admit gate handling   | v0.3         |
| Per-bot webhook status events        | v0.3         |
| Live caption / transcript scraping   | v0.4         |
| Audio recording via ffmpeg           | v0.4         |
| Video recording                      | v0.4         |
| Calendar-based auto-join             | v0.5         |
| Horizontal scaling / multi-host      | v0.5         |
| Mixed exit modes per batch           | v0.3         |
