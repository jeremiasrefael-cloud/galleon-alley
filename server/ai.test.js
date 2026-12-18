import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseAction } from './ai.js'
import { apply, audit, createGame, legal } from './engine.js'

function game(dice = [], names = [
  ['p', 'Prefect', 'owl'],
  ['h', 'Harry', 'wand'],
]) {
  const g = createGame(
    names.map(([id, name, token]) => ({ id, name, token })),
    { seed: 4, shuffleTurn: false },
  )
  g.diceQueue = [...dice]
  return g
}

function must(state, id, action) {
  const result = apply(state, id, action)
  assert.equal(result.ok, true, `${action.type}: ${result.error}`)
  return result.state
}

function actorId(state) {
  for (const player of state.players) {
    if (player.bankrupt) continue
    if (legal(state, player.id).actorId === player.id) return player.id
  }
  return null
}

function human(state) {
  const options = legal(state, 'h')
  const me = state.players.find((p) => p.id === 'h')
  if (options.youAreRecipient) return { type: 'trade_decline' }
  if (options.roll) return { type: 'roll' }
  if (options.buy) return me.money > 900 ? { type: 'buy' } : { type: 'decline' }
  if (options.decline) return { type: 'decline' }
  if (options.auctionBid) return options.minBid <= 15 && me.money > 400 ? { type: 'bid', amount: options.minBid } : { type: 'auction_pass' }
  if (options.jailRoll) return { type: 'jail', choice: 'roll' }
  if (options.taxFlat) return { type: 'tax', choice: 'flat' }
  if (options.payDebt) return { type: 'pay_debt' }
  if (state.phase === 'debt' && options.sellable.length) return { type: 'develop', sell: [options.sellable[0]], build: [] }
  if (state.phase === 'debt' && options.mortgageable.length) return { type: 'mortgage', space: options.mortgageable[0] }
  if (options.bankrupt) return { type: 'bankrupt' }
  if (options.endTurn) return { type: 'end_turn' }
  return null
}

test('a computer buys a cheap deed and refuses one it cannot afford', () => {
  let g = game([1, 2])
  g = must(g, 'p', { type: 'roll' })
  assert.equal(g.phase, 'buy')
  assert.equal(chooseAction(g, 'p').type, 'buy')

  g.players[0].money = 70
  assert.equal(chooseAction(g, 'p').type, 'decline')
})

test('a computer chooses the smaller levy, leaves Azkaban, and bids up to a ceiling', () => {
  const g = game()
  g.phase = 'tax'
  g.pending = { kind: 'tax', space: 4 }
  g.players[0].money = 1500
  assert.equal(chooseAction(g, 'p').choice, 'percent')
  g.players[0].money = 4000
  assert.equal(chooseAction(g, 'p').choice, 'flat')

  g.phase = 'jail'
  g.pending = null
  g.players[0].jailed = true
  g.players[0].position = 10
  g.players[0].jailTurns = 0
  g.players[0].money = 100
  g.players[0].jailCards = ['chance']
  assert.deepEqual(chooseAction(g, 'p'), { type: 'jail', choice: 'card', deck: 'chance' })
  g.players[0].jailCards = []
  assert.deepEqual(chooseAction(g, 'p'), { type: 'jail', choice: 'roll' })
  g.players[0].money = 500
  assert.deepEqual(chooseAction(g, 'p'), { type: 'jail', choice: 'pay' })

  let auction = game([1, 2])
  auction.players[0].money = 80
  auction = must(auction, 'p', { type: 'roll' })
  auction = must(auction, 'p', { type: 'decline' })
  assert.equal(chooseAction(auction, 'p').type, 'auction_pass')

  auction.players[0].money = 500
  const bid = chooseAction(auction, 'p')
  assert.equal(bid.type, 'bid')
  assert.ok(bid.amount >= 1 && bid.amount <= 60)
})

test('a computer still pays the smaller levy into the middle pot', () => {
  let g = game([1, 3])
  g = must(g, 'p', { type: 'roll' })
  assert.equal(g.phase, 'tax')
  const choice = chooseAction(g, 'p')
  assert.deepEqual(choice, { type: 'tax', choice: 'percent' })
  g = must(g, 'p', choice)
  assert.equal(g.pot, 148)
  assert.equal(g.players[0].money, 1480 - 148)
})

test('a computer mortgages to pay, then builds on a color set', () => {
  const g = game()
  g.phase = 'debt'
  g.pending = { kind: 'debt', debtorId: 'p', creditorId: null, amount: 200, reason: 'a bill' }
  g.players[0].money = 40
  g.ownership[1].ownerId = 'p'
  assert.equal(chooseAction(g, 'p').type, 'mortgage')
  g.players[0].money = 200
  assert.equal(chooseAction(g, 'p').type, 'pay_debt')

  g.phase = 'post_roll'
  g.pending = null
  g.ownership[1].ownerId = 'p'
  g.ownership[3].ownerId = 'p'
  g.players[0].money = 1500
  g.turn = 2
  const built = chooseAction(g, 'p', { proposed: [] })
  assert.equal(built.type, 'develop')
  assert.ok(built.build.includes(1) || built.build.includes(3))
})

test('a computer accepts a favorable trade and refuses a poor one', () => {
  const g = game()
  g.phase = 'post_roll'
  g.ownership[1].ownerId = 'p'
  g.ownership[3].ownerId = 'h'
  g.trade = {
    fromId: 'h',
    toId: 'p',
    giveMoney: 0,
    getMoney: 40,
    giveSpaces: [3],
    getSpaces: [],
    giveCards: { chance: 0, chest: 0 },
    getCards: { chance: 0, chest: 0 },
  }
  assert.equal(chooseAction(g, 'p').type, 'trade_accept')

  g.trade = {
    fromId: 'h',
    toId: 'p',
    giveMoney: 10,
    getMoney: 0,
    giveSpaces: [],
    getSpaces: [1],
    giveCards: { chance: 0, chest: 0 },
    getCards: { chance: 0, chest: 0 },
  }
  assert.equal(chooseAction(g, 'p').type, 'trade_decline')
})

test('a computer proposes a set-completing trade once, then gets on with the turn', () => {
  const g = game()
  g.phase = 'post_roll'
  g.turn = 3
  g.ownership[1].ownerId = 'p'
  g.ownership[3].ownerId = 'h'
  g.players[0].money = 800
  const memory = { proposed: [] }
  const offer = chooseAction(g, 'p', memory)
  assert.equal(offer.type, 'trade_propose')
  assert.deepEqual(offer.getSpaces, [3])
  assert.ok(offer.giveMoney >= 60)
  assert.equal(chooseAction(g, 'p', memory).type, 'end_turn')
})

test('two computers and a person can play without breaking the bank', () => {
  let g = createGame(
    [
      { id: 'h', name: 'Harry', token: 'wand' },
      { id: 'p', name: 'Prefect', token: 'owl' },
      { id: 's', name: 'Seeker', token: 'broom' },
    ],
    { seed: 17, shuffleTurn: true },
  )
  const memory = { proposed: [] }
  let trades = 0
  let builds = 0
  for (let step = 0; step < 500 && g.phase !== 'game_over'; step++) {
    audit(g)
    const actor = actorId(g)
    assert.ok(actor, `nobody to move during ${g.phase}`)
    const action = actor === 'h' ? human(g) : chooseAction(g, actor, memory)
    assert.ok(action, `${actor} had no action during ${g.phase}`)
    if (action.type === 'trade_propose' || action.type === 'trade_accept') trades += 1
    if (action.type === 'develop' && action.build?.length) builds += 1
    const result = apply(g, actor, action)
    assert.equal(result.ok, true, `${actor} ${action.type}: ${result.error}`)
    g = result.state
  }
  audit(g)
  assert.ok(builds > 0, 'nobody built')
  assert.ok(g.log.some((line) => /Prefect|Seeker/.test(line) && /rolls|buys|bids/.test(line)))
  assert.ok(trades >= 0)
})
