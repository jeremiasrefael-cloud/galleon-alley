/**
 * One phone hosts a table, adds two computers, and plays until one of them moves.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from '../server/createServer.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const shots = path.join(root, 'test-results')
fs.mkdirSync(shots, { recursive: true })

const phone = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galleon-bot-'))
const server = createServer({ dataDir, testHooks: true, botDelay: 200 })
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()
const page = await (await browser.newContext(phone)).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text())
})

async function poke() {
  const selector = await page.evaluate(() => {
    const choices = [
      '[data-act="dismiss-card"]',
      '#rollBtn',
      '#buyBtn',
      '#endBtn',
      '#declineBtn',
      '#passBtn',
      '#jailRoll',
      '#taxFlat',
      '#payBtn',
      '#bidBtn',
    ]
    return choices.find((sel) => {
      const el = document.querySelector(sel)
      return el && !el.disabled
    }) || null
  })
  if (!selector) return false
  if (selector === '#bidBtn') await page.locator('#bidInput').fill('10')
  await page.locator(selector).click()
  return true
}

try {
  await page.goto(base)
  await page.locator('#name').fill('Harry')
  await page.locator('#hostBtn').click()
  await page.locator('#addBotBtn').waitFor()
  await page.locator('#addBotBtn').click()
  await page.locator('#addBotBtn').click()
  await page.locator('.seat[data-bot="1"]').nth(1).waitFor()
  if ((await page.locator('.seat[data-bot="1"]').count()) !== 2) throw new Error('expected two computers')
  await page.locator('#startBtn:not([disabled])').waitFor()
  await page.screenshot({ path: path.join(shots, 'ai-lobby.png') })
  await page.locator('#startBtn').click()
  await page.locator('.board').waitFor()
  await page.locator('.chip', { hasText: 'Prefect' }).waitFor()
  await page.locator('.chip', { hasText: 'Seeker' }).waitFor()

  let sawComputer = false
  for (let i = 0; i < 40 && !sawComputer; i++) {
    const blurb = (await page.locator('.blurb').textContent()) || ''
    if (/Prefect|Seeker/.test(blurb) && /roll|buys|bids|lands|auction|mortgage|builds|offers/i.test(blurb)) {
      sawComputer = true
      break
    }
    await poke()
    await page.waitForTimeout(250)
  }
  if (!sawComputer) throw new Error(`a computer never moved: ${await page.locator('.blurb').textContent()}`)
  await page.screenshot({ path: path.join(shots, 'ai-board.png') })
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('computer e2e ok', { shots })
} catch (error) {
  await page.screenshot({ path: path.join(shots, 'ai-fail.png') }).catch(() => {})
  console.error(await page.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser.close()
  await new Promise((resolve) => server.close(resolve))
}
