/**
 * Two phone-sized browsers create a table, join by link, and play a few turns.
 * Run with the repo as the working directory: npm run test:e2e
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

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galleon-'))
const server = createServer({ dataDir, testHooks: true })
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch()
const contextA = await browser.newContext(phone)
const contextB = await browser.newContext(phone)
const host = await contextA.newPage()
const guest = await contextB.newPage()
const errors = []
for (const page of [host, guest]) {
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
}

try {
  await host.goto(base)
  await host.locator('#name').fill('Harry')
  await host.locator('#hostBtn').click()
  await host.locator('#inviteLink').waitFor()
  const link = await host.locator('#inviteLink').inputValue()
  if (!link.includes('/r/')) throw new Error(`bad invite ${link}`)

  await guest.goto(link)
  await guest.locator('#name').waitFor()
  await guest.locator('#name').fill('Hermione')
  await guest.waitForFunction(() => document.querySelector('[data-token="wand"]')?.disabled)
  await guest.locator('[data-token="owl"]').click()
  await guest.locator('#joinBtn').click()
  await host.locator('#startBtn:not([disabled])').waitFor()
  if ((await host.locator('.seat').count()) !== 2) throw new Error('host did not see the guest')
  await host.locator('#startBtn').click()
  await host.locator('.board').waitFor()
  await guest.locator('.board').waitFor()

  const hostRoll = await host.locator('#rollBtn').count()
  const guestRoll = await guest.locator('#rollBtn').count()
  if (hostRoll + guestRoll !== 1) throw new Error(`expected one roller, saw ${hostRoll}+${guestRoll}`)
  const roller = hostRoll ? host : guest
  const waiter = hostRoll ? guest : host

  const room = new URL(host.url()).searchParams.get('room')
  const creds = await host.evaluate((id) => JSON.parse(localStorage.getItem(`galleon-alley:${id}`)), room)
  const queue = async (dice) => {
    const res = await fetch(`${base}/api/test/rooms/${room}/dice`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-player-id': creds.playerId,
        'x-player-secret': creds.secret,
      },
      body: JSON.stringify({ dice }),
    })
    if (!res.ok) throw new Error(await res.text())
  }

  await queue([1, 2])
  await roller.locator('#rollBtn').click()
  await roller.locator('#buyBtn').waitFor({ timeout: 8000 })
  await roller.screenshot({ path: path.join(shots, 'buy-offer.png') })
  await roller.locator('#buyBtn').click()
  await host.locator('[data-money="1440"]').waitFor()
  await guest.locator('[data-money="1440"]').waitFor()
  await host.locator('.space[data-i="3"].owned').waitFor()
  await guest.locator('.space[data-i="3"].owned').waitFor()
  if (await waiter.locator('#rollBtn').count()) throw new Error('the other phone was offered a roll')

  await roller.locator('#tradeBtn').click()
  await roller.locator('#proposeTrade').waitFor()
  await roller.locator('[data-give="3"]').check()
  await roller.locator('#getMoney').fill('100')
  await roller.locator('#proposeTrade').click()
  await waiter.locator('#acceptTrade').waitFor()
  await waiter.screenshot({ path: path.join(shots, 'trade-offer.png') })
  await waiter.locator('#acceptTrade').click()
  await host.locator('[data-money="1540"]').waitFor()
  await guest.locator('[data-money="1400"]').waitFor()

  await roller.locator('#endBtn').click()
  await waiter.locator('#rollBtn').waitFor()
  if (await roller.locator('#rollBtn').count()) throw new Error('the first player rolled again without doubles')

  await queue([6, 5])
  await waiter.locator('#rollBtn').click()
  await waiter.locator('#declineBtn').waitFor({ timeout: 8000 })
  await waiter.locator('#declineBtn').click()
  await waiter.locator('#passBtn').waitFor()
  await waiter.locator('#passBtn').click()
  await roller.locator('#bidInput').waitFor()
  await roller.locator('#bidInput').fill('10')
  await roller.locator('#bidBtn').click()
  await host.locator('.space[data-i="11"].owned').waitFor()
  await host.locator('[data-money="1530"]').waitFor()
  await guest.locator('[data-money="1530"]').waitFor()

  await host.locator('.space[data-i="11"]').click()
  await host.getByRole('dialog').waitFor()
  await host.screenshot({ path: path.join(shots, 'phone-a-deed.png') })
  await host.locator('.sheet [data-act="close"]').first().click()
  await guest.screenshot({ path: path.join(shots, 'phone-b-board.png') })
  await host.screenshot({ path: path.join(shots, 'phone-a-board.png') })

  await roller.reload()
  await roller.locator('.board').waitFor()
  await roller.locator('[data-money="1530"]').waitFor()
  await roller.locator('.space[data-i="3"].owned').waitFor()
  const still = await roller.evaluate(() => ({
    money: [...document.querySelectorAll('[data-money]')].map((el) => el.dataset.money).sort(),
    owned: [...document.querySelectorAll('.space.owned')].map((el) => el.dataset.i).sort(),
  }))
  if (still.money.join(',') !== '1400,1530') throw new Error(`money after reload ${still.money}`)
  if (still.owned.join(',') !== '11,3') throw new Error(`deeds after reload ${still.owned}`)

  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
  console.log('e2e ok', { room, shots })
} catch (error) {
  await host.screenshot({ path: path.join(shots, 'fail-host.png') }).catch(() => {})
  await guest.screenshot({ path: path.join(shots, 'fail-guest.png') }).catch(() => {})
  console.error('HOST\n', await host.locator('body').innerText().catch(() => ''))
  console.error('GUEST\n', await guest.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser.close()
  await new Promise((resolve) => server.close(resolve))
}
