const { chromium } = require('playwright-core');
const fs = require('fs');
const [svgPath, pngPath] = process.argv.slice(2);
(async () => {
  const svg = fs.readFileSync(svgPath, 'utf8');
  const w = +svg.match(/width='(\d+)'/)[1], h = +svg.match(/height='(\d+)'/)[1];
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1.5 })).newPage();
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await page.screenshot({ path: pngPath, clip: { x: 0, y: 0, width: w, height: h } });
  await browser.close();
  console.log('png', pngPath);
})();
