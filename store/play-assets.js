// Google Play graphics that the App Store does not ask for.
//
//   store/play/icon-512.png        512 x 512, from the 1024 App Store icon
//   store/play/feature-graphic.png 1024 x 500, required by Play
//
// The feature graphic uses the same drawing-sheet language as the screenshot
// plates (store/previews.js): navy ground, hairline grid, brass rule, Newsreader
// and IBM Plex Mono. Play crops and overlays its edges in some placements, so
// everything that matters sits in the middle.
//
// Run: node store/play-assets.js   (needs puppeteer-core and Chrome, like previews.js)
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = path.join(__dirname, "play");
const ICON = path.join(__dirname, "..", "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png");
const MARK = path.join(__dirname, "previews-mark.png");

const NAVY = "#0D1C33";
const GOLD = "#C3974E";
const SAND = "#F2F0EB";
const MUTED = "#A2A6AB";

const dataUri = (p) => "data:image/png;base64," + fs.readFileSync(p).toString("base64");

const feature = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500&family=IBM+Plex+Mono:wght@500&display=block" rel="stylesheet">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{width:1024px;height:500px;overflow:hidden}
  body{background:${NAVY};color:${SAND};position:relative;-webkit-font-smoothing:antialiased}
  .lift{position:absolute;inset:0;background:radial-gradient(70% 90% at 50% 50%, #16294380 0%, #0D1C3300 70%)}
  .grid{position:absolute;inset:0;background-image:
    repeating-linear-gradient(to right, #F2F0EB0A 0 1px, transparent 1px 32px),
    repeating-linear-gradient(to bottom, #F2F0EB08 0 1px, transparent 1px 32px)}
  .grain{position:absolute;inset:0;opacity:.055;mix-blend-mode:overlay;
    background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3'/></filter><rect width='220' height='220' filter='url(%23n)'/></svg>")}
  .wrap{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:44px}
  .mark{width:150px;opacity:.95}
  .text{display:flex;flex-direction:column;gap:18px}
  h1{font-family:Newsreader,Georgia,serif;font-variation-settings:"opsz" 72;font-weight:500;
     font-size:58px;line-height:1.02;letter-spacing:-.02em}
  .tag{display:flex;align-items:center;gap:16px;font-family:"IBM Plex Mono",monospace;
       font-size:15px;letter-spacing:.22em;text-transform:uppercase;color:${MUTED}}
  .tag i{display:block;width:44px;height:1px;background:${GOLD}}
</style></head><body>
  <div class="lift"></div><div class="grid"></div>
  <div class="wrap">
    <img class="mark" src="${dataUri(MARK)}" alt="">
    <div class="text">
      <h1>Stephen Fleming<br>Realty</h1>
      <div class="tag"><i></i>Rentals, requests, repairs</div>
    </div>
  </div>
  <div class="grain"></div>
</body></html>`;

const icon = `<!doctype html><html><head><style>
  *{margin:0;padding:0}html,body{width:512px;height:512px;overflow:hidden}
  img{width:512px;height:512px;display:block}
</style></head><body><img src="${dataUri(ICON)}" alt=""></body></html>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--force-device-scale-factor=1"] });
  for (const [name, w, h, doc] of [["feature-graphic.png", 1024, 500, feature], ["icon-512.png", 512, 512, icon]]) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await page.setContent(doc, { waitUntil: "networkidle0" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(OUT, name), type: "png" });
    await page.close();
    console.log("  play/" + name);
  }
  await browser.close();
})();
