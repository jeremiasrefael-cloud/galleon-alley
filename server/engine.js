import {
  CHANCE,
  CHEST,
  DOUBLE_ONES,
  GO_LANDING,
  GROUPS,
  INCOME_FLAT,
  JAIL_FINE,
  MAX_HOTELS,
  MAX_HOUSES,
  PLAYER_COLORS,
  SALARY,
  SPACES,
  START_MONEY,
  TOKENS,
  interestOn,
  isOwnable,
} from '../shared/board.js'

const TOKEN_IDS = new Set(TOKENS.map((t) => t.id))

function rand(state) {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0
  let t = Math.imul(state.rng ^ (state.rng >>> 15), 1 | state.rng)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function shuffle(state, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand(state) * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

function copyDeck(list) {
  return list.map((card) => ({ ...card, effect: { ...card.effect } }))
}

function log(state, text) {
  state.log.push(text)
  if (state.log.length > 120) state.log.splice(0, state.log.length - 120)
}

function getPlayer(state, id) {
  return state.players.find((p) => p.id === id) || null
}

function current(state) {
  return state.players[state.current]
}

function living(state) {
  return state.players.filter((p) => !p.bankrupt)
}

export function totalWorth(state, player) {
  let total = player.money
  for (const [idx, own] of Object.entries(state.ownership)) {
    if (own.ownerId !== player.id) continue
    const space = SPACES[idx]
    total += space.price
    if (own.level > 0) total += own.level * space.house
  }
  return total
}

function takeDie(state) {
  if (state.diceQueue && state.diceQueue.length) {
    const n = state.diceQueue.shift()
    if (!Number.isInteger(n) || n < 1 || n > 6) throw new Error('bad scripted die')
    return n
  }
  return 1 + Math.floor(rand(state) * 6)
}

function rollPair(state, reason) {
  const d1 = takeDie(state)
  const d2 = takeDie(state)
  state.diceSeq += 1
  state.lastDice = { d1, d2, reason, seq: state.diceSeq }
  return [d1, d2]
}

export function createGame(players, { seed = 1, shuffleTurn = true } = {}) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 6) {
    throw new Error('Galleon Alley needs 2 to 6 players')
  }
  const seenIds = new Set()
  const seenTokens = new Set()
  const seated = players.map((p, i) => {
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string') throw new Error('Bad player')
    if (!TOKEN_IDS.has(p.token)) throw new Error('Unknown token')
    if (seenIds.has(p.id) || seenTokens.has(p.token)) throw new Error('Duplicate player')
    seenIds.add(p.id)
    seenTokens.add(p.token)
    return {
      id: p.id,
      name: p.name,
      token: p.token,
      color: PLAYER_COLORS[i % PLAYER_COLORS.length],
      money: START_MONEY,
      position: 0,
      jailed: false,
      jailTurns: 0,
      doubles: 0,
      jailCards: [],
      bankrupt: false,
    }
  })

  const state = {
    phase: 'pre_roll',
    players: seated,
    current: 0,
    ownership: {},
    bankHouses: MAX_HOUSES,
    bankHotels: MAX_HOTELS,
    chanceDeck: [],
    chestDeck: [],
    extraRoll: false,
    pot: 0,
    diceQueue: [],
    rng: seed >>> 0,
    pending: null,
    trade: null,
    lastDice: null,
    lastMove: null,
    lastCard: null,
    log: [],
    turn: 1,
    winnerId: null,
    moveSeq: 0,
    cardSeq: 0,
    diceSeq: 0,
  }

  for (const space of SPACES) {
    if (!isOwnable(space)) continue
    state.ownership[space.index] = { ownerId: null, mortgaged: false, level: 0 }
  }
  state.chanceDeck = shuffle(state, copyDeck(CHANCE))
  state.chestDeck = shuffle(state, copyDeck(CHEST))
  if (shuffleTurn) shuffle(state, state.players)
  log(state, `${state.players[0].name} will move first.`)
  return state
}

export function apply(state, playerId, action) {
  const next = structuredClone(state)
  if (!Number.isInteger(next.pot) || next.pot < 0) next.pot = 0
  const err = dispatch(next, playerId, action)
  if (err) return { ok: false, error: err, state }
  audit(next)
  return { ok: true, state: next }
}

function dispatch(state, playerId, action) {
  if (!action || typeof action.type !== 'string') return 'Unknown action'
  if (state.phase === 'game_over') return 'The match is over'
  const player = getPlayer(state, playerId)
  if (!player || player.bankrupt) return 'You are out of the match'
  if (state.trade && !['trade_accept', 'trade_decline', 'trade_cancel'].includes(action.type)) {
    return 'A trade offer is waiting'
  }

  switch (action.type) {
    case 'roll':
      return doRoll(state, player)
    case 'buy':
      return doBuy(state, player)
    case 'decline':
      return doDecline(state, player)
    case 'end_turn':
      return doEndTurn(state, player)
    case 'bid':
      return doBid(state, player, action.amount)
    case 'auction_pass':
      return doAuctionPass(state, player)
    case 'jail':
      return doJail(state, player, action)
    case 'tax':
      return doTax(state, player, action.choice)
    case 'pay_debt':
      return payDebt(state, player)
    case 'bankrupt':
      return doBankrupt(state, player)
    case 'resign':
      return doResign(state, player)
    case 'develop':
      return doDevelop(state, player, action)
    case 'mortgage':
      return doMortgage(state, player, action.space)
    case 'unmortgage':
      return doUnmortgage(state, player, action.space)
    case 'trade_propose':
      return tradePropose(state, player, action)
    case 'trade_accept':
      return tradeAccept(state, player)
    case 'trade_decline':
      return tradeDecline(state, player)
    case 'trade_cancel':
      return tradeCancel(state, player)
    default:
      return 'Unknown action'
  }
}

function doRoll(state, player) {
  if (state.phase !== 'pre_roll') return 'You cannot roll now'
  if (current(state).id !== player.id) return 'It is not your turn'
  return performRoll(state, player)
}

function awardDoubleOnes(state, player, d1, d2) {
  if (d1 !== 1 || d2 !== 1) return
  player.money += DOUBLE_ONES
  log(state, `${player.name} rolls double ones and collects ${DOUBLE_ONES} Galleons.`)
}

function passGo(state, player) {
  player.money += SALARY
  log(state, `${player.name} passes Platform 9¾ and collects ${SALARY} Galleons.`)
}

function landOnGo(state, player) {
  player.money += GO_LANDING
  log(state, `${player.name} lands on Platform 9¾ and collects ${GO_LANDING} Galleons.`)
}

function performRoll(state, player) {
  const [d1, d2] = rollPair(state, 'move')
  awardDoubleOnes(state, player, d1, d2)
  if (d1 === d2) {
    player.doubles += 1
    if (player.doubles >= 3) {
      sendToJail(state, player, `${player.name} rolls three doubles and is dragged to Azkaban.`)
      endTurn(state)
      return null
    }
    state.extraRoll = true
    log(state, `${player.name} rolls doubles ${d1} + ${d2}.`)
  } else {
    player.doubles = 0
    state.extraRoll = false
    log(state, `${player.name} rolls ${d1} + ${d2}.`)
  }
  moveForward(state, player, d1 + d2)
  return null
}

function moveForward(state, player, steps) {
  const from = player.position
  const path = []
  let pos = from
  for (let s = 0; s < steps; s++) {
    pos = (pos + 1) % 40
    path.push(pos)
    if (pos === 0 && s < steps - 1) passGo(state, player)
  }
  player.position = pos
  rememberMove(state, player.id, from, path, pos, false)
  const opts = { rentMultiplier: 1 }
  if (SPACES[pos].kind === 'utility' && state.lastDice) {
    opts.diceSum = state.lastDice.d1 + state.lastDice.d2
    opts.utilityMode = 'movement'
  }
  land(state, player, pos, opts)
}

function moveTo(state, player, dest, opts = {}) {
  const from = player.position
  const dist = (dest - from + 40) % 40
  const path = []
  let pos = from
  if (opts.collectGo !== false && dist > 0) {
    for (let i = 0; i < dist; i++) {
      pos = (pos + 1) % 40
      path.push(pos)
      if (pos === 0 && i < dist - 1) passGo(state, player)
    }
  }
  player.position = dest
  rememberMove(state, player.id, from, path, dest, dist === 0)
  land(state, player, dest, opts)
}

function moveBackward(state, player, steps) {
  const from = player.position
  const path = []
  let pos = from
  for (let i = 0; i < steps; i++) {
    pos = (pos - 1 + 40) % 40
    path.push(pos)
  }
  player.position = pos
  rememberMove(state, player.id, from, path, pos, false)
  land(state, player, pos, { rentMultiplier: 1, collectGo: false })
}

function rememberMove(state, playerId, from, path, to, teleport) {
  state.moveSeq += 1
  state.lastMove = { id: state.moveSeq, playerId, from, path, to, teleport }
}

function sendToJail(state, player, reason) {
  const from = player.position
  player.position = 10
  player.jailed = true
  player.jailTurns = 0
  player.doubles = 0
  state.extraRoll = false
  rememberMove(state, player.id, from, [10], 10, true)
  log(state, reason)
}

function land(state, player, pos, opts) {
  if (state.phase === 'game_over') return
  const space = SPACES[pos]
  if (space.kind !== 'go' && space.kind !== 'gotojail' && space.kind !== 'free') {
    log(state, `${player.name} lands on ${space.name}.`)
  }
  switch (space.kind) {
    case 'go':
      landOnGo(state, player)
      finishMove(state)
      return
    case 'free': {
      const pot = state.pot || 0
      if (pot > 0) {
        player.money += pot
        state.pot = 0
        log(state, `${player.name} lands on the Room of Requirement and collects ${pot} Galleons from the middle pot.`)
      } else {
        log(state, `${player.name} lands on the Room of Requirement. The middle pot is empty.`)
      }
      finishMove(state)
      return
    }
    case 'jail':
      log(state, `${player.name} is just visiting Azkaban.`)
      finishMove(state)
      return
    case 'gotojail':
      sendToJail(state, player, `${player.name} is taken to Azkaban and does not pass Platform 9¾.`)
      endTurn(state)
      return
    case 'tax':
      if (space.tax === 'income') {
        const worth = totalWorth(state, player)
        const percent = Math.round(worth * 0.1)
        state.phase = 'tax'
        state.pending = { kind: 'tax', flat: INCOME_FLAT, percent, worth }
        log(state, `${player.name} owes the Ministry: ${INCOME_FLAT} Galleons, or 10% (${percent}).`)
        return
      }
      charge(state, player.id, space.amount, null, space.name, { type: 'finish_move', toPot: true })
      return
    case 'chance':
    case 'chest':
      drawCard(state, player, space.kind)
      return
    default:
      resolveOwnable(state, player, pos, opts)
  }
}

function resolveOwnable(state, player, pos, opts) {
  const own = state.ownership[pos]
  const space = SPACES[pos]
  if (!own.ownerId) {
    state.phase = 'buy'
    state.pending = { kind: 'buy', space: pos }
    log(state, `${space.name} is unclaimed.`)
    return
  }
  if (own.ownerId === player.id) {
    log(state, `${player.name} already holds ${space.name}.`)
    finishMove(state)
    return
  }
  const owner = getPlayer(state, own.ownerId)
  if (!owner || owner.bankrupt) {
    finishMove(state)
    return
  }
  if (owner.jailed) {
    log(state, `${owner.name} is in Azkaban, so no rent is due.`)
    finishMove(state)
    return
  }
  const rent = computeRent(state, pos, opts)
  if (rent <= 0) {
    log(state, `${space.name} is mortgaged. No rent is due.`)
    finishMove(state)
    return
  }
  charge(state, player.id, rent, owner.id, `rent at ${space.name}`, { type: 'finish_move' })
}

function computeRent(state, pos, opts = {}) {
  const space = SPACES[pos]
  const own = state.ownership[pos]
  if (!own || own.mortgaged || !own.ownerId) return 0
  if (space.kind === 'railroad') {
    const owned = countOwned(state, own.ownerId, 'rail')
    const base = [0, 25, 50, 100, 200][owned] || 0
    return base * (opts.rentMultiplier || 1)
  }
  if (space.kind === 'utility') {
    const owned = countOwned(state, own.ownerId, 'util')
    const mult = opts.utilityMode === 'card10x' ? 10 : owned >= 2 ? 10 : 4
    const diceSum = opts.diceSum ?? (state.lastDice ? state.lastDice.d1 + state.lastDice.d2 : 0)
    return mult * diceSum
  }
  if (own.level === 0) {
    let rent = space.rent[0]
    if (hasColorSet(state, own.ownerId, space.group) && !groupMortgaged(state, space.group)) rent *= 2
    return rent
  }
  return space.rent[own.level]
}

function countOwned(state, playerId, group) {
  return GROUPS[group].filter((i) => state.ownership[i].ownerId === playerId).length
}

function hasColorSet(state, playerId, group) {
  if (group === 'rail' || group === 'util') return false
  return GROUPS[group].every((i) => state.ownership[i].ownerId === playerId)
}

function groupMortgaged(state, group) {
  return GROUPS[group].some((i) => state.ownership[i].mortgaged)
}

function drawCard(state, player, which) {
  const key = which === 'chance' ? 'chanceDeck' : 'chestDeck'
  const deck = state[key]
  if (deck.length === 0) throw new Error('empty deck')
  const card = deck.shift()
  state.cardSeq += 1
  state.lastCard = {
    seq: state.cardSeq,
    id: card.id,
    deck: which,
    text: card.text,
    playerId: player.id,
  }
  log(state, `${player.name} draws: ${card.text}`)
  if (card.effect.type === 'jailcard') {
    player.jailCards.push(which)
    finishMove(state)
    return
  }
  deck.push(card)
  applyCard(state, player, card.effect)
}

function applyCard(state, player, effect) {
  switch (effect.type) {
    case 'advance':
      moveTo(state, player, effect.to, { collectGo: true, rentMultiplier: 1 })
      return
    case 'nearest': {
      const targets = effect.group === 'rail' ? GROUPS.rail : GROUPS.util
      const dest = nearestForward(player.position, targets)
      const opts = {
        collectGo: true,
        rentMultiplier: effect.rentMultiplier || 1,
        utilityMode: effect.utilityMode || null,
      }
      if (effect.utilityMode === 'card10x') {
        const own = state.ownership[dest]
        const owner = own.ownerId ? getPlayer(state, own.ownerId) : null
        const owed = owner && owner.id !== player.id && !owner.bankrupt && !owner.jailed && !own.mortgaged
        if (owed) {
          const [d1, d2] = rollPair(state, 'utility')
          opts.diceSum = d1 + d2
          log(state, `${player.name} rolls ${d1} + ${d2} for the works.`)
          awardDoubleOnes(state, player, d1, d2)
        }
      }
      moveTo(state, player, dest, opts)
      return
    }
    case 'money':
      if (effect.amount >= 0) {
        player.money += effect.amount
        finishMove(state)
      } else {
        charge(state, player.id, -effect.amount, null, 'a notice', { type: 'finish_move' })
      }
      return
    case 'back':
      moveBackward(state, player, effect.spaces)
      return
    case 'gotojail':
      sendToJail(state, player, `${player.name} is taken to Azkaban and does not pass Platform 9¾.`)
      endTurn(state)
      return
    case 'repairs': {
      const { houses, hotels } = buildingCounts(state, player.id)
      const cost = houses * effect.house + hotels * effect.hotel
      if (cost <= 0) {
        log(state, `${player.name} has no buildings to repair.`)
        finishMove(state)
        return
      }
      charge(state, player.id, cost, null, 'repairs', { type: 'finish_move' })
      return
    }
    case 'pay_each':
    case 'collect_each': {
      const others = othersInOrder(state, player.id)
      const payments = others.map((other) =>
        effect.type === 'pay_each'
          ? { debtorId: player.id, creditorId: other.id, amount: effect.amount, reason: 'a collection' }
          : { debtorId: other.id, creditorId: player.id, amount: effect.amount, reason: 'a birthday gift' },
      )
      startPayments(state, payments, { type: 'finish_move' })
      return
    }
    default:
      throw new Error('bad card effect')
  }
}

function nearestForward(pos, targets) {
  let best = null
  let bestDist = 41
  for (const t of targets) {
    const dist = (t - pos + 40) % 40
    if (dist > 0 && dist < bestDist) {
      bestDist = dist
      best = t
    }
  }
  if (best == null) throw new Error('no target')
  return best
}

function othersInOrder(state, fromId) {
  const ids = living(state).map((p) => p.id)
  const i = ids.indexOf(fromId)
  const order = ids.slice(i + 1).concat(ids.slice(0, i))
  return order.map((id) => getPlayer(state, id))
}

function buildingCounts(state, playerId) {
  let houses = 0
  let hotels = 0
  for (const own of Object.values(state.ownership)) {
    if (own.ownerId !== playerId) continue
    if (own.level === 5) hotels += 1
    else houses += own.level
  }
  return { houses, hotels }
}

function finishMove(state) {
  if (state.winnerId || state.phase === 'game_over') {
    state.phase = 'game_over'
    state.pending = null
    state.extraRoll = false
    return
  }
  state.pending = null
  state.phase = state.extraRoll ? 'pre_roll' : 'post_roll'
}

function endTurn(state) {
  if (state.winnerId || state.phase === 'game_over') {
    state.phase = 'game_over'
    state.pending = null
    return
  }
  if (checkWinner(state)) return
  const outgoing = state.players[state.current]
  if (outgoing) outgoing.doubles = 0
  state.extraRoll = false
  const count = state.players.length
  for (let n = 0; n < count; n++) {
    state.current = (state.current + 1) % count
    if (!state.players[state.current].bankrupt) break
  }
  const next = state.players[state.current]
  next.doubles = 0
  state.pending = null
  state.phase = next.jailed ? 'jail' : 'pre_roll'
  state.turn += 1
  log(state, `${next.name}'s turn.`)
}

function doEndTurn(state, player) {
  if (state.phase !== 'post_roll') return 'You cannot end the turn yet'
  if (current(state).id !== player.id) return 'It is not your turn'
  if (state.extraRoll) return 'You still have a roll'
  endTurn(state)
  return null
}

function doBuy(state, player) {
  if (state.phase !== 'buy') return 'Nothing to buy'
  if (current(state).id !== player.id) return 'Not your purchase'
  const spaceIdx = state.pending.space
  const space = SPACES[spaceIdx]
  if (player.money < space.price) return 'Not enough Galleons. Mortgage a deed or put this one up for auction.'
  player.money -= space.price
  state.ownership[spaceIdx].ownerId = player.id
  log(state, `${player.name} buys ${space.name} for ${space.price} Galleons.`)
  finishMove(state)
  return null
}

function doDecline(state, player) {
  if (state.phase !== 'buy') return 'Nothing to auction'
  if (current(state).id !== player.id) return 'Not your decision'
  startAuction(state, state.pending.space, player.id)
  return null
}

function startAuction(state, space, actorId) {
  const ids = living(state).map((p) => p.id)
  const start = Math.max(0, ids.indexOf(actorId))
  const order = ids.slice(start).concat(ids.slice(0, start))
  state.phase = 'auction'
  state.pending = {
    kind: 'auction',
    space,
    highBid: 0,
    highBidderId: null,
    order,
    index: 0,
    passed: {},
  }
  log(state, `The deed to ${SPACES[space].name} goes to auction.`)
}

function auctionActorId(pending) {
  return pending.order[pending.index]
}

function doBid(state, player, amount) {
  if (state.phase !== 'auction') return 'No auction is running'
  const a = state.pending
  if (auctionActorId(a) !== player.id) return 'It is not your bid'
  amount = Math.floor(Number(amount))
  const min = Math.max(1, a.highBid + 1)
  if (!Number.isFinite(amount) || amount < min) return `Bid at least ${min}`
  if (amount > 1000000) return 'That bid is too large'
  a.highBid = amount
  a.highBidderId = player.id
  log(state, `${player.name} bids ${amount} Galleons.`)
  advanceAuction(state)
  return null
}

function doAuctionPass(state, player) {
  if (state.phase !== 'auction') return 'No auction is running'
  const a = state.pending
  if (auctionActorId(a) !== player.id) return 'It is not your bid'
  if (player.id === a.highBidderId) return 'You are the high bidder'
  a.passed[player.id] = true
  log(state, `${player.name} passes.`)
  advanceAuction(state)
  return null
}

function advanceAuction(state) {
  const a = state.pending
  const contenders = a.order.filter((id) => !a.passed[id] && id !== a.highBidderId)
  if (contenders.length === 0) {
    if (a.highBidderId) awardAuction(state)
    else cancelAuction(state)
    return
  }
  let i = (a.index + 1) % a.order.length
  for (let n = 0; n < a.order.length; n++) {
    if (contenders.includes(a.order[i])) {
      a.index = i
      return
    }
    i = (i + 1) % a.order.length
  }
}

function awardAuction(state) {
  const a = state.pending
  const space = a.space
  const buyerId = a.highBidderId
  const amount = a.highBid
  const buyer = getPlayer(state, buyerId)
  log(state, `${buyer.name} wins ${SPACES[space].name} for ${amount} Galleons.`)
  charge(state, buyerId, amount, null, `the auction of ${SPACES[space].name}`, {
    type: 'grant_property',
    space,
    buyerId,
  })
}

function cancelAuction(state) {
  log(state, `No one bids. ${SPACES[state.pending.space].name} stays in the vault.`)
  finishMove(state)
}

function doJail(state, player, action) {
  if (state.phase !== 'jail') return 'You are not in Azkaban'
  if (current(state).id !== player.id) return 'It is not your turn'
  if (action.choice === 'pay') {
    charge(state, player.id, JAIL_FINE, null, 'the Azkaban fine', { type: 'unjail', playerId: player.id })
    return null
  }
  if (action.choice === 'card') {
    const deck = action.deck === 'chest' ? 'chest' : action.deck === 'chance' ? 'chance' : null
    if (!deck) return 'Choose which pardon to use'
    const idx = player.jailCards.indexOf(deck)
    if (idx < 0) return 'You do not have that pardon'
    player.jailCards.splice(idx, 1)
    returnJailCard(state, deck)
    player.jailed = false
    player.jailTurns = 0
    state.phase = 'pre_roll'
    state.pending = null
    log(state, `${player.name} uses a Get Out of Azkaban pardon.`)
    return null
  }
  if (action.choice === 'roll') return jailRoll(state, player)
  return 'Choose how to leave Azkaban'
}

function jailRoll(state, player) {
  const [d1, d2] = rollPair(state, 'jail')
  awardDoubleOnes(state, player, d1, d2)
  if (d1 === d2) {
    player.jailed = false
    player.jailTurns = 0
    player.doubles = 0
    state.extraRoll = false
    log(state, `${player.name} rolls doubles ${d1} + ${d2} and slips out of Azkaban.`)
    moveForward(state, player, d1 + d2)
    return null
  }
  player.jailTurns += 1
  if (player.jailTurns >= 3) {
    const steps = d1 + d2
    log(state, `No doubles on the third night (${d1} + ${d2}). ${player.name} must pay ${JAIL_FINE} Galleons and leave.`)
    charge(state, player.id, JAIL_FINE, null, 'the Azkaban fine', {
      type: 'forced_jail_move',
      playerId: player.id,
      steps,
    })
    return null
  }
  log(state, `No doubles (${d1} + ${d2}). ${player.name} stays in Azkaban (${player.jailTurns}/3).`)
  endTurn(state)
  return null
}

function doTax(state, player, choice) {
  if (state.phase !== 'tax') return 'No levy to pay'
  if (current(state).id !== player.id) return 'Not your decision'
  const worth = totalWorth(state, player)
  let amount
  let reason
  if (choice === 'flat') {
    amount = INCOME_FLAT
    reason = 'the Ministry levy'
  } else if (choice === 'percent') {
    amount = Math.round(worth * 0.1)
    reason = `the Ministry levy (10% of ${worth})`
  } else return 'Choose a levy'
  charge(state, player.id, amount, null, reason, { type: 'finish_move', toPot: true })
  return null
}

function charge(state, debtorId, amount, creditorId, reason, resume) {
  if (amount <= 0) {
    resumeApply(state, resume)
    return
  }
  const debtor = getPlayer(state, debtorId)
  if (!debtor || debtor.bankrupt) {
    resumeApply(state, resume)
    return
  }
  const creditor = creditorId ? getPlayer(state, creditorId) : null
  const paidToCreditor = Boolean(creditor && !creditor.bankrupt)
  const toPot = Boolean(resume?.toPot) && !paidToCreditor
  const who = paidToCreditor ? ` to ${creditor.name}` : toPot ? ' into the middle pot' : ''
  if (debtor.money >= amount) {
    debtor.money -= amount
    if (paidToCreditor) creditor.money += amount
    else if (toPot) state.pot += amount
    log(state, `${debtor.name} pays ${amount} Galleons${who} for ${reason}.`)
    resumeApply(state, resume)
    return
  }
  state.phase = 'debt'
  state.pending = {
    kind: 'debt',
    debtorId,
    creditorId: paidToCreditor ? creditorId : null,
    amount,
    reason,
    toPot,
    resume,
  }
  const owedTo = paidToCreditor ? ` to ${creditor.name}` : ''
  log(state, `${debtor.name} owes ${amount} Galleons${owedTo} for ${reason}, and must raise it or go bankrupt.`)
}

function payDebt(state, player) {
  if (state.phase !== 'debt') return 'You owe nothing'
  const debt = state.pending
  if (debt.debtorId !== player.id) return 'This debt is not yours'
  if (player.money < debt.amount) return 'You still cannot pay'
  const resume = debt.resume
  const toPot = Boolean(debt.toPot) && !debt.creditorId
  player.money -= debt.amount
  if (debt.creditorId) {
    const creditor = getPlayer(state, debt.creditorId)
    if (creditor && !creditor.bankrupt) creditor.money += debt.amount
  } else if (toPot) state.pot += debt.amount
  const creditor = debt.creditorId ? getPlayer(state, debt.creditorId) : null
  const who = creditor ? ` to ${creditor.name}` : toPot ? ' into the middle pot' : ''
  log(state, `${player.name} pays ${debt.amount} Galleons${who}.`)
  state.pending = null
  resumeApply(state, resume)
  return null
}

function doBankrupt(state, player) {
  if (state.phase !== 'debt' || state.pending.debtorId !== player.id) return 'You are not facing a debt'
  eliminate(state, player, state.pending.creditorId, state.pending)
  return null
}

function doResign(state, player) {
  if (state.trade) return 'Finish the trade first'
  if (state.phase === 'auction') return 'Finish the auction first'
  if (state.phase === 'debt' && state.pending.debtorId !== player.id) return 'Wait for the debt to be settled'
  if (state.phase === 'debt' && state.pending.debtorId === player.id) {
    eliminate(state, player, state.pending.creditorId, state.pending)
    return null
  }
  eliminate(state, player, null, null)
  return null
}

function liquidateBuildings(state, player) {
  let refund = 0
  for (const [idx, own] of Object.entries(state.ownership)) {
    if (own.ownerId !== player.id || own.level <= 0) continue
    const space = SPACES[idx]
    refund += Math.floor((own.level * space.house) / 2)
    if (own.level === 5) state.bankHotels += 1
    else state.bankHouses += own.level
    own.level = 0
  }
  player.money += refund
}

function eliminate(state, player, creditorId, debt) {
  if (player.bankrupt) return
  liquidateBuildings(state, player)
  const creditor = creditorId ? getPlayer(state, creditorId) : null
  if (creditor && !creditor.bankrupt) {
    creditor.money += player.money
    player.money = 0
    for (const card of player.jailCards) creditor.jailCards.push(card)
    player.jailCards = []
    const mortgaged = []
    for (const [idx, own] of Object.entries(state.ownership)) {
      if (own.ownerId !== player.id) continue
      own.ownerId = creditor.id
      if (own.mortgaged) mortgaged.push(Number(idx))
    }
    player.bankrupt = true
    player.jailed = false
    log(state, `${player.name} is ruined. ${creditor.name} receives the estate.`)
    if (checkWinner(state)) return
    const after = resumeAfterElimination(debt)
    if (mortgaged.length) {
      const payments = mortgaged.map((space) => ({
        debtorId: creditor.id,
        creditorId: null,
        amount: interestOn(SPACES[space].mortgage),
        reason: `interest on ${SPACES[space].name}`,
      }))
      startPayments(state, payments, after)
    } else {
      resumeApply(state, after)
    }
    return
  }

  player.money = 0
  for (const card of [...player.jailCards]) returnJailCard(state, card)
  player.jailCards = []
  for (const own of Object.values(state.ownership)) {
    if (own.ownerId !== player.id) continue
    own.ownerId = null
    own.mortgaged = false
    own.level = 0
  }
  player.bankrupt = true
  player.jailed = false
  log(state, `${player.name} is ruined. The deeds return to the vault.`)
  if (checkWinner(state)) return
  resumeApply(state, resumeAfterElimination(debt))
}

function resumeAfterElimination(debt) {
  const resume = debt && debt.resume
  if (!resume) return { type: 'ensure_turn' }
  if (resume.type === 'queue' || resume.type === 'restore') return resume
  return { type: 'ensure_turn' }
}

function returnJailCard(state, deckName) {
  const list = deckName === 'chance' ? CHANCE : CHEST
  const card = list.find((c) => c.effect.type === 'jailcard')
  const key = deckName === 'chance' ? 'chanceDeck' : 'chestDeck'
  state[key].push({ ...card, effect: { ...card.effect } })
}

function checkWinner(state) {
  const alive = living(state)
  if (alive.length > 1) return false
  state.winnerId = alive[0] ? alive[0].id : null
  state.phase = 'game_over'
  state.pending = null
  state.trade = null
  state.extraRoll = false
  if (alive[0]) log(state, `${alive[0].name} holds the last wand standing. The wizarding world is theirs.`)
  else log(state, 'Everyone is ruined. The vault stands empty.')
  return true
}

function resumeApply(state, resume) {
  if (!resume) return
  if (state.winnerId || state.phase === 'game_over') {
    state.phase = 'game_over'
    state.pending = null
    state.trade = null
    state.extraRoll = false
    return
  }
  switch (resume.type) {
    case 'finish_move':
      finishMove(state)
      return
    case 'end_turn':
      endTurn(state)
      return
    case 'unjail': {
      const p = getPlayer(state, resume.playerId)
      if (p && !p.bankrupt) {
        p.jailed = false
        p.jailTurns = 0
        state.phase = 'pre_roll'
        state.pending = null
        state.extraRoll = false
        log(state, `${p.name} paid the fine and may roll.`)
      }
      return
    }
    case 'forced_jail_move': {
      const p = getPlayer(state, resume.playerId)
      if (!p || p.bankrupt) {
        ensureTurn(state)
        return
      }
      p.jailed = false
      p.jailTurns = 0
      p.doubles = 0
      state.extraRoll = false
      moveForward(state, p, resume.steps)
      return
    }
    case 'grant_property': {
      const own = state.ownership[resume.space]
      const buyer = getPlayer(state, resume.buyerId)
      if (!buyer || buyer.bankrupt) {
        ensureTurn(state)
        return
      }
      own.ownerId = buyer.id
      own.mortgaged = false
      own.level = 0
      log(state, `${buyer.name} takes the deed to ${SPACES[resume.space].name}.`)
      finishMove(state)
      return
    }
    case 'queue':
      runQueue(state, resume.payments, resume.index, resume.after)
      return
    case 'restore':
      state.phase = resume.phase
      state.pending = resume.pending ? structuredClone(resume.pending) : null
      return
    case 'ensure_turn':
      ensureTurn(state)
      return
    default:
      throw new Error(`bad resume ${resume.type}`)
  }
}

function runQueue(state, payments, index, after) {
  while (index < payments.length) {
    const debtor = getPlayer(state, payments[index].debtorId)
    if (debtor && !debtor.bankrupt) break
    index += 1
  }
  if (index >= payments.length) {
    resumeApply(state, after)
    return
  }
  const p = payments[index]
  charge(state, p.debtorId, p.amount, p.creditorId, p.reason, {
    type: 'queue',
    payments,
    index: index + 1,
    after,
  })
}

function startPayments(state, payments, after) {
  if (!payments.length) {
    resumeApply(state, after)
    return
  }
  runQueue(state, payments, 0, after)
}

function ensureTurn(state) {
  if (state.winnerId || state.phase === 'game_over') {
    state.phase = 'game_over'
    state.pending = null
    state.trade = null
    return
  }
  if (state.players[state.current].bankrupt) {
    endTurn(state)
    return
  }
  const idle = ['pre_roll', 'post_roll', 'jail']
  if (!idle.includes(state.phase) && !state.pending) {
    const p = current(state)
    state.phase = p.jailed ? 'jail' : state.extraRoll ? 'pre_roll' : 'post_roll'
  }
}

function canManage(state, playerId) {
  if (state.trade || state.phase === 'game_over') return false
  const player = getPlayer(state, playerId)
  if (!player || player.bankrupt) return false
  if (state.phase === 'debt') return state.pending.debtorId === playerId
  if (state.phase === 'auction') return true
  return current(state).id === playerId
}

function canBuild(state, playerId) {
  if (!canManage(state, playerId)) return false
  if (state.phase === 'debt' || state.phase === 'auction') return false
  return current(state).id === playerId
}

function canPropose(state, playerId) {
  if (state.trade || state.phase === 'game_over') return false
  const player = getPlayer(state, playerId)
  if (!player || player.bankrupt) return false
  if (state.phase === 'auction') return true
  if (state.phase === 'debt') return state.pending.debtorId === playerId
  return current(state).id === playerId
}

function reasonCantBuild(state, player, spaceIdx) {
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  if (!space || space.kind !== 'property') return 'Not a street'
  if (!own || own.ownerId !== player.id) return 'You do not own that'
  if (!hasColorSet(state, player.id, space.group)) return 'You need the full color set'
  if (groupMortgaged(state, space.group)) return 'Unmortgage this color set first'
  if (own.level >= 5) return 'That deed already has a hotel'
  const min = Math.min(...GROUPS[space.group].map((i) => state.ownership[i].level))
  if (own.level !== min) return 'Build evenly across the color set'
  if (player.money < space.house) return 'Not enough Galleons'
  if (own.level < 4) {
    if (state.bankHouses < 1) return 'The bank has no houses left'
  } else if (state.bankHotels < 1) return 'The bank has no hotels left'
  return null
}

function buildOne(state, player, spaceIdx) {
  const err = reasonCantBuild(state, player, spaceIdx)
  if (err) return err
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  player.money -= space.house
  if (own.level < 4) {
    state.bankHouses -= 1
    own.level += 1
  } else {
    state.bankHouses += 4
    state.bankHotels -= 1
    own.level = 5
  }
  return null
}

function reasonCantSell(state, player, spaceIdx) {
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  if (!space || space.kind !== 'property') return 'Not a street'
  if (!own || own.ownerId !== player.id) return 'You do not own that'
  if (own.level <= 0) return 'No buildings there'
  const max = Math.max(...GROUPS[space.group].map((i) => state.ownership[i].level))
  if (own.level < max) return 'Sell evenly across the color set'
  if (own.level === 5 && state.bankHouses < 4) return 'The bank cannot break this hotel — it needs 4 houses'
  return null
}

function sellOne(state, player, spaceIdx) {
  const err = reasonCantSell(state, player, spaceIdx)
  if (err) return err
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  player.money += Math.floor(space.house / 2)
  if (own.level === 5) {
    state.bankHotels += 1
    state.bankHouses -= 4
    own.level = 4
  } else {
    state.bankHouses += 1
    own.level -= 1
  }
  return null
}

function doDevelop(state, player, action) {
  const sell = Array.isArray(action.sell) ? action.sell : []
  const build = Array.isArray(action.build) ? action.build : []
  if (sell.length + build.length === 0) return 'Nothing to build'
  if (sell.length > 40 || build.length > 40) return 'Too many buildings'
  if (!canManage(state, player.id)) return 'You cannot manage buildings now'
  if (build.length && !canBuild(state, player.id)) return 'You cannot build now'
  for (const space of sell) {
    const err = sellOne(state, player, space)
    if (err) return err
  }
  for (const space of build) {
    const err = buildOne(state, player, space)
    if (err) return err
  }
  if (build.length && sell.length) log(state, `${player.name} rebuilds (${sell.length} sold, ${build.length} raised).`)
  else if (build.length) log(state, `${player.name} builds ${build.length === 1 ? 'a house' : `${build.length} houses`}.`)
  else log(state, `${player.name} sells buildings back to the bank.`)
  return null
}

function reasonCantMortgage(state, player, spaceIdx) {
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  if (!space || !isOwnable(space)) return 'That cannot be mortgaged'
  if (!own || own.ownerId !== player.id) return 'You do not own that'
  if (own.mortgaged) return 'It is already mortgaged'
  if (space.kind === 'property' && GROUPS[space.group].some((i) => state.ownership[i].level > 0)) {
    return 'Sell every house on this color set before mortgaging'
  }
  return null
}

function doMortgage(state, player, spaceIdx) {
  if (!canManage(state, player.id)) return 'You cannot mortgage now'
  const err = reasonCantMortgage(state, player, spaceIdx)
  if (err) return err
  const space = SPACES[spaceIdx]
  state.ownership[spaceIdx].mortgaged = true
  player.money += space.mortgage
  log(state, `${player.name} mortgages ${space.name} for ${space.mortgage} Galleons.`)
  return null
}

function reasonCantUnmortgage(state, player, spaceIdx) {
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  if (!space || !own || own.ownerId !== player.id) return 'You do not own that'
  if (!own.mortgaged) return 'It is not mortgaged'
  if (state.phase === 'debt') return 'Pay your debt before lifting a mortgage'
  const cost = space.mortgage + interestOn(space.mortgage)
  if (player.money < cost) return `You need ${cost} Galleons to lift the mortgage`
  return null
}

function doUnmortgage(state, player, spaceIdx) {
  if (!canManage(state, player.id)) return 'You cannot unmortgage now'
  const err = reasonCantUnmortgage(state, player, spaceIdx)
  if (err) return err
  const space = SPACES[spaceIdx]
  const cost = space.mortgage + interestOn(space.mortgage)
  player.money -= cost
  state.ownership[spaceIdx].mortgaged = false
  log(state, `${player.name} lifts the mortgage on ${space.name} for ${cost} Galleons.`)
  return null
}

function uniqueSpaces(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const raw of list) {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < 0 || n > 39 || out.includes(n)) continue
    out.push(n)
  }
  return out
}

function cleanCards(raw) {
  const chance = Math.max(0, Math.floor(Number(raw?.chance) || 0))
  const chest = Math.max(0, Math.floor(Number(raw?.chest) || 0))
  return { chance, chest }
}

function cardCount(player, deck) {
  return player.jailCards.filter((c) => c === deck).length
}

function moveCards(from, to, counts) {
  for (const deck of ['chance', 'chest']) {
    for (let i = 0; i < counts[deck]; i++) {
      const idx = from.jailCards.indexOf(deck)
      if (idx < 0) return false
      from.jailCards.splice(idx, 1)
      to.jailCards.push(deck)
    }
  }
  return true
}

function reasonCantTradeSpace(state, ownerId, spaceIdx) {
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  if (!space || !isOwnable(space) || !own || own.ownerId !== ownerId) return 'That deed is not yours to trade'
  if (space.kind === 'property' && GROUPS[space.group].some((i) => state.ownership[i].level > 0)) {
    return 'Sell the houses on that color set before trading a deed'
  }
  return null
}

function tradePropose(state, player, action) {
  if (!canPropose(state, player.id)) return 'You cannot trade now'
  const to = getPlayer(state, action.to)
  if (!to || to.bankrupt || to.id === player.id) return 'Choose another player'
  const giveMoney = Math.floor(Number(action.giveMoney) || 0)
  const getMoney = Math.floor(Number(action.getMoney) || 0)
  if (giveMoney < 0 || getMoney < 0 || giveMoney > 1000000 || getMoney > 1000000) return 'Bad amount'
  if (giveMoney > player.money) return 'You do not have that many Galleons'
  if (getMoney > to.money) return 'They do not have that many Galleons'
  const giveSpaces = uniqueSpaces(action.giveSpaces)
  const getSpaces = uniqueSpaces(action.getSpaces)
  if (giveSpaces.some((s) => getSpaces.includes(s))) return 'The same deed is on both sides'
  for (const s of giveSpaces) {
    const err = reasonCantTradeSpace(state, player.id, s)
    if (err) return err
  }
  for (const s of getSpaces) {
    const err = reasonCantTradeSpace(state, to.id, s)
    if (err) return err
  }
  const giveCards = cleanCards(action.giveCards)
  const getCards = cleanCards(action.getCards)
  if (
    giveCards.chance + giveCards.chest + getCards.chance + getCards.chest + giveMoney + getMoney + giveSpaces.length + getSpaces.length ===
    0
  ) {
    return 'Offer something'
  }
  if (cardCount(player, 'chance') < giveCards.chance || cardCount(player, 'chest') < giveCards.chest) {
    return 'You do not have those pardons'
  }
  if (cardCount(to, 'chance') < getCards.chance || cardCount(to, 'chest') < getCards.chest) {
    return 'They do not have those pardons'
  }
  if (state.phase === 'debt') {
    const mortgaged = [...giveSpaces, ...getSpaces].some((s) => state.ownership[s].mortgaged)
    if (mortgaged) return 'Settle the debt before a mortgaged deed changes hands'
  }
  state.trade = {
    fromId: player.id,
    toId: to.id,
    giveMoney,
    getMoney,
    giveSpaces,
    getSpaces,
    giveCards,
    getCards,
  }
  log(state, `${player.name} offers a trade to ${to.name}.`)
  return null
}

function tradeAccept(state, player) {
  const trade = state.trade
  if (!trade || trade.toId !== player.id) return 'No offer is waiting for you'
  const from = getPlayer(state, trade.fromId)
  const to = player
  if (!from || from.bankrupt) return 'That player is out'
  if (trade.giveMoney > from.money || trade.getMoney > to.money) return 'Someone no longer has the Galleons'
  for (const s of trade.giveSpaces) {
    const err = reasonCantTradeSpace(state, from.id, s)
    if (err) return err
  }
  for (const s of trade.getSpaces) {
    const err = reasonCantTradeSpace(state, to.id, s)
    if (err) return err
  }
  if (cardCount(from, 'chance') < trade.giveCards.chance || cardCount(from, 'chest') < trade.giveCards.chest) {
    return 'The pardon is gone'
  }
  if (cardCount(to, 'chance') < trade.getCards.chance || cardCount(to, 'chest') < trade.getCards.chest) {
    return 'The pardon is gone'
  }
  from.money = from.money - trade.giveMoney + trade.getMoney
  to.money = to.money - trade.getMoney + trade.giveMoney
  for (const s of trade.giveSpaces) state.ownership[s].ownerId = to.id
  for (const s of trade.getSpaces) state.ownership[s].ownerId = from.id
  if (!moveCards(from, to, trade.giveCards) || !moveCards(to, from, trade.getCards)) return 'The pardon is gone'
  const phase = state.phase
  const pending = state.pending ? structuredClone(state.pending) : null
  const fees = []
  for (const s of trade.giveSpaces) {
    if (state.ownership[s].mortgaged) {
      fees.push({
        debtorId: to.id,
        creditorId: null,
        amount: interestOn(SPACES[s].mortgage),
        reason: `interest on ${SPACES[s].name}`,
      })
    }
  }
  for (const s of trade.getSpaces) {
    if (state.ownership[s].mortgaged) {
      fees.push({
        debtorId: from.id,
        creditorId: null,
        amount: interestOn(SPACES[s].mortgage),
        reason: `interest on ${SPACES[s].name}`,
      })
    }
  }
  state.trade = null
  log(state, `${to.name} accepts the trade.`)
  if (fees.length) startPayments(state, fees, { type: 'restore', phase, pending })
  return null
}

function tradeDecline(state, player) {
  if (!state.trade || state.trade.toId !== player.id) return 'No offer is waiting for you'
  log(state, `${player.name} declines the trade.`)
  state.trade = null
  return null
}

function tradeCancel(state, player) {
  if (!state.trade || state.trade.fromId !== player.id) return 'You have no offer to cancel'
  log(state, `${player.name} withdraws the trade.`)
  state.trade = null
  return null
}

function jailCardCounts(player) {
  return { chance: cardCount(player, 'chance'), chest: cardCount(player, 'chest') }
}

export function legal(state, playerId) {
  const player = getPlayer(state, playerId)
  const none = emptyLegal()
  if (!player || player.bankrupt || state.phase === 'game_over') return none
  const blocked = !!state.trade
  const isCurrent = current(state).id === playerId
  const buildable = []
  const sellable = []
  const mortgageable = []
  const unmortgageable = []
  if (canBuild(state, playerId)) {
    for (const space of SPACES) {
      if (space.kind === 'property' && !reasonCantBuild(state, player, space.index)) buildable.push(space.index)
    }
  }
  if (canManage(state, playerId)) {
    for (const space of SPACES) {
      if (!isOwnable(space)) continue
      if (!reasonCantSell(state, player, space.index)) sellable.push(space.index)
      if (!reasonCantMortgage(state, player, space.index)) mortgageable.push(space.index)
      if (!reasonCantUnmortgage(state, player, space.index)) unmortgageable.push(space.index)
    }
  }
  const cards = jailCardCounts(player)
  let actorId = current(state).id
  if (state.phase === 'debt') actorId = state.pending.debtorId
  else if (state.phase === 'auction') actorId = auctionActorId(state.pending)
  else if (state.trade) actorId = state.trade.toId

  return {
    roll: state.phase === 'pre_roll' && isCurrent && !blocked,
    endTurn: state.phase === 'post_roll' && isCurrent && !state.extraRoll && !blocked,
    buy: state.phase === 'buy' && isCurrent && !blocked && player.money >= SPACES[state.pending.space].price,
    decline: state.phase === 'buy' && isCurrent && !blocked,
    payDebt: state.phase === 'debt' && state.pending.debtorId === playerId && player.money >= state.pending.amount && !blocked,
    bankrupt: state.phase === 'debt' && state.pending.debtorId === playerId && !blocked,
    resign: !blocked && state.phase !== 'auction' && !(state.phase === 'debt' && state.pending.debtorId !== playerId),
    auctionBid: state.phase === 'auction' && auctionActorId(state.pending) === playerId && !blocked,
    auctionPass:
      state.phase === 'auction' &&
      auctionActorId(state.pending) === playerId &&
      state.pending.highBidderId !== playerId &&
      !blocked,
    jailPay: state.phase === 'jail' && isCurrent && !blocked,
    jailRoll: state.phase === 'jail' && isCurrent && !blocked,
    jailCard: state.phase === 'jail' && isCurrent && !blocked && player.jailCards.length > 0,
    jailCards: cards,
    taxFlat: state.phase === 'tax' && isCurrent && !blocked,
    taxPercent: state.phase === 'tax' && isCurrent && !blocked,
    taxFlatAmount: state.phase === 'tax' ? INCOME_FLAT : null,
    taxPercentAmount: state.phase === 'tax' ? Math.round(totalWorth(state, player) * 0.1) : null,
    build: buildable.length > 0,
    sell: sellable.length > 0,
    manage: canManage(state, playerId) && !blocked,
    trade: canPropose(state, playerId),
    youAreRecipient: !!state.trade && state.trade.toId === playerId,
    youAreProposer: !!state.trade && state.trade.fromId === playerId,
    minBid: state.phase === 'auction' ? Math.max(1, state.pending.highBid + 1) : null,
    actorId,
    buildable,
    sellable,
    mortgageable,
    unmortgageable,
  }
}

function emptyLegal() {
  return {
    roll: false,
    endTurn: false,
    buy: false,
    decline: false,
    payDebt: false,
    bankrupt: false,
    resign: false,
    auctionBid: false,
    auctionPass: false,
    jailPay: false,
    jailRoll: false,
    jailCard: false,
    jailCards: { chance: 0, chest: 0 },
    taxFlat: false,
    taxPercent: false,
    taxFlatAmount: null,
    taxPercentAmount: null,
    build: false,
    sell: false,
    manage: false,
    trade: false,
    youAreRecipient: false,
    youAreProposer: false,
    minBid: null,
    actorId: null,
    buildable: [],
    sellable: [],
    mortgageable: [],
    unmortgageable: [],
  }
}

export function toPublicState(state) {
  const copy = structuredClone(state)
  delete copy.rng
  delete copy.diceQueue
  copy.chanceLeft = copy.chanceDeck.length
  copy.chestLeft = copy.chestDeck.length
  delete copy.chanceDeck
  delete copy.chestDeck
  if (!Number.isInteger(copy.pot) || copy.pot < 0) copy.pot = 0
  if (copy.pending && copy.pending.resume) delete copy.pending.resume
  return copy
}

export function audit(state) {
  let houses = state.bankHouses
  let hotels = state.bankHotels
  const livingIds = new Set(living(state).map((p) => p.id))
  for (const [idx, own] of Object.entries(state.ownership)) {
    if (own.level === 5) hotels += 1
    else houses += own.level
    if (own.level < 0 || own.level > 5) throw new Error(`bad level ${idx}`)
    if (own.ownerId && !livingIds.has(own.ownerId)) throw new Error('dead owner')
    const space = SPACES[idx]
    if (!isOwnable(space)) throw new Error('ownership on empty space')
  }
  if (houses !== MAX_HOUSES) throw new Error(`houses ${houses}`)
  if (hotels !== MAX_HOTELS) throw new Error(`hotels ${hotels}`)
  if (state.bankHouses < 0 || state.bankHotels < 0) throw new Error('negative bank')
  if (!Number.isInteger(state.pot) || state.pot < 0) throw new Error('pot')
  for (const p of state.players) {
    if (p.money < 0 || !Number.isInteger(p.money)) throw new Error(`money ${p.name}`)
    if (p.position < 0 || p.position > 39) throw new Error('position')
    if (p.jailed && p.position !== 10) throw new Error('jail position')
    if (p.bankrupt && (p.money !== 0 || p.jailCards.length)) throw new Error('bankrupt leftovers')
  }
  for (const deck of ['chance', 'chest']) {
    const key = deck === 'chance' ? 'chanceDeck' : 'chestDeck'
    const inDeck = state[key].filter((c) => c.effect.type === 'jailcard').length
    const held = state.players.reduce((n, p) => n + p.jailCards.filter((c) => c === deck).length, 0)
    if (inDeck + held !== 1) throw new Error(`jail cards ${deck}`)
  }
  if (['pre_roll', 'post_roll', 'jail', 'game_over'].includes(state.phase) && state.pending) {
    throw new Error(`pending during ${state.phase}`)
  }
  if (state.phase === 'debt' && state.pending?.kind !== 'debt') throw new Error('debt phase')
  if (state.phase === 'buy' && state.pending?.kind !== 'buy') throw new Error('buy phase')
  if (state.phase === 'tax' && state.pending?.kind !== 'tax') throw new Error('tax phase')
  if (state.phase === 'auction') {
    const a = state.pending
    if (!a || a.kind !== 'auction') throw new Error('auction phase')
    if (a.order[a.index] == null || a.passed[a.order[a.index]]) throw new Error('auction actor')
    const contenders = a.order.filter((id) => !a.passed[id] && id !== a.highBidderId)
    if (contenders.length === 0) throw new Error('auction should have resolved')
  }
  if (state.current < 0 || state.current >= state.players.length) throw new Error('current')
}
