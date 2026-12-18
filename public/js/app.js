import {
  GROUPS,
  GROUP_STYLE,
  SPACES,
  TOKENS,
  isOwnable,
  interestOn,
} from '/shared/board.js'
import { tokenSvg } from '/js/tokens.js'

const app = document.querySelector('#app')
const toastEl = document.querySelector('#toast')
const fmt = new Intl.NumberFormat('en-US')
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const HOUSE_SVG = '<svg class="bld house" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .6 15.4 7.2h-2.6V15.4H3.2V7.2H.6Z"/></svg>'
const HOTEL_SVG = '<svg class="bld hotel" viewBox="0 0 24 20" aria-hidden="true"><path d="M1 19.2V9.2L6 5.6V9.2h17v10Z"/><path class="tower" d="M8 9.2V3.2h8v6"/><path class="roof" d="M6.6 3.3 12 .4l5.4 2.9"/><path class="gold" d="M10.2 6.4v5.2M13.8 6.4v5.2M10.2 9H13.8"/></svg>'
const GROUP_ORDER = ['brown', 'lightblue', 'pink', 'orange', 'red', 'yellow', 'green', 'blue']
const PIP_ON = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
}

const ui = {
  token: 'wand',
  name: '',
  code: '',
  room: '',
  preview: null,
  modal: null,
  dismissWin: false,
  seenCard: 0,
  seenMove: 0,
  diceSeen: 0,
  logSeen: 0,
  potPulse: false,
  diceRolling: false,
  diceFlash: '',
  hop: null,
  landed: null,
  deltas: [],
  freshSpaces: new Set(),
  animPos: {},
  animating: false,
  lock: false,
  bid: '',
  trade: null,
  reconnecting: false,
  connected: false,
  slept: false,
}
let model = null
let creds = null
let ws = null
let connGen = 0
let retryTimer = 0
let wakeAttempt = 0
let animGen = 0
let toastTimer = 0

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const galleons = (n) => `${fmt.format(n)} G`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const roomKey = (id) => `galleon-alley:${id}`

function toast(text) {
  toastEl.hidden = false
  toastEl.textContent = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastEl.hidden = true
  }, 3600)
}

function saveCreds(data) {
  creds = data
  localStorage.setItem(roomKey(data.roomId), JSON.stringify({ playerId: data.playerId, secret: data.secret, name: data.name, token: data.token }))
}

function loadCreds(roomId) {
  try {
    const raw = JSON.parse(localStorage.getItem(roomKey(roomId)) || 'null')
    if (!raw?.playerId || !raw?.secret) return null
    return { roomId, ...raw }
  } catch {
    return null
  }
}

function clearCreds(roomId) {
  localStorage.removeItem(roomKey(roomId))
}

async function api(path, body) {
  let last = 'The host is still waking up. Wait a moment and try again.'
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        await sleep(1500 * (i + 1))
        continue
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Something went wrong')
      return data
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message && message !== 'Failed to fetch' && !/network|aborted/i.test(message)) throw error
      last = message || last
      await sleep(1500 * (i + 1))
    }
  }
  throw new Error(last)
}

function mePlayer() {
  return model?.game?.players.find((p) => p.id === model.you) || null
}
function playerById(id) {
  return model?.game?.players.find((p) => p.id === id) || model?.lobby?.seats.find((s) => s.playerId === id) || null
}
function playerName(id) {
  return playerById(id)?.name || 'Someone'
}
function own(i) {
  return model?.game?.ownership?.[i] || null
}

function syncPos(game) {
  ui.animPos = {}
  if (!game) return
  for (const p of game.players) ui.animPos[p.id] = p.position
}

function wakeLine() {
  return wakeAttempt > 1 ? 'Waking the table. A free host can take half a minute.' : 'Reconnecting…'
}

function scheduleReconnect() {
  if (!creds) return
  ui.reconnecting = true
  ui.connected = false
  if (model) paintConn()
  const wait = Math.min(1000 * 2 ** Math.min(wakeAttempt, 3), 8000)
  wakeAttempt += 1
  clearTimeout(retryTimer)
  retryTimer = setTimeout(() => {
    if (creds) wakeAndConnect()
  }, wait)
}

function connect() {
  wakeAttempt = 0
  clearTimeout(retryTimer)
  wakeAndConnect()
}

async function wakeAndConnect() {
  if (!creds) return
  const gen = ++connGen
  if (ws) {
    ws.onclose = null
    ws.onerror = null
    try { ws.close() } catch { /* already closing */ }
  }
  ui.reconnecting = true
  ui.connected = false
  if (model) paintConn()
  else renderConnecting()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 60000)
  let awake = false
  try {
    const res = await fetch('/health', { cache: 'no-store', signal: ctrl.signal })
    awake = res.ok
  } catch {
    awake = false
  } finally {
    clearTimeout(timer)
  }
  if (gen !== connGen || !creds) return
  if (!awake) {
    scheduleReconnect()
    return
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  const socket = new WebSocket(`${proto}://${location.host}/ws`)
  ws = socket
  socket.onopen = () => {
    if (gen !== connGen) return
    wakeAttempt = 0
    ui.reconnecting = false
    socket.send(JSON.stringify({ type: 'hello', roomId: creds.roomId, playerId: creds.playerId, secret: creds.secret }))
  }
  socket.onmessage = (ev) => {
    if (gen !== connGen) return
    const msg = JSON.parse(ev.data)
    if (msg.type === 'error') {
      ui.lock = false
      if (/not seated|no table/i.test(msg.error)) {
        clearCreds(creds.roomId)
        creds = null
        model = null
        ui.reconnecting = false
        ui.slept = true
        connGen += 1
        try { socket.close() } catch { /* ignore */ }
        render()
        return
      }
      toast(msg.error)
      return
    }
    if (msg.type === 'state') onState(msg)
  }
  socket.onclose = () => {
    if (gen !== connGen || !creds) return
    scheduleReconnect()
  }
}

function economyOf(game) {
  const money = {}
  const levels = {}
  if (!game) return { money, pot: 0, levels }
  for (const p of game.players) money[p.id] = p.money
  for (const [index, record] of Object.entries(game.ownership || {})) levels[index] = record.level || 0
  return { money, pot: game.pot || 0, levels }
}

function queueMotion(prev, game) {
  ui.deltas = []
  ui.freshSpaces = new Set()
  if (!game || reduceMotion()) return
  for (const p of game.players) {
    if (prev.money[p.id] == null) continue
    const diff = p.money - prev.money[p.id]
    if (diff) ui.deltas.push({ kind: 'player', id: p.id, amount: diff })
  }
  const potDiff = (game.pot || 0) - prev.pot
  if (potDiff) ui.deltas.push({ kind: 'pot', amount: potDiff })
  for (const [index, record] of Object.entries(game.ownership || {})) {
    if ((record.level || 0) > (prev.levels[index] || 0)) ui.freshSpaces.add(Number(index))
  }
}

function deltaLabel(amount) {
  const sign = amount > 0 ? '+' : '−'
  return `${sign}${fmt.format(Math.abs(amount))} G`
}

function flushMotion() {
  const board = document.querySelector('#board')
  for (const delta of ui.deltas) {
    const host = delta.kind === 'pot'
      ? board?.querySelector('.pot')
      : document.querySelector(`.chip[data-player="${CSS.escape(delta.id)}"]`)
    if (!host) continue
    const node = document.createElement('span')
    node.className = `delta ${delta.amount > 0 ? 'up' : 'down'}`
    node.textContent = deltaLabel(delta.amount)
    host.appendChild(node)
    setTimeout(() => node.remove(), 950)
  }
  ui.deltas = []
  if (ui.freshSpaces.size) {
    const fresh = ui.freshSpaces
    setTimeout(() => {
      if (ui.freshSpaces === fresh) ui.freshSpaces = new Set()
    }, 700)
  }
  if (ui.landed != null) {
    const landed = ui.landed
    setTimeout(() => {
      if (ui.landed === landed) {
        ui.landed = null
        document.querySelector('.space.landed')?.classList.remove('landed')
      }
    }, 420)
  }
}

async function onState(msg) {
  ui.lock = false
  ui.connected = true
  ui.reconnecting = false
  const first = !model
  const prevTurn = model?.game?.turn
  const prevLog = model?.game?.log || []
  const prevPot = model?.game?.pot || 0
  const prevEconomy = economyOf(model?.game)
  model = msg
  const restarted = Boolean(msg.game && prevTurn > 1 && msg.game.turn === 1)
  if (restarted) {
    ui.modal = null
    ui.dismissWin = false
    ui.seenCard = 0
    ui.seenMove = 0
    ui.diceSeen = 0
    ui.logSeen = msg.game.log?.length || 0
    ui.potPulse = false
    ui.diceFlash = ''
    ui.freshSpaces = new Set()
  }
  if (first || !msg.game) {
    if (msg.game) {
      ui.seenCard = msg.game.lastCard?.seq || 0
      ui.seenMove = msg.game.lastMove?.id || 0
      ui.diceSeen = msg.game.lastDice?.seq || 0
      ui.logSeen = msg.game.log?.length || 0
      syncPos(msg.game)
    }
    render()
    return
  }
  if (!restarted) {
    announceHouseRules(prevLog, msg.game.log || [])
    ui.potPulse = (msg.game.pot || 0) !== prevPot
  }
  const dice = msg.game.lastDice
  if (dice && dice.seq !== ui.diceSeen) {
    ui.diceSeen = dice.seq
    ui.diceRolling = !reduceMotion()
    ui.diceFlash = dice.d1 === dice.d2 ? (dice.d1 === 1 ? 'snake' : 'doubles') : ''
    navigator.vibrate?.(dice.d1 === dice.d2 ? 28 : 14)
    setTimeout(() => {
      ui.diceRolling = false
      document.querySelectorAll('.die.rolling').forEach((el) => el.classList.remove('rolling'))
    }, 460)
    setTimeout(() => { ui.diceFlash = '' }, 900)
  }
  const move = msg.game.lastMove
  if (move && move.id !== ui.seenMove && move.path?.length) {
    ui.seenMove = move.id
    await runMove(move)
  } else {
    animGen += 1
    ui.animating = false
    syncPos(msg.game)
  }
  if (!first && !restarted) queueMotion(prevEconomy, msg.game)
  else ui.deltas = []
  render()
}

async function runMove(move) {
  const gen = ++animGen
  ui.animating = true
  ui.hop = null
  ui.landed = null
  if (reduceMotion()) {
    ui.animPos[move.playerId] = move.to
    ui.animating = false
    ui.landed = move.to
    return
  }
  ui.animPos[move.playerId] = move.from
  render()
  const teleport = Boolean(move.teleport)
  for (const step of move.path) {
    if (gen !== animGen) return
    ui.animPos[move.playerId] = step
    ui.hop = { id: move.playerId, kind: teleport ? 'swoop' : 'hop' }
    paintTokens()
    if (teleport) document.querySelector(`.space[data-i="${step}"]`)?.classList.add('jailflash')
    await sleep(teleport ? 280 : 125)
  }
  if (gen !== animGen) return
  ui.animating = false
  ui.hop = null
  ui.landed = move.to
}

function announceHouseRules(previous, next) {
  const added = next.length >= previous.length ? next.slice(previous.length) : next.slice(-4)
  ui.logSeen = next.length
  const notable = added.filter((line) => /middle pot|double ones|lands on Platform 9¾/i.test(line))
  if (notable.length) toast(notable.at(-1))
}

function send(msg) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    toast('Reconnecting…')
    return
  }
  ws.send(JSON.stringify(msg))
}

function sendAction(action) {
  if (ui.lock) return
  ui.lock = true
  send({ type: 'action', action })
  setTimeout(() => {
    ui.lock = false
  }, 4000)
}

function cellOf(i) {
  if (i <= 10) return { c: 11 - i, r: 11, side: i === 0 || i === 10 ? 'corner' : 'b' }
  if (i <= 19) return { c: 1, r: 21 - i, side: 'l' }
  if (i <= 30) return { c: i - 19, r: 1, side: i === 20 || i === 30 ? 'corner' : 't' }
  return { c: 11, r: i - 29, side: 'r' }
}

function dieFace(n, rolling) {
  const on = new Set(PIP_ON[n] || [])
  const pips = Array.from({ length: 9 }, (_, i) => `<i class="pipface${on.has(i) ? ' on' : ''}"></i>`).join('')
  const classes = ['die']
  if (rolling) classes.push('rolling')
  if (ui.diceFlash) classes.push(ui.diceFlash)
  const spark = ui.diceFlash === 'snake' ? '<span class="spark" aria-hidden="true"></span>' : ''
  return `<div class="${classes.join(' ')}" aria-label="Die showing ${n || 'nothing'}">${pips}${spark}</div>`
}

function playersHere(index) {
  if (!model?.game) return ''
  return model.game.players
    .filter((p) => !p.bankrupt && ui.animPos[p.id] === index)
    .map((p) => `<span class="mini${p.id === model.you ? ' me' : ''}" style="background:${p.color};color:#fff">${tokenSvg(p.token)}</span>`)
    .join('')
}

function buildingsHtml(index, level) {
  if (!level) return ''
  const fresh = ui.freshSpaces.has(index) ? ' fresh' : ''
  if (level === 5) {
    return `<span class="buildings hotel-mark${fresh}" aria-label="Hotel">${HOTEL_SVG}</span>`
  }
  const houses = Array.from({ length: level }, () => HOUSE_SVG).join('')
  return `<span class="buildings${fresh}" aria-label="${level} ${level === 1 ? 'house' : 'houses'}">${houses}</span>`
}

function spaceHtml(i) {
  const space = SPACES[i]
  const pos = cellOf(i)
  const record = own(i)
  const style = space.group ? GROUP_STYLE[space.group] : null
  const owner = record?.ownerId ? model.game.players.find((p) => p.id === record.ownerId) : null
  const classes = ['space', pos.side === 'corner' ? 'corner' : `side-${pos.side}`]
  if (owner) classes.push('owned')
  if (record?.mortgaged) classes.push('mortgaged')
  if (record?.level) classes.push('built')
  if (ui.landed === i) classes.push('landed')
  const me = mePlayer()
  if (me && ui.animPos[me.id] === i) classes.push('here')
  const css = [
    `grid-column:${pos.c}`,
    `grid-row:${pos.r}`,
    style ? `--group:${style.color}` : '',
    owner ? `--owner:${owner.color}` : '',
  ].filter(Boolean).join(';')
  let inner
  if (space.kind === 'go') inner = `<span class="label">GO<small>Pass 200</small><small>Land 500</small></span>`
  else if (space.kind === 'jail') inner = `<span class="label">AZKABAN<small>Just visiting</small></span>`
  else if (space.kind === 'free') inner = `<span class="label">ROOM<small>of Requirement</small></span>`
  else if (space.kind === 'gotojail') inner = `<span class="label">TO<small>Azkaban</small></span>`
  else {
    inner = `${style ? '<i class="bar"></i>' : ''}<span class="label">${esc(space.short)}</span>`
    if (record?.level) inner += buildingsHtml(i, record.level)
    if (record?.mortgaged) inner += '<span class="flag">M</span>'
  }
  inner += `<span class="tokens">${playersHere(i)}</span>`
  const built = record?.level === 5 ? ', hotel' : record?.level ? `, ${record.level} houses` : ''
  const label = `${space.name}${owner ? `, owned by ${owner.name}` : ''}${built}${record?.mortgaged ? ', mortgaged' : ''}`
  const housesAttr = record?.level ? ` data-houses="${record.level}"` : ''
  return `<button class="${classes.join(' ')}" style="${css}" data-act="space" data-i="${i}"${housesAttr} aria-label="${esc(label)}">${inner}</button>`
}

function boardHtml() {
  const game = model.game
  const dice = game.lastDice
  const rolling = ui.diceRolling
  const line = game.log.at(-1) || 'Claim the wizarding world, one deed at a time.'
  return `
    ${SPACES.map((_, i) => spaceHtml(i)).join('')}
    <div class="center">
      <div class="pot${ui.potPulse ? ' pulse' : ''}" aria-live="polite" aria-label="Middle pot ${galleons(game.pot || 0)}">
        <span class="pot-kicker">Middle pot</span>
        <strong class="pot-amount">${galleons(game.pot || 0)}</strong>
      </div>
      <div class="dice" aria-live="polite">
        ${dieFace(dice?.d1 || 0, rolling)}
        ${dieFace(dice?.d2 || 0, rolling)}
      </div>
      <p class="blurb">${esc(line)}</p>
    </div>`
}

function chipsHtml() {
  return model.game.players.map((p) => {
    const seat = model.lobby.seats.find((s) => s.playerId === p.id)
    const classes = ['chip']
    if (p.id === model.game.players[model.game.current].id && model.game.phase !== 'game_over') classes.push('turn')
    if (p.bankrupt) classes.push('out')
    else if (seat && !seat.connected) classes.push('away')
    const note = p.bankrupt ? 'Out' : p.jailed ? 'Azkaban' : seat?.bot ? 'Computer' : seat && !seat.connected ? 'Away' : p.id === model.you ? 'You' : ''
    return `<div class="${classes.join(' ')}" data-player="${esc(p.id)}" data-money="${p.money}">
      <span class="avatar" style="background:${p.color};color:#fff">${tokenSvg(p.token)}</span>
      <span class="meta"><strong>${esc(p.name)}</strong><em>${galleons(p.money)}</em>${note ? `<small>${note}</small>` : ''}</span>
    </div>`
  }).join('')
}

function manageRow() {
  const L = model.legal
  if (!L || model.game.phase === 'game_over') return ''
  const buttons = []
  if (L.build || L.sell) buttons.push(`<button class="ghost" id="buildBtn" data-act="open-build">${L.build ? 'Build' : 'Houses'}</button>`)
  if (L.trade) buttons.push(`<button class="ghost" id="tradeBtn" data-act="open-trade">Trade</button>`)
  if (L.mortgageable.length || L.unmortgageable.length) buttons.push(`<button class="ghost" id="deedsBtn" data-act="open-deeds">Deeds</button>`)
  return buttons.length ? `<div class="row">${buttons.join('')}</div>` : ''
}

function actionHtml() {
  const game = model.game
  const L = model.legal
  const me = mePlayer()
  if (!me) return ''
  if (ui.animating) return `<p class="hint">The pieces are moving…</p><p class="wait">You have ${galleons(me.money)}</p>`
  const mine = L.actorId === me.id
  const who = playerName(L.actorId)
  let title = mine ? 'Your turn' : `Waiting for ${who}…`
  let body = ''
  if (game.phase === 'game_over') {
    title = 'The match is over'
  } else if (L.youAreRecipient || L.youAreProposer) {
    title = L.youAreRecipient ? 'A trade needs your answer' : 'Your offer is waiting'
  } else if (game.phase === 'pre_roll' && mine) {
    title = game.extraRoll ? 'Doubles — roll again' : 'Your turn'
    body = `<button class="primary" id="rollBtn" data-act="roll">${game.extraRoll ? 'Roll again' : 'Roll the dice'}</button>`
  } else if (game.phase === 'post_roll' && mine) {
    title = 'Finish your turn'
    body = `<button class="primary" id="endBtn" data-act="end">End turn</button>`
  } else if (game.phase === 'buy' && mine) {
    const space = SPACES[game.pending.space]
    title = `${space.name} is unclaimed`
    body = `<p class="price">${galleons(space.price)} · you have ${galleons(me.money)}</p>
      <button class="primary" id="buyBtn" data-act="buy" ${L.buy ? '' : 'disabled'}>Buy the deed</button>
      <button class="ghost" id="declineBtn" data-act="decline">Put up for auction</button>`
  } else if (game.phase === 'auction' && L.auctionBid) {
    const space = SPACES[game.pending.space]
    const high = game.pending.highBid ? `${galleons(game.pending.highBid)} by ${esc(playerName(game.pending.highBidderId))}` : 'No bids yet'
    title = `Auction · ${space.name}`
    body = `<p class="price">${high}. You hold ${galleons(me.money)}.</p>
      <input class="field" id="bidInput" inputmode="numeric" pattern="[0-9]*" placeholder="At least ${L.minBid}" value="${esc(ui.bid)}" aria-label="Your bid" />
      <div class="row">
        <button class="primary" id="bidBtn" data-act="bid">Bid</button>
        ${L.auctionPass ? '<button class="ghost" id="passBtn" data-act="pass">Pass</button>' : ''}
      </div>`
  } else if (game.phase === 'auction') {
    const space = SPACES[game.pending.space]
    title = `Auction for ${space.name}`
    const high = game.pending.highBid ? `${galleons(game.pending.highBid)} from ${esc(playerName(game.pending.highBidderId))}` : 'no bids yet'
    body = `<p class="wait">${esc(who)} to bid · ${high}</p>`
  } else if (game.phase === 'jail' && mine) {
    title = `Azkaban · night ${me.jailTurns + 1} of 3`
    const cards = []
    if (L.jailCards.chance) cards.push(`<button class="ghost" id="jailCard" data-act="jail-card" data-deck="chance">Use Owl Post pardon</button>`)
    if (L.jailCards.chest) cards.push(`<button class="ghost" id="jailCardChest" data-act="jail-card" data-deck="chest">Use Gringotts pardon</button>`)
    body = `<button class="primary" id="jailRoll" data-act="jail-roll">Roll for doubles</button>
      <button class="ghost" id="jailPay" data-act="jail-pay">Pay 50 G to leave</button>
      ${cards.join('')}`
  } else if (game.phase === 'tax' && mine) {
    title = 'Ministry levy'
    body = `<p class="price">Pay a flat sum, or 10% of what you are worth. The Galleons go into the middle pot.</p>
      <button class="primary" id="taxFlat" data-act="tax-flat">Pay ${galleons(L.taxFlatAmount)}</button>
      <button class="ghost" id="taxPercent" data-act="tax-percent">Pay 10% · ${galleons(L.taxPercentAmount)}</button>`
  } else if (game.phase === 'debt' && mine) {
    const owed = game.pending.creditorId ? playerName(game.pending.creditorId) : 'the vault'
    title = `You owe ${galleons(game.pending.amount)}`
    body = `<p class="price">For ${esc(game.pending.reason)}, payable to ${esc(owed)}. You have ${galleons(me.money)}.</p>
      <button class="primary" id="payBtn" data-act="pay" ${L.payDebt ? '' : 'disabled'}>Pay now</button>
      <button class="danger" id="bankruptBtn" data-act="open-resign">Declare bankruptcy</button>`
  }
  return `<h2>${esc(title)}</h2>${body}${manageRow()}`
}

function activeModal() {
  const game = model?.game
  if (!game) return ui.modal
  if (game.phase === 'game_over' && !ui.dismissWin) return 'win'
  if (model.legal?.youAreRecipient) return 'trade-review'
  if (model.legal?.youAreProposer && ui.modal !== 'trade') return 'trade-wait'
  if (!ui.animating && game.lastCard && game.lastCard.seq !== ui.seenCard && !ui.modal) return 'card'
  if (ui.modal) return ui.modal
  return null
}

function deedHtml(index) {
  const space = SPACES[index]
  const record = own(index)
  const owner = record?.ownerId ? playerName(record.ownerId) : 'Unclaimed'
  const style = space.group ? GROUP_STYLE[space.group] : null
  let body = ''
  if (space.kind === 'property') {
    const rows = [
      ['Rent', space.rent[0]],
      ['With the full set', space.rent[0] * 2],
      ['1 house', space.rent[1]],
      ['2 houses', space.rent[2]],
      ['3 houses', space.rent[3]],
      ['4 houses', space.rent[4]],
      ['Hotel', space.rent[5]],
    ]
    const now = record?.ownerId && !record.mortgaged ? (record.level === 0 ? 0 : record.level + 1) : -1
    body = `<p>${esc(style.label)} set · deed ${galleons(space.price)} · houses ${galleons(space.house)} each</p>
      <table class="rent-table">${rows.map((row, i) => `<tr class="${i === now || (record?.level === 0 && i === 0 && record?.ownerId && !record.mortgaged) ? 'now' : ''}"><td>${row[0]}</td><td>${galleons(row[1])}</td></tr>`).join('')}</table>
      <p>Mortgage value ${galleons(space.mortgage)}. Owner: ${esc(owner)}${record?.mortgaged ? ' · mortgaged' : ''}. No rent is due while the owner is in Azkaban.</p>`
  } else if (space.kind === 'railroad') {
    body = `<p>Fare is 25, 50, 100, or 200 Galleons for 1 to 4 routes. A mortgaged route pays nothing, but still counts toward the fare. No fare is due while the owner is in Azkaban.</p><p>Deed ${galleons(space.price)}. Owner: ${esc(owner)}${record?.mortgaged ? ' · mortgaged' : ''}.</p>`
  } else if (space.kind === 'utility') {
    body = `<p>If one works is owned, rent is 4 times the dice. If both are owned, rent is 10 times the dice. No rent is due while the owner is in Azkaban.</p><p>Deed ${galleons(space.price)}. Owner: ${esc(owner)}${record?.mortgaged ? ' · mortgaged' : ''}.</p>`
  } else if (space.kind === 'tax' && space.tax === 'income') {
    body = '<p>Pay 200 Galleons, or 10% of your worth. Worth counts your Galleons, the printed price of every deed you hold, and what you paid for houses and hotels. The payment goes into the middle pot.</p>'
  } else if (space.kind === 'tax') {
    body = `<p>Pay ${galleons(space.amount)} for a wand permit. The payment goes into the middle pot.</p>`
  } else if (space.kind === 'go') body = '<p>Passing Platform 9¾ pays 200 Galleons. Landing directly on it pays 500 Galleons in all, not 200 and then 500. A card that advances you here lands you on it and pays 500.</p>'
  else if (space.kind === 'jail') body = '<p>Passing through is only a visit. If you were sent here, pay 50 Galleons, use a pardon, or roll doubles. On the third miss you pay 50 and move the roll you just threw. A double that frees you does not grant another turn. Double ones still pay 500 Galleons. While you are held here you may still trade and build, but your deeds collect no rent.</p>'
  else if (space.kind === 'free') body = `<p>The middle pot holds ${galleons(model.game.pot || 0)}. Land here and you collect it. Ministry levies and wand permits fill the pot. Other payments still go to the vault.</p>`
  else if (space.kind === 'gotojail') body = '<p>Go to Azkaban. Do not pass Platform 9¾ and do not collect 200 Galleons. Your turn ends.</p>'
  else if (space.kind === 'chance') body = '<p>Draw an Owl Post card. The owl is full of sudden journeys, fines, and the odd pardon.</p>'
  else body = '<p>Draw a Gringotts notice. The bank sends gifts, bills, and the occasional pardon.</p>'
  const L = model.legal
  let buttons = ''
  if (L?.mortgageable?.includes(index)) buttons += `<button class="primary" data-act="mortgage" data-space="${index}">Mortgage for ${galleons(space.mortgage)}</button>`
  if (L?.unmortgageable?.includes(index)) {
    const cost = space.mortgage + interestOn(space.mortgage)
    buttons += `<button class="primary" data-act="unmortgage" data-space="${index}">Lift mortgage · ${galleons(cost)}</button>`
  }
  return `<div class="sheet-top"><h2>${esc(space.name)}</h2><button class="tiny" data-act="close" aria-label="Close">✕</button></div>
    ${style ? `<div class="swatch" style="background:${style.color}"></div>` : ''}
    ${body}
    <div class="stack">${buttons}<button class="ghost" data-act="close">Close</button></div>`
}

function buildHtml() {
  const game = model.game
  const me = mePlayer()
  const L = model.legal
  const blocks = []
  for (const group of GROUP_ORDER) {
    const ids = GROUPS[group]
    const owned = ids.filter((i) => own(i)?.ownerId === me.id)
    const buildings = ids.some((i) => (own(i)?.level || 0) > 0 && own(i)?.ownerId === me.id)
    if (owned.length !== ids.length && !buildings) continue
    const style = GROUP_STYLE[group]
    const rows = ids.map((i) => {
      const space = SPACES[i]
      const level = own(i)?.level || 0
      const plus = L.buildable.includes(i) ? `<button class="tiny" data-act="build-one" data-space="${i}" aria-label="Build on ${esc(space.name)}">+</button>` : `<button class="tiny" disabled>+</button>`
      const minus = L.sellable.includes(i) ? `<button class="tiny" data-act="sell-one" data-space="${i}" aria-label="Sell on ${esc(space.name)}">−</button>` : `<button class="tiny" disabled>−</button>`
      return `<div class="prop-row"><span>${esc(space.short)} · ${level === 5 ? 'hotel' : `${level} houses`}</span><span>${minus}${plus}</span></div>`
    }).join('')
    blocks.push(`<h3 style="color:${style.ink};background:${style.color};padding:4px 8px;border-radius:8px">${esc(style.label)}</h3>${rows}`)
  }
  const bank = `<p>The vault holds ${game.bankHouses} houses and ${game.bankHotels} hotels. Build evenly across a color set. A hotel needs four houses already on that street, and breaking a hotel needs four houses in the vault.</p>`
  return `<div class="sheet-top"><h2>${L.build ? 'Build' : 'Houses'}</h2><button class="tiny" data-act="close" aria-label="Close">✕</button></div>
    ${bank}
    ${blocks.join('') || '<p>Own a whole color set, with nothing mortgaged, before the vault will sell you a house.</p>'}
    <div class="stack"><button class="ghost" data-act="close">Close</button></div>`
}

function deedsHtml() {
  const me = mePlayer()
  const rows = SPACES.filter((s) => own(s.index)?.ownerId === me.id).map((s) => {
    const record = own(s.index)
    const L = model.legal
    let button = ''
    if (L.mortgageable.includes(s.index)) button = `<button class="tiny" data-act="mortgage" data-space="${s.index}">+${s.mortgage}</button>`
    else if (L.unmortgageable.includes(s.index)) button = `<button class="tiny" data-act="unmortgage" data-space="${s.index}">${s.mortgage + interestOn(s.mortgage)}</button>`
    else if (record.level > 0) button = '<span>Has buildings</span>'
    else if (record.mortgaged) button = '<span>Mortgaged</span>'
    return `<div class="deed-row"><span>${esc(s.name)}${record.mortgaged ? ' · M' : ''}</span>${button}</div>`
  }).join('')
  return `<div class="sheet-top"><h2>Your deeds</h2><button class="tiny" data-act="close" aria-label="Close">✕</button></div>
    <p>Mortgaging pays you half the printed price. Lifting it costs that sum plus 10%, rounded to the nearest Galleon. Sell the houses on a color set before mortgaging any street in it.</p>
    ${rows || '<p>You hold no deeds yet.</p>'}
    <div class="stack"><button class="ghost" data-act="close">Close</button></div>`
}

function tradable(playerId) {
  return SPACES.filter((s) => {
    const record = own(s.index)
    if (!record || record.ownerId !== playerId || !isOwnable(s)) return false
    if (s.kind === 'property' && GROUPS[s.group].some((i) => own(i)?.level > 0)) return false
    return true
  })
}

function tradeFormHtml() {
  const game = model.game
  const me = mePlayer()
  const others = game.players.filter((p) => p.id !== me.id && !p.bankrupt)
  if (!ui.trade) {
    ui.trade = { to: others[0]?.id || '', giveMoney: '', getMoney: '', give: {}, get: {}, giveChance: false, giveChest: false, getChance: false, getChest: false }
  }
  const other = game.players.find((p) => p.id === ui.trade.to) || others[0]
  const checks = (list, side) => list.map((s) => {
    const on = ui.trade[side][s.index] ? 'checked' : ''
    return `<label class="check"><input type="checkbox" data-${side}="${s.index}" ${on}/> ${esc(s.name)}${own(s.index)?.mortgaged ? ' (mortgaged)' : ''}</label>`
  }).join('') || '<p>No deeds free to trade. Sell houses on a color set first.</p>'
  const myCards = { chance: me.jailCards.filter((c) => c === 'chance').length, chest: me.jailCards.filter((c) => c === 'chest').length }
  const theirCards = other ? { chance: other.jailCards.filter((c) => c === 'chance').length, chest: other.jailCards.filter((c) => c === 'chest').length } : { chance: 0, chest: 0 }
  return `<div class="sheet-top"><h2>Offer a trade</h2><button class="tiny" data-act="close" aria-label="Close">✕</button></div>
    <label for="tradeTo">With</label>
    <select id="tradeTo" class="field">${others.map((p) => `<option value="${esc(p.id)}" ${p.id === ui.trade.to ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    <h3>You give</h3>
    <input class="field" id="giveMoney" inputmode="numeric" placeholder="Galleons you pay" value="${esc(ui.trade.giveMoney)}" />
    ${checks(tradable(me.id), 'give')}
    ${myCards.chance ? `<label class="check"><input type="checkbox" id="giveChance" ${ui.trade.giveChance ? 'checked' : ''}/> Owl Post pardon</label>` : ''}
    ${myCards.chest ? `<label class="check"><input type="checkbox" id="giveChest" ${ui.trade.giveChest ? 'checked' : ''}/> Gringotts pardon</label>` : ''}
    <h3>You ask</h3>
    <input class="field" id="getMoney" inputmode="numeric" placeholder="Galleons you receive" value="${esc(ui.trade.getMoney)}" />
    ${other ? checks(tradable(other.id), 'get') : ''}
    ${theirCards.chance ? `<label class="check"><input type="checkbox" id="getChance" ${ui.trade.getChance ? 'checked' : ''}/> Their Owl Post pardon</label>` : ''}
    ${theirCards.chest ? `<label class="check"><input type="checkbox" id="getChest" ${ui.trade.getChest ? 'checked' : ''}/> Their Gringotts pardon</label>` : ''}
    <div class="stack"><button class="primary" id="proposeTrade" data-act="propose">Send offer</button><button class="ghost" data-act="close">Close</button></div>`
}

function tradeReviewHtml(waiting) {
  const t = model.game.trade
  const from = playerName(t.fromId)
  const to = playerName(t.toId)
  const line = (money, spaces, cards) => {
    const bits = []
    if (money) bits.push(galleons(money))
    if (spaces.length) bits.push(spaces.map((i) => SPACES[i].name).join(', '))
    if (cards.chance) bits.push('an Owl Post pardon')
    if (cards.chest) bits.push('a Gringotts pardon')
    return bits.join(' · ') || 'nothing'
  }
  return `<div class="sheet-top"><h2>Trade</h2></div>
    <p><strong>${esc(from)}</strong> gives ${esc(line(t.giveMoney, t.giveSpaces, t.giveCards))}.</p>
    <p><strong>${esc(to)}</strong> gives ${esc(line(t.getMoney, t.getSpaces, t.getCards))}.</p>
    <p>A mortgaged deed can change hands. The new holder immediately pays the vault 10% interest.</p>
    <div class="stack">
      ${waiting ? '<button class="ghost" id="cancelTrade" data-act="cancel-trade">Withdraw offer</button>' : `<button class="primary" id="acceptTrade" data-act="accept-trade">Accept</button><button class="ghost" id="declineTrade" data-act="decline-trade">Decline</button>`}
    </div>`
}

function rulesHtml() {
  return `<div class="sheet-top"><h2>How to play</h2><button class="tiny" data-act="close" aria-label="Close">✕</button></div>
    <p>Each player starts with 1,480 Galleons. Passing Platform 9¾ pays 200 Galleons. Landing directly on Platform 9¾ pays 500 Galleons in all. Roll both dice. Doubles let you roll again, and double ones (1 and 1) pay 500 Galleons at once. Three doubles in a row send you to Azkaban. The host can add computer players. They buy, bid, build, mortgage, and answer trades on their own.</p>
    <p>Landing on an unclaimed deed, you may buy it for the printed price. If you do not, it is auctioned in turn order. A bid is binding. The high bidder pays the vault.</p>
    <p>Rent is due when you land on another player's deed, unless that owner is in Azkaban. Then no rent is due on their streets, routes, or works, even if a card sent you there. A full color set with no mortgage and no buildings charges double the bare rent. Houses must stay even across the set, never more than one apart. The vault has 32 houses and 12 hotels. A hotel replaces four houses. You cannot break a hotel unless the vault has four houses to give back.</p>
    <p>Routes (the Hogwarts Express, Knight Bus, Floo Network, and Portkey Dock) charge 25, 50, 100, or 200 Galleons. Potionworks and Broomworks charge 4 times the dice, or 10 times if both are owned. An Owl Post card that sends you to a works always charges 10 times a fresh roll.</p>
    <p>The Ministry levy is 200 Galleons or 10% of your worth, your choice. A wand permit is 75. Both payments go into the pot in the middle of the board. Land on the Room of Requirement and you collect the whole pot.</p>
    <p>In Azkaban, pay 50, spend a pardon, or roll doubles. After three failed rolls you pay 50 and move that roll. A double that frees you does not earn another turn. You may still trade and build while you wait. Your deeds collect no rent until you leave.</p>
    <p>Mortgage a deed for half its price. Lift the mortgage for that sum plus 10%, rounded to the nearest Galleon. Sell every house on a color set before mortgaging or trading any street in it.</p>
    <p>If you cannot pay, mortgage or sell buildings, or make a trade, then pay. If you still cannot, you are ruined. The player you owe receives your Galleons, deeds, and pardons. Houses are sold to the vault for half price and that money goes with the estate. If you owe the vault, the deeds return to it. The last player left wins.</p>
    <div class="stack"><button class="ghost" data-act="close">Close</button></div>`
}

function modalHtml() {
  const which = activeModal()
  if (!which || !model?.game) return ''
  let inner = ''
  if (which === 'deed') inner = deedHtml(ui.deed)
  else if (which === 'build') inner = buildHtml()
  else if (which === 'deeds') inner = deedsHtml()
  else if (which === 'trade') inner = tradeFormHtml()
  else if (which === 'trade-review') inner = tradeReviewHtml(false)
  else if (which === 'trade-wait') inner = tradeReviewHtml(true)
  else if (which === 'rules') inner = rulesHtml()
  else if (which === 'log') {
    const lines = [...model.game.log].reverse().map((line) => `<div class="log-line">${esc(line)}</div>`).join('')
    inner = `<div class="sheet-top"><h2>Log</h2><button class="tiny" data-act="close" aria-label="Close">✕</button></div>${lines}<div class="stack"><button class="ghost" data-act="close">Close</button></div>`
  } else if (which === 'card') {
    const card = model.game.lastCard
    const title = card.deck === 'chance' ? 'Owl Post' : 'Gringotts'
    inner = `<div class="sheet-top"><h2>${title}</h2></div><div class="card-face reveal">${esc(card.text)}</div><div class="stack"><button class="primary" data-act="dismiss-card">Continue</button></div>`
  } else if (which === 'win') {
    const winner = model.game.players.find((p) => p.id === model.game.winnerId)
    const host = model.lobby.hostId === model.you
    inner = `<h2>${winner ? `${esc(winner.name)} wins` : 'The vault stands empty'}</h2>
      <p>${winner ? `${esc(winner.name)} holds the last wand standing.` : 'Everyone was ruined.'}</p>
      <div class="stack">${host ? '<button class="primary" id="rematchBtn" data-act="rematch">Play again</button>' : '<p>The host can start another match.</p>'}
      <button class="ghost" data-act="dismiss-win">Close</button></div>`
  } else if (which === 'resign') {
    inner = `<h2>Leave the match?</h2><p>If you owe someone, they receive your estate. Otherwise your deeds return to the vault.</p>
      <div class="stack"><button class="danger" id="resignBtn" data-act="resign">Yes, I am ruined</button><button class="ghost" data-act="close">Stay</button></div>`
  } else if (which === 'menu') {
    inner = `<div class="sheet-top"><h2>Menu</h2><button class="tiny" data-act="close" aria-label="Close">✕</button></div>
      <div class="stack">
        <button class="ghost" data-act="open-rules">Rules</button>
        <button class="ghost" data-act="open-log">Log</button>
        ${model.legal?.resign ? '<button class="danger" data-act="open-resign">Resign</button>' : ''}
        <button class="ghost" data-act="close">Close</button>
      </div>`
  }
  const lively = which === 'card' || which === 'win' ? ' rise' : ''
  const winner = which === 'win' && model.game.winnerId && !reduceMotion()
  const confetti = winner
    ? `<div class="confetti" aria-hidden="true">${Array.from({ length: 28 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>`
    : ''
  return `${confetti}<div class="backdrop" data-act="close"></div><div class="sheet${lively}" role="dialog">${inner}</div>`
}

function tokenPicker(taken = new Set()) {
  return `<div class="token-grid" role="group" aria-label="Choose a token">${TOKENS.map((t) => {
    const disabled = taken.has(t.id)
    return `<button type="button" class="token-pick" data-act="token" data-token="${t.id}" aria-pressed="${ui.token === t.id}" ${disabled ? 'disabled' : ''}>${tokenSvg(t.id)}<span>${esc(t.label)}</span></button>`
  }).join('')}</div>`
}

function renderHome() {
  const joining = Boolean(ui.room)
  const taken = new Set((ui.preview?.seats || []).map((s) => s.token))
  const missing = ui.preview?.missing
  const started = ui.preview && ui.preview.status && ui.preview.status !== 'lobby'
  app.innerHTML = `<main class="home">
    <div class="mark">${tokenSvg('hat')}</div>
    <h1>Galleon Alley</h1>
    <p class="lede">Claim wizarding deeds with a friend. Each of you plays on your own phone.</p>
    <form class="card" id="seatForm">
      ${joining ? `<p class="code" id="roomCode">${esc(ui.room)}</p>` : ''}
      ${ui.slept ? '<p>That table was cleared when the host went to sleep. Host a new one.</p>' : ''}
      ${missing ? '<p>No table is using that code.</p>' : ''}
      ${started ? '<p>That match has already begun. Ask for a new link.</p>' : ''}
      ${!missing && !started ? `
        <label for="name">Your name</label>
        <input class="field" id="name" name="name" maxlength="18" autocomplete="nickname" required placeholder="Harry" value="${esc(ui.name)}" />
        <label>Your token</label>
        ${tokenPicker(taken)}
        <div class="stack">
          ${joining
            ? `<button class="primary" id="joinBtn" type="button" data-act="join">Join this table</button>`
            : `<button class="primary" id="hostBtn" type="button" data-act="host">Host a table</button>
               <p class="or">or join with a code</p>
               <input class="field" id="code" maxlength="6" placeholder="Table code" autocapitalize="characters" value="${esc(ui.code)}" />
               <button class="ghost" id="joinBtn" type="button" data-act="join-code">Join</button>`}
        </div>` : ''}
      ${joining ? '<p class="fine"><a href="/" style="color:inherit">Host your own table</a></p>' : '<p class="fine">Add a computer, or send the link to a friend. Two to six seats.</p>'}
      <p class="fine">Unofficial game. Not affiliated with Warner Bros. or the creators of the books.</p>
    </form>
  </main>`
}

function renderConnecting() {
  app.innerHTML = `<main class="home"><div class="mark">${tokenSvg('snitch')}</div><h1>Galleon Alley</h1><p class="lede">${esc(wakeLine())}</p></main>`
}

function renderLobby() {
  const seats = model.lobby.seats
  const host = model.lobby.hostId === model.you
  const link = `${location.origin}/r/${model.lobby.roomId}`
  app.innerHTML = `<main class="lobby">
    <h1>Galleon Alley</h1>
    <p class="lede">${host ? 'Add a computer, or send this link to a friend.' : 'Waiting for the host to begin.'}</p>
    <div class="code" id="roomCode">${esc(model.lobby.roomId)}</div>
    <div class="card">
      <label for="inviteLink">Invite link</label>
      <input class="field" id="inviteLink" readonly value="${esc(link)}" />
      <div class="row" style="margin-top:8px">
        <button class="ghost" id="copyBtn" type="button" data-act="copy">Copy link</button>
        <button class="ghost" id="shareBtn" type="button" data-act="share">Send</button>
      </div>
      <div class="seat-list">
        ${seats.map((s) => `<div class="seat" data-bot="${s.bot ? '1' : '0'}"><span class="avatar" style="background:#5c3718;color:#f6edd6">${tokenSvg(s.token)}</span><div><strong>${esc(s.name)}</strong><div>${s.bot ? 'Computer' : s.playerId === model.lobby.hostId ? 'Host' : 'Seated'}${s.connected || s.bot ? '' : ' · away'}</div></div>${host && s.bot ? `<button class="tiny remove" data-act="remove-bot" data-player="${esc(s.playerId)}">Remove</button>` : ''}</div>`).join('')}
      </div>
      <div class="stack">
        ${host && seats.length < 6 ? '<button class="ghost" id="addBotBtn" data-act="add-bot">Add a computer</button>' : ''}
        ${host ? `<button class="primary" id="startBtn" data-act="start" ${seats.length < 2 ? 'disabled' : ''}>Begin the match</button>` : '<p class="fine">You will see the board as soon as the host begins.</p>'}
        <button class="ghost" data-act="leave">Leave the table</button>
      </div>
    </div>
  </main>`
}

function renderTable() {
  if (!document.querySelector('.table')) {
    app.innerHTML = `<div class="table">
      <header class="top">
        <div class="brand">Galleon Alley</div>
        <button class="icon-btn" id="rulesBtn" data-act="open-rules">Rules</button>
        <button class="icon-btn" id="menuBtn" data-act="open-menu" aria-label="Menu">Menu</button>
      </header>
      <div class="conn" id="conn" hidden></div>
      <div class="players" id="players"></div>
      <div class="board-wrap"><div class="board" id="board"></div></div>
      <div class="actionbar" id="action"></div>
    </div>
    <div id="modalRoot"></div>`
  }
  paintConn()
  document.querySelector('#players').innerHTML = chipsHtml()
  paintBoard()
  const action = document.querySelector('#action')
  const key = actionKey()
  const typing = action.contains(document.activeElement) && document.activeElement.matches('input, select')
  if (!(typing && action.dataset.key === key)) {
    const focusedId = document.activeElement?.id
    action.dataset.key = key
    action.innerHTML = actionHtml()
    if (focusedId) action.querySelector(`#${CSS.escape(focusedId)}`)?.focus()
  }
  const root = document.querySelector('#modalRoot')
  const typingModal = root.contains(document.activeElement) && document.activeElement.matches('input, select, textarea')
  if (!typingModal) root.innerHTML = modalHtml()
  flushMotion()
}

function paintBoard() {
  const board = document.querySelector('#board')
  if (board && model?.game) board.innerHTML = boardHtml()
}

function paintTokens() {
  const board = document.querySelector('#board')
  if (!board || !model?.game) return
  board.querySelectorAll('.space .tokens').forEach((el) => {
    el.innerHTML = ''
  })
  for (const p of model.game.players) {
    if (p.bankrupt) continue
    const slot = board.querySelector(`.space[data-i="${ui.animPos[p.id]}"] .tokens`)
    if (!slot) continue
    const hop = ui.hop?.id === p.id ? ` ${ui.hop.kind}` : ''
    slot.insertAdjacentHTML(
      'beforeend',
      `<span class="mini${p.id === model.you ? ' me' : ''}${hop}" style="background:${p.color};color:#fff">${tokenSvg(p.token)}</span>`,
    )
  }
  const me = mePlayer()
  board.querySelectorAll('.space.here').forEach((el) => el.classList.remove('here'))
  if (me) board.querySelector(`.space[data-i="${ui.animPos[me.id]}"]`)?.classList.add('here')
}

function actionKey() {
  const game = model.game
  const L = model.legal
  const me = mePlayer()
  return [
    game.phase,
    L.actorId,
    game.pending?.kind,
    game.pending?.highBid,
    game.pending?.amount,
    game.pending?.space,
    game.trade?.fromId || '',
    ui.animating,
    me?.money,
    L.buy,
    L.payDebt,
    L.build,
    L.sell,
  ].join('|')
}
function paintConn() {
  const el = document.querySelector('#conn')
  if (!el) return
  el.hidden = !ui.reconnecting
  el.textContent = ui.reconnecting ? wakeLine() : ''
}

function render() {
  if (!model) {
    if (creds && ui.reconnecting) renderConnecting()
    else renderHome()
    return
  }
  if (!model.game) renderLobby()
  else renderTable()
}

async function loadPreview(code) {
  const res = await fetch(`/api/rooms/${code}`)
  if (!res.ok) ui.preview = { missing: true }
  else ui.preview = await res.json()
  const taken = new Set((ui.preview?.seats || []).map((s) => s.token))
  if (taken.has(ui.token)) ui.token = TOKENS.find((t) => !taken.has(t.id))?.id || ui.token
  if (!model) render()
}

function selectedName() {
  return document.querySelector('#name')?.value.trim().replace(/\s+/g, ' ') || ''
}

async function host() {
  const name = selectedName()
  if (!name) return toast('Add your name first.')
  try {
    const data = await api('/api/rooms', { name, token: ui.token })
    saveCreds(data)
    history.replaceState({}, '', `/?room=${data.roomId}`)
    ui.room = data.roomId
    connect()
    renderConnecting()
  } catch (error) {
    toast(error.message)
  }
}

async function join(code) {
  const name = selectedName()
  if (!name) return toast('Add your name first.')
  try {
    const data = await api(`/api/rooms/${code}/join`, { name, token: ui.token })
    saveCreds({ ...data, roomId: code })
    history.replaceState({}, '', `/?room=${code}`)
    ui.room = code
    connect()
    renderConnecting()
  } catch (error) {
    toast(error.message)
  }
}

function proposeTrade() {
  const t = ui.trade
  if (!t?.to) return toast('Choose a player.')
  sendAction({
    type: 'trade_propose',
    to: t.to,
    giveMoney: Math.floor(Number(t.giveMoney) || 0),
    getMoney: Math.floor(Number(t.getMoney) || 0),
    giveSpaces: Object.keys(t.give).filter((k) => t.give[k]).map(Number),
    getSpaces: Object.keys(t.get).filter((k) => t.get[k]).map(Number),
    giveCards: { chance: t.giveChance ? 1 : 0, chest: t.giveChest ? 1 : 0 },
    getCards: { chance: t.getChance ? 1 : 0, chest: t.getChest ? 1 : 0 },
  })
  ui.modal = null
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-act]')
  if (!button || button.disabled) return
  const act = button.dataset.act
  if (act === 'token') {
    ui.name = document.querySelector('#name')?.value ?? ui.name
    ui.code = document.querySelector('#code')?.value ?? ui.code
    ui.token = button.dataset.token
    render()
    return
  }
  if (act === 'host') return host()
  if (act === 'join') return join(ui.room)
  if (act === 'join-code') {
    const code = (document.querySelector('#code')?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (code.length < 4) return toast('Enter the table code.')
    ui.room = code
    return join(code)
  }
  if (act === 'copy') {
    const link = document.querySelector('#inviteLink')?.value || ''
    navigator.clipboard?.writeText(link).then(() => toast('Link copied')).catch(() => toast('Select the link and copy it'))
    return
  }
  if (act === 'share') {
    const link = document.querySelector('#inviteLink')?.value || location.href
    if (navigator.share) navigator.share({ title: 'Galleon Alley', text: 'Join my table', url: link }).catch(() => {})
    else navigator.clipboard?.writeText(link).then(() => toast('Link copied'))
    return
  }
  if (act === 'start') return send({ type: 'start' })
  if (act === 'add-bot') return send({ type: 'add_bot' })
  if (act === 'remove-bot') return send({ type: 'remove_bot', playerId: button.dataset.player })
  if (act === 'rematch') return send({ type: 'rematch' })
  if (act === 'leave') {
    clearCreds(model.lobby.roomId)
    send({ type: 'leave' })
    creds = null
    model = null
    connGen += 1
    try { ws?.close() } catch { /* ignore */ }
    history.replaceState({}, '', '/')
    ui.room = ''
    render()
    return
  }
  if (act === 'roll') return sendAction({ type: 'roll' })
  if (act === 'buy') return sendAction({ type: 'buy' })
  if (act === 'decline') return sendAction({ type: 'decline' })
  if (act === 'end') return sendAction({ type: 'end_turn' })
  if (act === 'pay') return sendAction({ type: 'pay_debt' })
  if (act === 'bid') return sendAction({ type: 'bid', amount: Math.floor(Number(document.querySelector('#bidInput')?.value || ui.bid)) })
  if (act === 'pass') return sendAction({ type: 'auction_pass' })
  if (act === 'jail-roll') return sendAction({ type: 'jail', choice: 'roll' })
  if (act === 'jail-pay') return sendAction({ type: 'jail', choice: 'pay' })
  if (act === 'jail-card') return sendAction({ type: 'jail', choice: 'card', deck: button.dataset.deck })
  if (act === 'tax-flat') return sendAction({ type: 'tax', choice: 'flat' })
  if (act === 'tax-percent') return sendAction({ type: 'tax', choice: 'percent' })
  if (act === 'build-one') return sendAction({ type: 'develop', build: [Number(button.dataset.space)], sell: [] })
  if (act === 'sell-one') return sendAction({ type: 'develop', sell: [Number(button.dataset.space)], build: [] })
  if (act === 'mortgage') return sendAction({ type: 'mortgage', space: Number(button.dataset.space) })
  if (act === 'unmortgage') return sendAction({ type: 'unmortgage', space: Number(button.dataset.space) })
  if (act === 'resign') {
    if (model.game?.phase === 'debt' && model.legal?.bankrupt) return sendAction({ type: 'bankrupt' })
    return sendAction({ type: 'resign' })
  }
  if (act === 'propose') return proposeTrade()
  if (act === 'accept-trade') return sendAction({ type: 'trade_accept' })
  if (act === 'decline-trade') return sendAction({ type: 'trade_decline' })
  if (act === 'cancel-trade') return sendAction({ type: 'trade_cancel' })
  if (act === 'space') {
    ui.deed = Number(button.dataset.i)
    ui.modal = 'deed'
    render()
    return
  }
  if (act === 'open-build') { ui.modal = 'build'; render(); return }
  if (act === 'open-trade') { ui.trade = null; ui.modal = 'trade'; render(); return }
  if (act === 'open-deeds') { ui.modal = 'deeds'; render(); return }
  if (act === 'open-rules') { ui.modal = 'rules'; render(); return }
  if (act === 'open-log') { ui.modal = 'log'; render(); return }
  if (act === 'open-menu') { ui.modal = 'menu'; render(); return }
  if (act === 'open-resign') { ui.modal = 'resign'; render(); return }
  if (act === 'dismiss-card') { ui.seenCard = model.game.lastCard?.seq || ui.seenCard; render(); return }
  if (act === 'dismiss-win') { ui.dismissWin = true; ui.modal = null; render(); return }
  if (act === 'close') {
    if (button.classList.contains('backdrop') && (activeModal() === 'card' || activeModal() === 'trade-review')) return
    ui.modal = null
    if (model?.game?.phase === 'game_over') ui.dismissWin = true
    render()
  }
})

document.addEventListener('input', (event) => {
  const t = event.target
  if (t.id === 'name') ui.name = t.value
  if (t.id === 'code') ui.code = t.value
  if (t.id === 'bidInput') ui.bid = t.value
  if (!ui.trade) return
  if (t.id === 'giveMoney') ui.trade.giveMoney = t.value
  if (t.id === 'getMoney') ui.trade.getMoney = t.value
})

document.addEventListener('change', (event) => {
  const t = event.target
  if (!ui.trade) return
  if (t.id === 'tradeTo') {
    ui.trade.to = t.value
    ui.trade.get = {}
    render()
    return
  }
  if (t.dataset.give) ui.trade.give[t.dataset.give] = t.checked
  if (t.dataset.get) ui.trade.get[t.dataset.get] = t.checked
  if (t.id === 'giveChance') ui.trade.giveChance = t.checked
  if (t.id === 'giveChest') ui.trade.giveChest = t.checked
  if (t.id === 'getChance') ui.trade.getChance = t.checked
  if (t.id === 'getChest') ui.trade.getChest = t.checked
})

document.addEventListener('submit', (event) => {
  if (event.target?.id !== 'seatForm') return
  event.preventDefault()
  if (ui.room) join(ui.room)
  else if (document.querySelector('#code')?.value.trim()) {
    document.querySelector('[data-act="join-code"]')?.click()
  } else host()
})

document.addEventListener('keydown', (event) => {
  if (event.target.matches('input, textarea, select')) return
  if (event.key === 'r' && model?.legal?.roll && !ui.animating) sendAction({ type: 'roll' })
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !creds || !ui.reconnecting) return
  wakeAttempt = 0
  clearTimeout(retryTimer)
  wakeAndConnect()
})

function boot() {
  const params = new URLSearchParams(location.search)
  const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  ui.room = room
  if (room) {
    const saved = loadCreds(room)
    if (saved) {
      creds = saved
      ui.token = saved.token || 'wand'
      ui.reconnecting = true
      connect()
      renderConnecting()
      return
    }
    loadPreview(room)
  }
  renderHome()
}

boot()
