import assert from 'node:assert/strict'
import test from 'node:test'
import { CHANCE, CHEST, DOUBLE_ONES, GO_LANDING, SALARY, SPACES, START_MONEY } from '../shared/board.js'
import { apply, audit, createGame, legal, toPublicState, totalWorth } from './engine.js'

function game(dice = [], names = [
  ['a', 'Harry', 'wand'],
  ['b', 'Hermione', 'owl'],
]) {
  const g = createGame(
    names.map(([id, name, token]) => ({ id, name, token })),
    { seed: 2, shuffleTurn: false },
  )
  g.diceQueue = [...dice]
  return g
}

function must(state, id, action) {
  const result = apply(state, id, action)
  assert.equal(result.ok, true, `${action.type}: ${result.error}`)
  return result.state
}

function fails(state, id, action) {
  const result = apply(state, id, action)
  assert.equal(result.ok, false)
  assert.equal(result.state, state)
  return result.error
}

function card(deck, id) {
  return (deck === 'chance' ? CHANCE : CHEST).find((c) => c.id === id)
}

function scriptDeck(state, which, ids) {
  const all = which === 'chance' ? CHANCE : CHEST
  const key = which === 'chance' ? 'chanceDeck' : 'chestDeck'
  const cards = ids.map((id) => {
    const found = all.find((c) => c.id === id)
    return { ...found, effect: { ...found.effect } }
  })
  const hasJail = cards.some((c) => c.effect.type === 'jailcard')
  if (!hasJail) {
    const jail = all.find((c) => c.effect.type === 'jailcard')
    cards.push({ ...jail, effect: { ...jail.effect } })
  }
  state[key] = cards
}

test('board has the classic 40 spaces and 16-card decks', () => {
  assert.equal(SPACES.length, 40)
  SPACES.forEach((space, index) => assert.equal(space.index, index))
  assert.equal(CHANCE.length, 16)
  assert.equal(CHEST.length, 16)
  assert.equal(SPACES.filter((s) => s.kind === 'property').length, 22)
  assert.deepEqual(
    SPACES.filter((s) => s.kind === 'railroad').map((s) => s.name),
    ['Hogwarts Express', 'Knight Bus', 'Floo Network', 'Portkey Dock'],
  )
})

test('passing Platform 9¾ pays 200, and landing on it pays 500 once', () => {
  let g = game([2, 3])
  g.players[0].position = 38
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 3)
  assert.equal(g.players[0].money, START_MONEY + SALARY)
  assert.equal(g.phase, 'buy')
  assert.equal(g.log.filter((line) => line.includes('500')).length, 0)

  g = game([3, 2])
  g.players[0].position = 35
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 0)
  assert.equal(g.players[0].money, START_MONEY + GO_LANDING)
  assert.equal(g.phase, 'post_roll')
  assert.equal(g.log.filter((line) => /passes Platform/.test(line)).length, 0)
  assert.match(g.log.at(-1), /lands on Platform 9¾ and collects 500/)

  g = game([1, 1])
  g.players[0].position = 38
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 0)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES + GO_LANDING)
  assert.equal(g.phase, 'pre_roll')
  assert.equal(g.log.filter((line) => /collects 500/.test(line)).length, 2)
  assert.equal(g.log.filter((line) => /passes Platform/.test(line)).length, 0)
})

test('buying, declining into an auction, and rent', () => {
  let g = game([1, 2])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 3)
  assert.equal(g.phase, 'buy')
  assert.equal(fails(g, 'b', { type: 'buy' }), 'Not your purchase')
  g = must(g, 'a', { type: 'buy' })
  assert.equal(g.ownership[3].ownerId, 'a')
  assert.equal(g.players[0].money, 1420)

  g = game([1, 2])
  g = must(g, 'a', { type: 'roll' })
  g = must(g, 'a', { type: 'decline' })
  assert.equal(g.phase, 'auction')
  g = must(g, 'a', { type: 'auction_pass' })
  g = must(g, 'b', { type: 'bid', amount: 50 })
  assert.equal(g.ownership[3].ownerId, 'b')
  assert.equal(g.players[1].money, 1430)
  assert.equal(g.phase, 'post_roll')
  assert.equal(g.players[g.current].id, 'a')

  g = game([1, 2])
  g.ownership[3].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, 1476)
  assert.equal(g.players[1].money, 1484)
})

test('a full color set doubles bare rent until a sister deed is mortgaged', () => {
  let g = game([1, 2])
  g.ownership[1].ownerId = 'b'
  g.ownership[3].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, 1472)
  assert.equal(g.players[1].money, 1488)

  g = game([1, 2])
  g.ownership[1].ownerId = 'b'
  g.ownership[1].mortgaged = true
  g.ownership[3].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, 1476)
})

test('houses, hotels, even building, and the bank limits', () => {
  let g = game()
  for (const id of [16, 18, 19]) g.ownership[id].ownerId = 'a'
  assert.ok(fails(g, 'a', { type: 'develop', build: [16, 16] }).includes('evenly'))
  g = must(g, 'a', { type: 'develop', build: [16, 18, 19] })
  assert.equal(g.ownership[16].level, 1)
  assert.equal(g.bankHouses, 29)
  assert.equal(g.players[0].money, START_MONEY - 300)

  for (const id of [16, 18, 19]) g.ownership[id].level = 4
  g.bankHouses = 20
  g = must(g, 'a', { type: 'develop', build: [16] })
  assert.equal(g.ownership[16].level, 5)
  assert.equal(g.bankHouses, 24)
  assert.equal(g.bankHotels, 11)
  assert.ok(fails(g, 'a', { type: 'develop', sell: [18] }).includes('evenly'))

  const dry = game()
  for (const id of [16, 18, 19]) {
    dry.ownership[id].ownerId = 'a'
    dry.ownership[id].level = 3
  }
  for (const id of [6, 8, 9, 11, 13]) {
    dry.ownership[id].ownerId = 'a'
    dry.ownership[id].level = 4
  }
  dry.ownership[14].ownerId = 'a'
  dry.ownership[14].level = 3
  dry.bankHouses = 0
  assert.match(fails(dry, 'a', { type: 'develop', build: [16] }), /no houses/)

  let hotel = game()
  for (const id of [16, 18, 19]) {
    hotel.ownership[id].ownerId = 'a'
    hotel.ownership[id].level = 4
  }
  for (const id of [6, 8, 9, 11, 13]) {
    hotel.ownership[id].ownerId = 'a'
    hotel.ownership[id].level = 4
  }
  hotel.bankHouses = 0
  hotel = must(hotel, 'a', { type: 'develop', build: [16] })
  assert.equal(hotel.ownership[16].level, 5)
  assert.equal(hotel.bankHouses, 4)
  assert.equal(hotel.bankHotels, 11)
  hotel.ownership[14].ownerId = 'a'
  hotel.ownership[14].level = 1
  hotel.bankHouses = 3
  assert.match(fails(hotel, 'a', { type: 'develop', sell: [16] }), /4 houses/)
  hotel.ownership[14].level = 0
  hotel.bankHouses = 4
  const before = hotel.players[0].money
  hotel = must(hotel, 'a', { type: 'develop', sell: [16] })
  assert.equal(hotel.ownership[16].level, 4)
  assert.equal(hotel.bankHotels, 12)
  assert.equal(hotel.bankHouses, 0)
  assert.equal(hotel.players[0].money, before + 50)
})

test('no rent is due while the owner is in Azkaban', () => {
  let g = game([1, 2])
  g.ownership[3].ownerId = 'b'
  g.players[1].jailed = true
  g.players[1].position = 10
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 3)
  assert.equal(g.players[0].money, START_MONEY)
  assert.equal(g.players[1].money, START_MONEY)
  assert.match(g.log.join('\n'), /Hermione is in Azkaban, so no rent is due/)
  assert.equal(g.phase, 'post_roll')

  g = game([1, 2])
  g.ownership[3].ownerId = 'b'
  g.players[1].position = 10
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, START_MONEY - 4)
  assert.equal(g.players[1].money, START_MONEY + 4)

  g = game([2, 3])
  g.ownership[5].ownerId = 'b'
  g.ownership[15].ownerId = 'b'
  g.players[1].jailed = true
  g.players[1].position = 10
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 5)
  assert.equal(g.players[0].money, START_MONEY)
  assert.equal(g.players[1].money, START_MONEY)
  assert.match(g.log.at(-1), /Hermione is in Azkaban, so no rent is due/)

  g = game([2, 3])
  g.players[0].position = 7
  g.ownership[12].ownerId = 'b'
  g.ownership[28].ownerId = 'b'
  g.players[1].jailed = true
  g.players[1].position = 10
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 12)
  assert.equal(g.players[0].money, START_MONEY)
  assert.equal(g.players[1].money, START_MONEY)
  assert.match(g.log.join('\n'), /Hermione is in Azkaban, so no rent is due/)

  g = game([3, 4])
  scriptDeck(g, 'chance', ['op-forest'])
  g.ownership[39].ownerId = 'b'
  g.ownership[39].level = 1
  g.bankHouses -= 1
  g.players[1].jailed = true
  g.players[1].position = 10
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 39)
  assert.equal(g.players[0].money, START_MONEY)
  assert.equal(g.players[1].money, START_MONEY)
  assert.match(g.log.join('\n'), /Hermione is in Azkaban, so no rent is due/)

  g = game([2, 3])
  g.players[0].position = 31
  scriptDeck(g, 'chance', ['op-rail-a'])
  g.ownership[5].ownerId = 'b'
  g.players[1].jailed = true
  g.players[1].position = 10
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 5)
  assert.equal(g.players[0].money, START_MONEY + SALARY)
  assert.equal(g.players[1].money, START_MONEY)
  assert.match(g.log.join('\n'), /Hermione is in Azkaban, so no rent is due/)

  g = game([3, 4, 5, 5])
  scriptDeck(g, 'chance', ['op-util'])
  g.ownership[12].ownerId = 'b'
  g.players[1].jailed = true
  g.players[1].position = 10
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 12)
  assert.equal(g.players[0].money, START_MONEY)
  assert.equal(g.players[1].money, START_MONEY)
  assert.equal(g.diceQueue.length, 2)
  assert.match(g.log.join('\n'), /Hermione is in Azkaban, so no rent is due/)
})

test('routes and works charge the classic dice and count rents', () => {
  let g = game([2, 3])
  g.ownership[5].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, 1455)

  g = game([2, 3])
  g.ownership[5].ownerId = 'b'
  g.ownership[15].ownerId = 'b'
  g.ownership[15].mortgaged = true
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, 1430)

  g = game([2, 3])
  g.players[0].position = 7
  g.ownership[12].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 12)
  assert.equal(g.players[0].money, 1460)

  g = game([2, 3])
  g.players[0].position = 7
  g.ownership[12].ownerId = 'b'
  g.ownership[28].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, 1430)
})

test('three doubles go to Azkaban without moving or collecting salary', () => {
  let g = game([5, 5, 5, 5, 5, 5])
  g = must(g, 'a', { type: 'roll' })
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 20)
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].jailed, true)
  assert.equal(g.players[0].position, 10)
  assert.equal(g.players[0].money, START_MONEY)
  assert.equal(g.players[g.current].id, 'b')
  assert.equal(g.diceQueue.length, 0)
})

test('Azkaban: fine, pardon, doubles, and the third failed roll', () => {
  let g = game()
  g.players[0].jailed = true
  g.players[0].position = 10
  g.phase = 'jail'
  g = must(g, 'a', { type: 'jail', choice: 'pay' })
  assert.equal(g.players[0].jailed, false)
  assert.equal(g.players[0].money, 1430)
  assert.equal(g.phase, 'pre_roll')

  g = game()
  g.players[0].jailed = true
  g.players[0].position = 10
  g.players[0].jailCards = ['chance']
  g.chanceDeck = g.chanceDeck.filter((c) => c.effect.type !== 'jailcard')
  g.phase = 'jail'
  g = must(g, 'a', { type: 'jail', choice: 'card', deck: 'chance' })
  assert.equal(g.players[0].jailed, false)
  assert.equal(g.players[0].jailCards.length, 0)
  assert.equal(g.chanceDeck.filter((c) => c.effect.type === 'jailcard').length, 1)
  assert.equal(g.phase, 'pre_roll')

  g = game([3, 3])
  g.players[0].jailed = true
  g.players[0].position = 10
  g.phase = 'jail'
  g = must(g, 'a', { type: 'jail', choice: 'roll' })
  assert.equal(g.players[0].jailed, false)
  assert.equal(g.players[0].position, 16)
  assert.equal(g.extraRoll, false)
  assert.equal(g.phase, 'buy')

  g = game([1, 2])
  g.players[0].jailed = true
  g.players[0].position = 10
  g.phase = 'jail'
  g = must(g, 'a', { type: 'jail', choice: 'roll' })
  assert.equal(g.players[0].jailed, true)
  assert.equal(g.players[0].jailTurns, 1)
  assert.equal(g.players[g.current].id, 'b')

  g = game([1, 2])
  g.players[0].jailed = true
  g.players[0].position = 10
  g.players[0].jailTurns = 2
  g.phase = 'jail'
  g = must(g, 'a', { type: 'jail', choice: 'roll' })
  assert.equal(g.players[0].jailed, false)
  assert.equal(g.players[0].position, 13)
  assert.equal(g.players[0].money, 1430)
  assert.equal(g.phase, 'buy')
})

test('Dementor\'s Gate and the Room of Requirement', () => {
  let g = game([1, 1])
  g.players[0].position = 28
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].jailed, true)
  assert.equal(g.players[0].position, 10)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES)
  assert.equal(g.pot, 0)
  assert.equal(g.extraRoll, false)
  assert.equal(g.players[g.current].id, 'b')

  g = game([1, 1])
  g.players[0].position = 18
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 20)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES)
  assert.equal(g.pot, 0)
  assert.match(g.log.at(-1), /middle pot is empty/)
})

test('Ministry levy can be 200 or 10% of worth, and the wand permit is 75', () => {
  let g = game([1, 3])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.phase, 'tax')
  assert.equal(legal(g, 'a').taxPercentAmount, 148)
  g = must(g, 'a', { type: 'tax', choice: 'percent' })
  assert.equal(g.players[0].money, 1332)
  assert.equal(g.pot, 148)

  g = game([1, 3])
  g = must(g, 'a', { type: 'roll' })
  g.ownership[39].ownerId = 'a'
  assert.equal(totalWorth(g, g.players[0]), 1880)
  g = must(g, 'a', { type: 'tax', choice: 'flat' })
  assert.equal(g.players[0].money, 1280)
  assert.equal(g.pot, 200)

  g = game([1, 1])
  g.players[0].position = 36
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 38)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES - 75)
  assert.equal(g.pot, 75)
  assert.match(g.log.join('\n'), /into the middle pot/)
})

test('mortgage pays half and lifting it costs 10% more', () => {
  let g = game()
  g.ownership[5].ownerId = 'a'
  g = must(g, 'a', { type: 'mortgage', space: 5 })
  assert.equal(g.players[0].money, 1580)
  assert.equal(g.ownership[5].mortgaged, true)
  g = must(g, 'a', { type: 'unmortgage', space: 5 })
  assert.equal(g.players[0].money, 1470)
  assert.equal(g.ownership[5].mortgaged, false)

  g.ownership[37].ownerId = 'a'
  g = must(g, 'a', { type: 'mortgage', space: 37 })
  g = must(g, 'a', { type: 'unmortgage', space: 37 })
  assert.equal(g.players[0].money, 1470 + 175 - 193)

  g = game()
  g.ownership[6].ownerId = 'a'
  g.ownership[8].ownerId = 'a'
  g.ownership[9].ownerId = 'a'
  g.ownership[6].level = 1
  g.bankHouses -= 1
  assert.match(fails(g, 'a', { type: 'mortgage', space: 8 }), /house/)
})

test('Owl Post and Gringotts cards', () => {
  let g = game([3, 4])
  scriptDeck(g, 'chance', ['op-back'])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 4)
  assert.equal(g.phase, 'tax')

  g = game([3, 4])
  scriptDeck(g, 'chance', ['op-go'])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 0)
  assert.equal(g.players[0].money, START_MONEY + GO_LANDING)
  assert.equal(g.log.filter((line) => /passes Platform/.test(line)).length, 0)

  g = game([3, 4, 5, 5])
  scriptDeck(g, 'chance', ['op-util'])
  g.ownership[12].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 12)
  assert.equal(g.players[0].money, 1380)
  assert.equal(g.players[1].money, 1580)
  assert.equal(g.diceQueue.length, 0)

  g = game([3, 4, 5, 5])
  scriptDeck(g, 'chance', ['op-util'])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.phase, 'buy')
  assert.equal(g.diceQueue.length, 2)

  g = game([2, 3])
  g.players[0].position = 31
  scriptDeck(g, 'chance', ['op-rail-a'])
  g.ownership[5].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 5)
  assert.equal(g.players[0].money, 1630)
  assert.equal(g.players[1].money, 1530)

  g = game([1, 5])
  g.players[0].position = 11
  scriptDeck(g, 'chest', ['gg-birthday'])
  const names = [
    ['a', 'Harry', 'wand'],
    ['b', 'Hermione', 'owl'],
    ['c', 'Ron', 'broom'],
  ]
  g = game([1, 5], names)
  g.players[0].position = 11
  scriptDeck(g, 'chest', ['gg-birthday'])
  g.players[1].money = 3
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.phase, 'debt')
  assert.equal(g.pending.debtorId, 'b')
  assert.equal(g.pending.amount, 10)
  g = must(g, 'b', { type: 'bankrupt' })
  assert.equal(g.players[1].bankrupt, true)
  assert.equal(g.players[2].money, 1470)
  assert.equal(g.players[0].money, 1493)
  assert.notEqual(g.phase, 'game_over')

  g = game([3, 4])
  scriptDeck(g, 'chance', ['op-chair'])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, 1430)
  assert.equal(g.players[1].money, 1530)

  g = game([3, 4])
  scriptDeck(g, 'chance', ['op-jail'])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].jailed, true)
  assert.equal(g.players[0].money, START_MONEY)
  assert.equal(g.players[g.current].id, 'b')

  g = game([3, 4])
  scriptDeck(g, 'chance', ['op-repairs'])
  g.ownership[6].ownerId = 'a'
  g.ownership[8].ownerId = 'a'
  g.ownership[9].ownerId = 'a'
  g.ownership[6].level = 2
  g.ownership[8].level = 5
  g.ownership[9].level = 2
  g.bankHouses -= 4
  g.bankHotels -= 1
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].money, START_MONEY - 25 * 4 - 100)
})

test('trades move deeds, galleons, and pardons, and block built color sets', () => {
  let g = game()
  g.ownership[3].ownerId = 'a'
  g.players[0].jailCards = ['chance']
  g.chanceDeck = g.chanceDeck.filter((c) => c.effect.type !== 'jailcard')
  g = must(g, 'a', {
    type: 'trade_propose',
    to: 'b',
    giveMoney: 0,
    getMoney: 100,
    giveSpaces: [3],
    getSpaces: [],
    giveCards: { chance: 1, chest: 0 },
    getCards: { chance: 0, chest: 0 },
  })
  assert.equal(fails(g, 'a', { type: 'roll' }), 'A trade offer is waiting')
  g = must(g, 'b', { type: 'trade_accept' })
  assert.equal(g.ownership[3].ownerId, 'b')
  assert.equal(g.players[0].money, 1580)
  assert.equal(g.players[1].money, 1380)
  assert.deepEqual(g.players[1].jailCards, ['chance'])

  g = game()
  g.ownership[6].ownerId = 'a'
  g.ownership[6].level = 1
  g.bankHouses -= 1
  assert.ok(fails(g, 'a', {
    type: 'trade_propose',
    to: 'b',
    giveMoney: 0,
    getMoney: 0,
    giveSpaces: [6],
    getSpaces: [],
  }).includes('houses'))

  g = game()
  g.ownership[5].ownerId = 'a'
  g.ownership[5].mortgaged = true
  g = must(g, 'a', {
    type: 'trade_propose',
    to: 'b',
    giveMoney: 0,
    getMoney: 0,
    giveSpaces: [5],
    getSpaces: [],
  })
  g = must(g, 'b', { type: 'trade_accept' })
  assert.equal(g.ownership[5].ownerId, 'b')
  assert.equal(g.ownership[5].mortgaged, true)
  assert.equal(g.players[1].money, 1470)
})

test('raising money to pay rent, then bankruptcy ends a two-player match', () => {
  let g = game([1, 2])
  g.players[0].money = 0
  g.ownership[5].ownerId = 'a'
  g.ownership[3].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.phase, 'debt')
  g = must(g, 'a', { type: 'mortgage', space: 5 })
  g = must(g, 'a', { type: 'pay_debt' })
  assert.equal(g.players[0].money, 96)
  assert.equal(g.players[1].money, 1484)

  g = game([1, 2])
  g.players[0].money = 10
  g.players[0].position = 36
  g.ownership[39].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.phase, 'debt')
  g = must(g, 'a', { type: 'bankrupt' })
  assert.equal(g.phase, 'game_over')
  assert.equal(g.winnerId, 'b')
  assert.equal(g.players[1].money, 1490)

  g = game([1, 2])
  g.players[0].money = 10
  g.players[0].position = 35
  g = must(g, 'a', { type: 'roll' })
  g = must(g, 'a', { type: 'bankrupt' })
  assert.equal(g.winnerId, 'b')
  assert.equal(g.ownership[39].ownerId, null)
})

test('house rules: the middle pot, a direct landing on GO, double ones, and 1,480 Galleons', () => {
  const fresh = game()
  assert.equal(fresh.players[0].money, START_MONEY)
  assert.equal(fresh.players[1].money, START_MONEY)
  assert.equal(fresh.pot, 0)

  let g = game([2, 1, 1, 2])
  g.players[0].position = 35
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 38)
  assert.equal(g.pot, 75)
  assert.equal(g.players[0].money, START_MONEY - 75)
  assert.match(g.log.at(-1), /into the middle pot for Wand Permit/)
  g = must(g, 'a', { type: 'end_turn' })
  g.players[1].position = 17
  g = must(g, 'b', { type: 'roll' })
  assert.equal(g.players[1].position, 20)
  assert.equal(g.players[1].money, START_MONEY + 75)
  assert.equal(g.pot, 0)
  assert.match(g.log.at(-1), /Room of Requirement and collects 75 Galleons from the middle pot/)

  g = game([2, 1])
  g.players[0].position = 35
  g.players[0].money = 40
  g.ownership[5].ownerId = 'a'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.phase, 'debt')
  assert.equal(g.pot, 0)
  g = must(g, 'a', { type: 'mortgage', space: 5 })
  g = must(g, 'a', { type: 'pay_debt' })
  assert.equal(g.pot, 75)
  assert.equal(g.players[0].money, 65)
  assert.match(g.log.at(-1), /into the middle pot/)

  g = game([1, 3])
  g.pot = 75
  g = must(g, 'a', { type: 'roll' })
  g = must(g, 'a', { type: 'tax', choice: 'flat' })
  assert.equal(g.pot, 275)
  assert.match(g.log.at(-1), /into the middle pot for the Ministry levy/)

  g = game([1, 2])
  g.players[0].position = 33
  scriptDeck(g, 'chance', ['op-express'])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 5)
  assert.equal(g.players[0].money, START_MONEY + SALARY)
  assert.equal(g.pot, 0)
  assert.equal(g.log.filter((line) => /collects 500/.test(line)).length, 0)

  g = game([1, 2])
  g.players[0].position = 14
  scriptDeck(g, 'chest', ['gg-go'])
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 0)
  assert.equal(g.players[0].money, START_MONEY + GO_LANDING)
  assert.equal(g.log.filter((line) => /passes Platform/.test(line)).length, 0)
  assert.equal(g.log.filter((line) => /collects 500/.test(line)).length, 1)

  g = game([1, 1])
  g.players[0].position = 4
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 6)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES)
  assert.equal(g.extraRoll, true)
  assert.equal(g.phase, 'buy')
  assert.match(g.log.join('\n'), /double ones and collects 500/)

  g = game([5, 5, 5, 5, 1, 1])
  g = must(g, 'a', { type: 'roll' })
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 20)
  assert.equal(g.players[0].money, START_MONEY)
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].jailed, true)
  assert.equal(g.players[0].position, 10)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES)
  assert.equal(g.players[g.current].id, 'b')
  assert.match(g.log.join('\n'), /double ones and collects 500/)
  assert.match(g.log.join('\n'), /three doubles/)

  g = game([1, 1])
  g.players[0].jailed = true
  g.players[0].position = 10
  g.phase = 'jail'
  g = must(g, 'a', { type: 'jail', choice: 'roll' })
  assert.equal(g.players[0].jailed, false)
  assert.equal(g.players[0].position, 12)
  assert.equal(g.extraRoll, false)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES)

  g = game([3, 4, 1, 1])
  scriptDeck(g, 'chance', ['op-util'])
  g.ownership[12].ownerId = 'b'
  g = must(g, 'a', { type: 'roll' })
  assert.equal(g.players[0].position, 12)
  assert.equal(g.players[0].money, START_MONEY + DOUBLE_ONES - 20)
  assert.equal(g.players[1].money, START_MONEY + 20)
  assert.match(g.log.join('\n'), /double ones and collects 500/)
})

test('the public view hides the decks and the next roll', () => {
  const g = game([1, 2, 3, 4])
  const pub = toPublicState(g)
  assert.equal(pub.chanceDeck, undefined)
  assert.equal(pub.diceQueue, undefined)
  assert.equal(pub.rng, undefined)
  assert.equal(pub.chanceLeft, 16)
  assert.equal(pub.pot, 0)
  assert.equal(g.diceQueue.length, 4)
  audit(g)
})

test('a long random match keeps the bank, money, and pardons consistent', () => {
  let seed = 7
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  let g = createGame(
    [
      { id: 'a', name: 'Harry', token: 'wand' },
      { id: 'b', name: 'Hermione', token: 'owl' },
      { id: 'c', name: 'Ron', token: 'broom' },
    ],
    { seed: 99, shuffleTurn: false },
  )
  let stall = 0
  for (let step = 0; step < 500 && g.phase !== 'game_over'; step++) {
    const actor = legal(g, actorOf(g)).actorId
    const move = bot(g, actor, rand)
    if (!move) {
      stall += 1
      if (stall > 8) throw new Error(`stuck in ${g.phase}`)
      continue
    }
    const result = apply(g, actor, move)
    if (!result.ok) {
      stall += 1
      if (stall > 30) throw new Error(`bot stalled on ${move.type}: ${result.error} (${g.phase})`)
      continue
    }
    stall = 0
    g = result.state
  }
  audit(g)
})

function actorOf(state) {
  if (state.phase === 'debt') return state.pending.debtorId
  if (state.phase === 'auction') return state.pending.order[state.pending.index]
  return state.players[state.current].id
}

function bot(state, actor, rand) {
  const L = legal(state, actor)
  if (L.payDebt) return { type: 'pay_debt' }
  if (state.phase === 'debt') {
    if (L.sellable.length) return { type: 'develop', sell: [L.sellable[0]], build: [] }
    if (L.mortgageable.length) return { type: 'mortgage', space: L.mortgageable[0] }
    if (L.bankrupt) return { type: 'bankrupt' }
    return null
  }
  if (L.taxFlat) return { type: 'tax', choice: L.taxPercentAmount <= L.taxFlatAmount ? 'percent' : 'flat' }
  if (L.auctionBid) {
    if (rand() < 0.45 || L.minBid > 80) return { type: 'auction_pass' }
    return { type: 'bid', amount: L.minBid }
  }
  if (L.buy && rand() < 0.75) return { type: 'buy' }
  if (L.decline) return { type: 'decline' }
  if (L.jailRoll) {
    if (L.jailCard && rand() < 0.4) {
      return { type: 'jail', choice: 'card', deck: L.jailCards.chance ? 'chance' : 'chest' }
    }
    if (L.jailPay && rand() < 0.25) return { type: 'jail', choice: 'pay' }
    return { type: 'jail', choice: 'roll' }
  }
  if (L.roll) {
    if (L.buildable.length && rand() < 0.35) return { type: 'develop', build: [L.buildable[0]], sell: [] }
    return { type: 'roll' }
  }
  if (L.endTurn) {
    if (L.buildable.length && rand() < 0.5) return { type: 'develop', build: [L.buildable[0]], sell: [] }
    return { type: 'end_turn' }
  }
  return null
}
