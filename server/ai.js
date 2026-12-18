import { GROUPS, SPACES, interestOn } from '../shared/board.js'
import { legal } from './engine.js'

const COLOR_GROUPS = ['brown', 'lightblue', 'pink', 'orange', 'red', 'yellow', 'green', 'blue']
const CASH_RESERVE = 200

function playerOf(state, playerId) {
  return state.players.find((p) => p.id === playerId) || null
}

function ownedCount(state, playerId, group) {
  return GROUPS[group].filter((i) => state.ownership[i]?.ownerId === playerId).length
}

/** What this deed is worth to someone who might buy it. */
function buyValue(state, playerId, spaceIdx) {
  const space = SPACES[spaceIdx]
  if (space.kind === 'railroad') return 200 + ownedCount(state, playerId, 'rail') * 80
  if (space.kind === 'utility') return ownedCount(state, playerId, 'util') ? 220 : 140
  if (space.kind !== 'property') return 0
  const mine = ownedCount(state, playerId, space.group)
  const need = GROUPS[space.group].length - 1
  if (mine === need) return Math.round(space.price * 1.85)
  if (mine > 0) return Math.round(space.price * 1.15)
  return space.price
}

/** What it costs us, in strategy terms, to give a deed away. */
function holdValue(state, playerId, spaceIdx) {
  const space = SPACES[spaceIdx]
  const own = state.ownership[spaceIdx]
  if (space.kind === 'railroad') return 180 + ownedCount(state, playerId, 'rail') * 70
  if (space.kind === 'utility') return 150
  if (space.kind !== 'property') return 0
  let value = space.price
  const mine = ownedCount(state, playerId, space.group)
  if (mine === GROUPS[space.group].length) value = Math.round(space.price * 2.2 + (own?.level || 0) * space.house)
  else if (mine === GROUPS[space.group].length - 1) value = Math.round(space.price * 1.5)
  if (own?.mortgaged) value = Math.min(value, space.mortgage)
  return value
}

function cardValue(cards) {
  return ((cards?.chance || 0) + (cards?.chest || 0)) * 50
}

function housesBlocked(state, spaceIdx) {
  const space = SPACES[spaceIdx]
  if (!space || space.kind !== 'property') return false
  return GROUPS[space.group].some((i) => state.ownership[i]?.level > 0)
}

function blankCards() {
  return { chance: 0, chest: 0 }
}

function worstMortgage(state, player, ids) {
  const ranked = ids.map((i) => {
    const space = SPACES[i]
    const complete = space.kind === 'property' && ownedCount(state, player.id, space.group) === GROUPS[space.group].length
    return { i, complete: complete ? 1 : 0, price: space.price }
  })
  ranked.sort((a, b) => a.complete - b.complete || a.price - b.price)
  return ranked[0]?.i
}

function raiseCash(state, player, L) {
  if (L.sellable.length) {
    const sell = [...L.sellable].sort((a, b) => SPACES[b].house - SPACES[a].house)[0]
    return { type: 'develop', sell: [sell], build: [] }
  }
  if (L.mortgageable.length) return { type: 'mortgage', space: worstMortgage(state, player, L.mortgageable) }
  return null
}

function debtAction(state, player, L) {
  if (L.payDebt) return { type: 'pay_debt' }
  return raiseCash(state, player, L) || (L.bankrupt ? { type: 'bankrupt' } : null)
}

function taxAction(L) {
  // The levy goes into the shared middle pot, so the smaller bill is still the better payment.
  if (L.taxPercentAmount != null && L.taxPercentAmount < L.taxFlatAmount) return { type: 'tax', choice: 'percent' }
  return { type: 'tax', choice: 'flat' }
}

function jailAction(player, L) {
  if (L.jailCards.chance) return { type: 'jail', choice: 'card', deck: 'chance' }
  if (L.jailCards.chest) return { type: 'jail', choice: 'card', deck: 'chest' }
  if (player.money >= 50 && (player.money >= 400 || player.jailTurns >= 2)) return { type: 'jail', choice: 'pay' }
  return { type: 'jail', choice: 'roll' }
}

function buyAction(state, player, L) {
  const space = SPACES[state.pending.space]
  const completes = space.kind === 'property' && ownedCount(state, player.id, space.group) === GROUPS[space.group].length - 1
  const after = player.money - space.price
  const worthIt = space.price <= buyValue(state, player.id, space.index)
  const comfortable = after >= (completes || space.kind === 'railroad' ? 80 : CASH_RESERVE)
  if (worthIt && after >= 0 && (comfortable || completes)) return { type: 'buy' }
  return { type: 'decline' }
}

function cashIfRaised(player, L) {
  let cash = player.money
  for (const i of L.mortgageable) cash += SPACES[i].mortgage
  for (const i of L.sellable) cash += Math.floor(SPACES[i].house / 2)
  return cash
}

function auctionAction(state, player, L) {
  const space = SPACES[state.pending.space]
  const reserve = space.price <= 200 ? 80 : CASH_RESERVE
  const value = buyValue(state, player.id, space.index)
  const ceiling = Math.min(value, Math.max(0, player.money - reserve))
  if (ceiling < L.minBid) {
    const reachable = Math.min(value, Math.max(0, cashIfRaised(player, L) - reserve))
    if (reachable >= L.minBid) return raiseCash(state, player, L)
    return { type: 'auction_pass' }
  }
  const step = Math.max(L.minBid, Math.min(ceiling, state.pending.highBid + Math.max(10, Math.round(space.price * 0.1))))
  const amount = Math.min(step, player.money)
  if (amount < L.minBid) return { type: 'auction_pass' }
  return { type: 'bid', amount }
}

function buildAction(state, player, L) {
  if (!L.buildable.length) return null
  let money = player.money
  let houses = state.bankHouses
  let hotels = state.bankHotels
  const ranked = [...L.buildable].sort((a, b) => {
    const gain = (i) => {
      const space = SPACES[i]
      const level = state.ownership[i].level
      return (space.rent[level + 1] - space.rent[level]) / space.house
    }
    return gain(b) - gain(a)
  })
  const picks = []
  for (const i of ranked) {
    const space = SPACES[i]
    const level = state.ownership[i].level
    if (money - space.house < CASH_RESERVE) continue
    if (level >= 4) {
      if (hotels < 1) continue
      hotels -= 1
    } else {
      if (houses < 1) continue
      houses -= 1
    }
    money -= space.house
    picks.push(i)
  }
  if (!picks.length) return null
  return { type: 'develop', build: picks, sell: [] }
}

function unmortgageAction(state, player, L) {
  for (const i of L.unmortgageable) {
    const space = SPACES[i]
    if (space.kind !== 'property') continue
    if (ownedCount(state, player.id, space.group) !== GROUPS[space.group].length) continue
    const cost = space.mortgage + interestOn(space.mortgage)
    if (player.money - cost >= CASH_RESERVE + space.house) return { type: 'unmortgage', space: i }
  }
  return null
}

function tradeResponse(state, player) {
  const offer = state.trade
  const spaces = [...offer.giveSpaces, ...offer.getSpaces]
  if (spaces.some((i) => housesBlocked(state, i))) return { type: 'trade_decline' }
  if (offer.getMoney > player.money) return { type: 'trade_decline' }
  const incoming = offer.giveMoney + cardValue(offer.giveCards) + offer.giveSpaces.reduce((sum, i) => sum + buyValue(state, player.id, i), 0)
  const outgoing = offer.getMoney + cardValue(offer.getCards) + offer.getSpaces.reduce((sum, i) => sum + holdValue(state, player.id, i), 0)
  return incoming + 5 >= outgoing ? { type: 'trade_accept' } : { type: 'trade_decline' }
}

function tradeProposal(state, player, memory) {
  if (state.turn % 3 !== 0) return null
  const groups = [...COLOR_GROUPS, 'rail']
  for (const group of groups) {
    const ids = GROUPS[group]
    const mine = ids.filter((i) => state.ownership[i].ownerId === player.id)
    if (mine.length !== ids.length - 1) continue
    const missing = ids.find((i) => {
      const own = state.ownership[i]
      return own.ownerId && own.ownerId !== player.id && own.level === 0 && !housesBlocked(state, i)
    })
    if (missing == null) continue
    const space = SPACES[missing]
    const ownerId = state.ownership[missing].ownerId
    const price = Math.round(space.price * 1.15)
    if (player.money - price < 150) continue
    const key = `${player.id}>${ownerId}:${missing}`
    if (memory.proposed?.includes(key)) continue
    memory.proposed = memory.proposed || []
    memory.proposed.push(key)
    return {
      type: 'trade_propose',
      to: ownerId,
      giveMoney: price,
      getMoney: 0,
      giveSpaces: [],
      getSpaces: [missing],
      giveCards: blankCards(),
      getCards: blankCards(),
    }
  }
  return null
}

/**
 * The next legal action for a computer player, or null when it should wait.
 * `memory.proposed` remembers offers so the same deal is not repeated.
 */
export function chooseAction(state, playerId, memory = {}) {
  const player = playerOf(state, playerId)
  if (!player || player.bankrupt || state.phase === 'game_over') return null
  const L = legal(state, playerId)
  if (L.youAreRecipient) return tradeResponse(state, player)
  if (L.actorId !== playerId) return null

  if (state.phase === 'debt') return debtAction(state, player, L)
  if (state.phase === 'auction') return auctionAction(state, player, L)
  if (state.phase === 'buy') return buyAction(state, player, L)
  if (state.phase === 'tax') return taxAction(L)
  if (state.phase === 'jail') return jailAction(player, L)
  if (state.phase === 'pre_roll' && L.roll) {
    return unmortgageAction(state, player, L) || buildAction(state, player, L) || { type: 'roll' }
  }
  if (state.phase === 'post_roll' && L.endTurn) {
    return buildAction(state, player, L) || unmortgageAction(state, player, L) || tradeProposal(state, player, memory) || { type: 'end_turn' }
  }
  return null
}
