// orchestrator.js — HTTP server. Spawns bots, tracks state, exposes the REST API.

require("dotenv").config();
const path = require("path");
const { fork } = require("child_process");
const express = require("express");
const { uniqueNames } = require("./names.js");

const PORT = process.env.PORT || 3000;
const DEFAULT_DURATION = parseInt(process.env.BOT_DURATION_SECONDS, 10) || 120;
const MAX_BOTS = 20;
const STAGGER_MS = 800;

// In-memory registry of running bots: botId -> { child, name, meetingUrl, exitMode, duration, startedAt }
const activeBots = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Returns "google_meet" | "zoom" | null based on the meeting URL.
function detectPlatform(url) {
  if (typeof url !== "string") return null;
  if (url.includes("meet.google.com")) return "google_meet";
  if (url.includes("zoom.us")) return "zoom";
  return null;
}

// Bot IDs: `${Date.now()}-${randomSuffix}` (5 chars, alphanumeric) — agents.md 3.8.
function makeBotId() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let suffix = "";
  for (let i = 0; i < 5; i++) suffix += chars[Math.floor(Math.random() * chars.length)];
  return `${Date.now()}-${suffix}`;
}

// Forks one child process per bot, staggered by STAGGER_MS. A failure to fork
// one bot must not prevent the remaining bots from launching (agents.md 2).
async function spawnBots(meetingUrl, entries, exitMode, durationArg, durationStored) {
  for (let i = 0; i < entries.length; i++) {
    if (i > 0) await sleep(STAGGER_MS);
    const { botId, name } = entries[i];
    try {
      const child = fork(path.join(__dirname, "bot.js"), [meetingUrl, name, durationArg]);
      activeBots.set(botId, {
        child,
        name,
        meetingUrl,
        exitMode,
        duration: durationStored,
        startedAt: new Date().toISOString(),
        status: "Starting…",
        error: false,
        live: true,
      });
      // Live phase updates from the bot (bot.js report() over IPC).
      child.on("message", (msg) => {
        if (!msg || msg.type !== "status") return;
        const bot = activeBots.get(botId);
        if (!bot) return;
        bot.status = String(msg.status);
        bot.error = Boolean(msg.error);
      });
      child.on("exit", (code) => {
        console.log(`Bot "${name}" (${botId}) exited — code ${code}`);
        const bot = activeBots.get(botId);
        // Keep crashed/errored bots visible (with their last status) so the UI can
        // surface the failure; clean exits (left the meeting) are removed.
        if (bot && code && code !== 0) {
          bot.live = false;
          bot.child = null;
          if (!bot.error) {
            bot.status = `Exited (code ${code})`;
            bot.error = true;
          }
        } else {
          activeBots.delete(botId);
        }
      });
      child.on("error", (err) => {
        console.log(`Bot "${name}" (${botId}) process error — ${err.message}`);
        const bot = activeBots.get(botId);
        if (bot) {
          bot.status = `Process error: ${err.message}`;
          bot.error = true;
        }
      });
    } catch (err) {
      console.log(`Failed to fork bot "${name}" (${botId}) — ${err.message}`);
    }
  }
}

const app = express();
app.use(express.json());
// Serve the management web UI from public/ (GET / → public/index.html).
app.use(express.static(path.join(__dirname, "public")));

// POST /populate — validate, dispatch staggered bots, return immediately.
app.post("/populate", (req, res) => {
  const body = req.body || {};
  const { meetingUrl } = body;
  const botCount = body.botCount === undefined ? 5 : body.botCount;
  const exitMode = body.exitMode === undefined ? "timed" : body.exitMode;
  const duration = body.duration === undefined ? DEFAULT_DURATION : body.duration;

  if (!meetingUrl) {
    return res.status(400).json({ error: "meetingUrl is required" });
  }
  if (!detectPlatform(meetingUrl)) {
    return res.status(400).json({ error: "Unsupported platform (must be Zoom or Google Meet)" });
  }
  if (!Number.isInteger(botCount) || botCount < 1 || botCount > MAX_BOTS) {
    return res.status(400).json({ error: "botCount must be a number between 1 and 20" });
  }
  if (exitMode !== "timed" && exitMode !== "meeting_end") {
    return res.status(400).json({ error: 'exitMode must be "timed" or "meeting_end"' });
  }
  if (exitMode === "timed") {
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
      return res.status(400).json({ error: "duration must be a positive number (seconds)" });
    }
  }

  const durationArg = exitMode === "meeting_end" ? "meeting_end" : String(duration);
  const durationStored = exitMode === "meeting_end" ? null : duration;

  // Optional custom name — when provided, dispatch a single bot with that name;
  // otherwise generate `botCount` unique random names.
  const customName = typeof body.name === "string" && body.name.trim() ? body.name.trim() : null;
  const chosenNames = customName
    ? Array.from({ length: botCount }, () => customName)
    : uniqueNames(botCount);
  const entries = chosenNames.map((nm) => ({ botId: makeBotId(), name: nm }));

  console.log(`Spawning ${entries.length} bots → ${meetingUrl} [exitMode: ${exitMode}]`);

  // Fire-and-forget staggered spawn — the HTTP response does not wait on launches.
  spawnBots(meetingUrl, entries, exitMode, durationArg, durationStored).catch((err) => {
    console.log(`Spawn loop error — ${err.message}`);
  });

  res.json({
    message: `${entries.length} bot(s) dispatched`,
    exitMode,
    duration: exitMode === "meeting_end" ? "until meeting ends" : duration,
    bots: entries.map((e) => ({ botId: e.botId, name: e.name, exitMode })),
  });
});

// GET /bots — list active bots.
app.get("/bots", (req, res) => {
  const bots = [...activeBots.entries()].map(([botId, b]) => ({
    botId,
    name: b.name,
    meetingUrl: b.meetingUrl,
    exitMode: b.exitMode,
    duration: b.duration,
    startedAt: b.startedAt,
    status: b.status,
    error: b.error,
    live: b.live,
  }));
  res.json({ active: bots.length, bots });
});

// POST /clear — kill all active bot processes immediately.
app.post("/clear", (req, res) => {
  const count = activeBots.size;
  for (const [, b] of activeBots) {
    try {
      if (b.child) b.child.kill("SIGINT");
    } catch (err) {
      // child may already be gone — ignore
    }
  }
  // Drop everything, including retained errored bots whose process already exited
  // (child === null) and so will never fire the exit handler that deletes them.
  activeBots.clear();
  console.log(`Cleared ${count} bot(s)`);
  res.json({ message: `Killed ${count} bot(s)` });
});

// Graceful shutdown — kill all children, then exit.
function shutdown(signal) {
  console.log(`Received ${signal} — shutting down all bots`);
  for (const [, b] of activeBots) {
    try {
      b.child.kill("SIGINT");
    } catch (err) {
      // ignore
    }
  }
  setTimeout(() => process.exit(0), 1000);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  console.log(`Unhandled rejection — ${reason}`);
});

app.listen(PORT, () => {
  console.log(`Orchestrator listening on port ${PORT}`);
});
