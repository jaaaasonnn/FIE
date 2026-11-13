// How long the home page keeps a slow phone's main thread busy (explore-rows): Chromium at 390 px with the CPU slowed
// 4x (as Lighthouse's phone runs), the page loaded five times; the time in long tasks (over 50 ms, the part past 50 ms
// of each, as Total Blocking Time counts it) until 5 s after load. Run with the stack up, homes seeded:
//   node e2e/run.mjs exec node e2e/tools/explore-rows-cpu.mjs <label>
import { chromium } from '@playwright/test'
const browser = await chromium.launch()
const out = []
try {
  for (let run = 0; run < 5; run++) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await page.addInitScript(() => {
      const w = window
      w.__tbt = 0; w.__long = 0
      new PerformanceObserver((list) => { for (const e of list.getEntries()) { w.__tbt += Math.max(0, e.duration - 50); w.__long++ } }).observe({ type: 'longtask', buffered: true })
    })
    await page.goto('http://localhost:3200/', { waitUntil: 'load' })
    await page.waitForTimeout(5000)
    out.push(await page.evaluate(() => ({ tbt: Math.round(window.__tbt), long: window.__long, cards: document.querySelectorAll('.explore-card').length, nodes: document.getElementsByTagName('*').length })))
    await context.close()
  }
} finally { await browser.close() }
const sorted = out.map((o) => o.tbt).sort((a, b) => a - b)
console.log(JSON.stringify({ label: process.argv[2], runs: out, medianTbtMs: sorted[2] }))
