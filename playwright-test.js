const { chromium } = require("playwright");

(async () => {
    const browser = await chromium.launch({
        headless: false,
        args: [
            "--start-maximized"
        ]
    });

    const context = await browser.newContext({
        //permissions: ["microphone", "camera"],
        viewport: null,
        timezoneId: "Asia/Kolkata",
        locale: "en-IN",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36"
    });

    await context.addInitScript(() => {
        // Remove the webdriver flag from the browser
        delete navigator.__proto__.webdriver;
    });

    const page = await context.newPage();

    await page.goto("https://bot.sannysoft.com", {
        waitUntil: "networkidle"
    });

    console.log("Opened bot.sannysoft.com");

    await page.waitForTimeout(600000);
})();
