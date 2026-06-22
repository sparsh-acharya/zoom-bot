// bot.js — Single bot process. Joins a meeting, idles per exit mode, then leaves.

const { chromium } = require("playwright");

const [, , meetingUrl, displayName, durationArg] = process.argv;
const fs = require("fs");

const sessionFile = `sessions/join.json`;

// Exit mode detection — the string "meeting_end" is the only sentinel (agents.md 3.4).
const TIMED_MODE = durationArg !== "meeting_end";

// Chromium launch flags — do not remove any (agents.md 3.3).
const LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
  "--disable-blink-features=AutomationControlled",
  "--disable-gpu",
  "--disable-dev-shm-usage",
  "--disable-extensions",
  "--disable-background-networking",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--window-size=1920,1080",
];
user_agents = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/117.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15"
]
const randomUserAgent =
  user_agents[Math.floor(Math.random() * user_agents.length)];

const WAIT_MS = 10000; // default selector wait
const CONFIRM_MS = 2400000; // post-join confirmation wait
const POLL_MS = 5000; // meeting-end poll interval (agents.md 3.4)
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}



// Headless by default (agents.md 3.3/4). Dev-only override: HEADLESS=false to
// watch a real Chromium window. The forked child inherits this from the
// orchestrator's environment.
const HEADLESS = process.env.HEADLESS !== "false";

// Live status reporting — sends the bot's current phase to the orchestrator (parent
// process) over IPC so the "Active bots" UI can show what each bot is doing. No-op
// when the bot is run standalone (process.send is undefined).
function report(status, isError = false) {
  if (typeof process.send === "function") {
    try {
      process.send({ type: "status", status, error: isError });
    } catch (e) {
      // parent gone or channel closed — status is best-effort
    }
  }
}

let browser; // module-scoped so the signal handlers can close it
let page; // module-scoped so the error handler can capture diagnostics

// Returns "google_meet" | "zoom" | null based on the meeting URL.
function detectPlatform(url) {
  if (typeof url !== "string") return null;
  if (url.includes("meet.google.com")) return "google_meet";
  if (url.includes("zoom.us")) return "zoom";
  return null;
}

async function simulateMouseMovement(page) {
  // Move to a random starting position
  let x = Math.floor(Math.random() * 800);
  let y = Math.floor(Math.random() * 600);

  await page.mouse.move(x, y);

  // Perform a few smooth movements
  for (let i = 0; i < 5; i++) {
    x += Math.floor(Math.random() * 200) - 100;
    y += Math.floor(Math.random() * 200) - 100;

    await page.mouse.move(x, y, {
      steps: 20,
    });

    await page.waitForTimeout(500);
  }
}

// Turns a Google Meet pre-join control off, but only if it is currently on.
// The "Turn off <kind>" control is present only while <kind> is on; if it is
// absent, the control is already off and there is nothing to do.
async function turnOffGoogleMeetControl(page, kind) {
  // Google Meet pre-join mic/camera toggle — confirmed June 2025
  const offControl = page.getByRole("button", {
    name: new RegExp(`turn off ${kind}`, "i"),
  }).first();
  try {
    await offControl.waitFor({ state: "visible", timeout: 5000 });
    await offControl.click();
  } catch (err) {
    // Only the "Turn on <kind>" control is present — already off.
  }
}

// Google Meet guest join: navigate, name, mic/cam off, join, confirm inside.
async function joinGoogleMeet(page) {
  console.log(`[${displayName}] Navigating to meeting URL`);
  report("Opening meeting…");
  await page.goto(meetingUrl, { waitUntil: "domcontentloaded", timeout: CONFIRM_MS });

  // Guest display name input.
  // Google Meet guest name field — confirmed June 2025
  const nameInput = page
    .getByLabel("Your name")
    .or(page.getByPlaceholder("Your name"))
    .first();
  report("Entering name…");
  await nameInput.waitFor({ state: "visible", timeout: WAIT_MS });
  await nameInput.fill(displayName);
  console.log(`[${displayName}] Name set`);
  report(`Name set: ${displayName}`);

  // Mute mic and disable camera on the green-room screen before joining.
  report("Muting mic…");
  await turnOffGoogleMeetControl(page, "microphone");
  console.log(`[${displayName}] Mic off`);
  report("Mic off");
  report("Turning off camera…");
  await turnOffGoogleMeetControl(page, "camera");
  console.log(`[${displayName}] Camera off`);
  report("Camera off");

  // "Join now" (open meeting) or "Ask to join" (host approval required).
  // Google Meet join button — confirmed June 2025
  const joinBtn = page
    .getByRole("button", { name: /join now|ask to join/i })
    .first();
  await joinBtn.waitFor({ state: "visible", timeout: WAIT_MS });
  await joinBtn.click();
  console.log(`[${displayName}] Join clicked`);
  report("Joining — waiting to be admitted…");

  // In-call toolbar exposes a "Leave call" control — proof we are inside.
  // Google Meet in-call confirmation — confirmed June 2025
  await page
    .getByRole("button", { name: /leave call/i })
    .first()
    .waitFor({ state: "visible", timeout: CONFIRM_MS });
  console.log(`[${displayName}] Confirmed: inside meeting`);
  report("In meeting");
}

// Rewrites a standard Zoom join link to the web-client join path. Handles both
// zoom.us/j/<id> and subdomain forms like us02web.zoom.us/j/<id>; the subdomain
// is preserved because only the "/j/" segment is replaced.
function toZoomWebClientUrl(url) {
  if (url.includes("/wc/join/")) return url;
  return url.replace("/j/", "/wc/join/");
}

// Best-effort: ensure the bot is muted with camera off once inside Zoom.
// Both controls toggle, so the "Mute"/"Stop Video" labels are present only when
// the device is currently on; if absent, it is already off.
async function muteZoom(page) {
  try {
    // Mute toggle — label STARTS WITH "Mute" when unmuted; "^mute\b" avoids matching
    // "Unmute" and tolerates trailing text like a shortcut hint — confirmed June 2026
    const muteBtn = page.getByRole("button", { name: /^mute\b/i }).first();
    await muteBtn.waitFor({ state: "visible", timeout: 8000 });
    report("Muting mic…");
    await simulateMouseMovement(page);
    await muteBtn.click();
    console.log(`[${displayName}] Mic off`);
    report("Mic off");
    await sleep(2000);
  } catch (err) {
    console.log(`[${displayName}] Mic already muted`);
    report("Mic off");
  }
  try {
    // Video toggle — label starts with "Stop Video" when camera is on. If only
    // "Start Video" is present, the camera is already off. — confirmed June 2026
    const stopVideoBtn = page.getByRole("button", { name: /^stop video\b/i }).first();
    await stopVideoBtn.waitFor({ state: "visible", timeout: 5000 });
    report("Turning off camera…");
    await simulateMouseMovement(page);
    await stopVideoBtn.click();
    await sleep(2000);
    console.log(`[${displayName}] Camera off`);
    report("Camera off");
  } catch (err) {
    console.log(`[${displayName}] Camera already off`);
    report("Camera off");
  }
}

// Zoom web-client join: rewrite URL, navigate, name, join, computer audio, confirm.
async function joinZoom(page) {
  const webUrl = toZoomWebClientUrl(meetingUrl);
  console.log(`[${displayName}] Navigating to meeting URL`);
  report("Opening meeting…");
  await page.goto(webUrl, { waitUntil: "domcontentloaded", timeout: CONFIRM_MS });

  // "Enter Meeting Info" screen — single "Your Name" textbox — confirmed June 2026.
  // Use the longer CONFIRM_MS wait: the web/PWA client (app.zoom.us, fromPWA=1) can
  // take well over 10s to hydrate the join form.
  await sleep(2000);
  const nameInput = page
    .getByRole("textbox", { name: /your name/i })
    .or(page.locator('input[type="text"]'))
    .first();
  await simulateMouseMovement(page);
  report("Entering name…");
  await nameInput.waitFor({ state: "visible", timeout: CONFIRM_MS });
  await nameInput.fill(displayName);
  console.log(`[${displayName}] Name set`);
  report(`Name set: ${displayName}`);
  await sleep(1000);

  // Mute mic + stop video on the pre-join preview before joining.
  await muteZoom(page);
  await simulateMouseMovement(page);
  await sleep(2000);

  // Zoom web-client "Join" button — confirmed June 2026
  const joinBtn = page.getByRole("button", { name: /^join$/i }).first();
  await joinBtn.waitFor({ state: "visible", timeout: WAIT_MS });
  await joinBtn.click();
  console.log(`[${displayName}] Join clicked`);
  report("Joining — waiting to be admitted…");

  // "Join with Computer Audio" (older flow) or "Join Audio by Computer" — may not appear.
  const audioBtn = page
    .getByRole("button", { name: /join (with )?computer audio|join audio by computer/i })
    .or(page.locator(".join-audio-by-voip__join-btn"))
    .first();
  try {
    await audioBtn.waitFor({ state: "visible", timeout: WAIT_MS });
    await audioBtn.click();
    console.log(`[${displayName}] Joined with computer audio`);
  } catch (err) {
    console.log(`[${displayName}] Computer-audio prompt not shown — continuing`);
  }

  // In-call toolbar exposes "Participants" / "Leave" controls — proof we are inside.
  // Zoom in-call confirmation — confirmed June 2026
  await page
    .getByRole("button", { name: /participants|leave/i })
    .first()
    .waitFor({ state: "visible", timeout: CONFIRM_MS });
  console.log(`[${displayName}] Confirmed: inside meeting`);
  report("In meeting");

  // Re-assert muted/camera-off inside the meeting in case join reset state.
  await muteZoom(page);
}

// Meeting-end detection. Polls the DOM every POLL_MS and resolves when either
// platform signal indicates the meeting ended or only the bot remains.
function waitForMeetingEnd(page, platform) {
  return new Promise((resolve) => {
    const interval = setInterval(async () => {
      // If the page/browser is gone (e.g. meeting ended and the tab closed), stop
      // polling and exit rather than catching errors and spinning forever.
      if (page.isClosed()) {
        clearInterval(interval);
        console.log(`[${displayName}] Meeting end detected (page closed)`);
        resolve();
        return;
      }

      let ended = false;

      if (platform === "google_meet") {
        try {
          if (await page.locator('text="You\'ve left the meeting"').isVisible()) ended = true;
        } catch (err) {
          // page may be closing — ignore
        }
        try {
          const val = await page.locator("[data-participant-count]").first().getAttribute("data-participant-count");
          if (val !== null && parseInt(val, 10) <= 1) ended = true;
        } catch (err) {
          // ignore
        }
      } else if (platform === "zoom") {
        // Signal 1: meeting ended by host — the in-call "Leave" control disappears and
        // a single-button "OK" end dialog replaces the toolbar. Confirmed June 2026.
        try {
          const leaveVisible = await page.getByRole("button", { name: /leave/i }).first().isVisible();
          const okVisible = await page.getByRole("button", { name: /^ok$/i }).first().isVisible();
          if (!leaveVisible && okVisible) ended = true;
        } catch (err) {
          // ignore
        }
        // Signal 2: only the bot remains — the "Participants" toolbar button shows the
        // count as its leading number, e.g. "1\nParticipants". Confirmed June 2026.
        try {
          const partsText = await page.getByRole("button", { name: /participants/i }).first().innerText();
          const count = parseInt(partsText, 10);
          if (!Number.isNaN(count) && count <= 1) ended = true;
        } catch (err) {
          // ignore
        }
      }

      if (ended) {
        clearInterval(interval);
        console.log(`[${displayName}] Meeting end detected`);
        resolve();
      }
    }, POLL_MS);
  });
}

// Gracefully leave the meeting so the participant is removed immediately. Closing
// the browser alone leaves a lingering "ghost" participant until a server timeout.
async function leaveMeeting(page, platform) {
  if (page.isClosed()) return;
  report("Leaving meeting…");
  try {
    if (platform === "zoom") {
      const leaveBtn = page.getByRole("button", { name: /^leave$/i }).first();
      const confirm = page.getByText(/^leave meeting$/i).first();
      // A plain click only focuses the toolbar "Leave" button without opening its
      // confirm popover, so try click then keyboard activation until it appears.
      let how = "none";
      for (const action of ["click", "enter", "space"]) {
        try {
          if (action === "click") await leaveBtn.click({ timeout: 5000 });
          else if (action === "enter") await leaveBtn.press("Enter");
          else await leaveBtn.press(" ");
        } catch (e) {
          // try next strategy
        }
        await page.waitForTimeout(700); // let the popover render
        if (await confirm.isVisible().catch(() => false)) {
          how = action;
          break;
        }
      }
      console.log(`[${displayName}] DEBUG leave popover via: ${how}`);
      if (how === "none") {
        await page.screenshot({ path: `debug-leave-${displayName.replace(/\s+/g, "_")}.png` }).catch(() => {});
        console.log(`[${displayName}] Graceful leave skipped (no leave-meeting popover)`);
        return;
      }
      await confirm.click({ timeout: 5000 });
    } else if (platform === "google_meet") {
      await page.getByRole("button", { name: /leave call/i }).first().click({ timeout: 5000 });
    }
    console.log(`[${displayName}] Left the meeting`);
    report("Left the meeting");
  } catch (err) {
    console.log(`[${displayName}] Graceful leave skipped (${err.message.split("\n")[0]})`);
    report("Left (no graceful leave)");
  }
}

async function run() {
  const platform = detectPlatform(meetingUrl);
  if (!platform) {
    console.log(`[${displayName}] ERROR: unsupported platform — ${meetingUrl}`);
    process.exit(1);
  }

  try {
    browser = await chromium.launch({
        headless: HEADLESS,
        args: [
            "--start-maximized"
        ],
        proxy: {
            server: 'http://p.webshare.io:80',
            username: 'uusbyesi-rotate',
            password: 'vnxkn6cyazjp',
        },
    });

    const context = await browser.newContext({
        permissions: ["microphone", "camera"],
        viewport: null,
        timezoneId: "Asia/Kolkata",
        locale: "en-IN",
        userAgent: randomUserAgent,
        ...(fs.existsSync(sessionFile)
            ? { storageState: sessionFile }
            : {})

    });

    await context.addInitScript(() => {
        // Remove the webdriver flag from the browser
        delete navigator.__proto__.webdriver;
    });

    const page = await context.newPage();

    if (platform === "google_meet") {
      await joinGoogleMeet(page);
      await context.storageState({
        path: `sessions/join.json`
      });
    } else if (platform === "zoom") {
      await joinZoom(page);
      await context.storageState({
        path: `sessions/join.json`
      });
    }

    if (TIMED_MODE) {
      const DURATION_MS = parseInt(durationArg) * 1000;
      console.log(`[${displayName}] Timed mode: staying for ${durationArg}s`);
      report(`In meeting — leaving in ${durationArg}s`);
      await page.waitForTimeout(DURATION_MS);
    } else {
      console.log(`[${displayName}] Meeting-end mode: staying until meeting ends`);
      report("In meeting — until it ends");
      await waitForMeetingEnd(page, platform);
    }

    // Leave cleanly before closing the browser (avoids a lingering ghost participant).
    await leaveMeeting(page, platform);
  } catch (err) {
    console.log(`[${displayName}] ERROR: ${err.message}`);
    report(`Error: ${err.message.split("\n")[0]}`, true);
    process.exitCode = 1;
    // TEMP DEBUG (TASK-04 selector diagnosis) — remove once selectors confirmed.
    if (page) {
      try {
        console.log(`[${displayName}] DEBUG url: ${page.url()}`);
        console.log(`[${displayName}] DEBUG title: ${await page.title()}`);
        const file = `debug-${displayName.replace(/\s+/g, "_")}.png`;
        await page.screenshot({ path: file, fullPage: true });
        console.log(`[${displayName}] DEBUG screenshot saved: ${file}`);
        const buttons = await page.getByRole("button").allInnerTexts();
        console.log(`[${displayName}] DEBUG buttons: ${JSON.stringify(buttons.filter(Boolean))}`);
      } catch (e) {
        console.log(`[${displayName}] DEBUG capture failed: ${e.message}`);
      }
    }
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch (err) {
        // browser already closed or crashed — ignore
      }
      console.log(`[${displayName}] Browser closed — exited`);
    }
    // Bot has left the meeting and torn down its browser — kill the process so it
    // doesn't linger (e.g. on a stray open handle from the proxy connection).
    process.exit(process.exitCode || 0);
  }
}

// Graceful exit on POST /clear (orchestrator sends SIGINT) and SIGTERM.
async function handleSignal(signal) {
  console.log(`[${displayName}] Received ${signal} — leaving`);
  try {
    if (browser) await browser.close();
  } catch (err) {
    // ignore — browser may already be closing
  }
  process.exit(0);
}

process.on("SIGINT", () => handleSignal("SIGINT"));
process.on("SIGTERM", () => handleSignal("SIGTERM"));

run();
