import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import WebSocket from 'ws'
import { createServer } from './createServer.js'

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

async function until(client, pred) {
  for (let i = 0; i < 8; i++) {
    const msg = await client.state()
    if (pred(msg)) return msg
  }
  throw new Error('timed out waiting for a matching state')
}

function connect(port, creds) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
  const states = []
  const errors = []
  let waiter = null
  ws.on('message', (buf) => {
    const msg = JSON.parse(buf.toString())
    if (msg.type === 'state') {
      if (waiter) {
        const next = waiter
        waiter = null
        next(msg)
      } else states.push(msg)
    } else if (msg.type === 'error') errors.push(msg.error)
  })
  return new Promise((resolve, reject) => {
    ws.once('error', reject)
    ws.once('open', () => {
      ws.send(JSON.stringify({ type: 'hello', roomId: creds.roomId, playerId: creds.playerId, secret: creds.secret }))
      resolve({
        ws,
        errors,
        state() {
          if (states.length) return Promise.resolve(states.shift())
          return new Promise((resolveState, reject) => {
            const timer = setTimeout(() => reject(new Error('timed out waiting for a message')), 2000)
            waiter = (msg) => {
              clearTimeout(timer)
              resolveState(msg)
            }
          })
        },
      })
    })
  })
}

test('two players stay in sync across a refresh and a server restart', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'galleon-'))
  const server = createServer({ dataDir, testHooks: true })
  const port = await listen(server)
  const sockets = []
  const track = (client) => {
    sockets.push(client.ws)
    return client
  }
  try {
    const created = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Harry', token: 'wand' }),
    }).then((res) => res.json())
    const joined = await fetch(`http://127.0.0.1:${port}/api/rooms/${created.roomId}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Hermione', token: 'owl' }),
    }).then((res) => res.json())

    const harry = track(await connect(port, created))
    const hermione = track(await connect(port, { ...joined, roomId: created.roomId }))
    const lobby = await until(harry, (msg) => msg.lobby.seats.length === 2)
    assert.equal(lobby.lobby.seats.length, 2)

    harry.ws.send(JSON.stringify({ type: 'start' }))
    const started = await until(hermione, (msg) => msg.game?.phase === 'pre_roll')
    const first = started.game.players[started.game.current].id

    await fetch(`http://127.0.0.1:${port}/api/test/rooms/${created.roomId}/dice`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-player-id': created.playerId,
        'x-player-secret': created.secret,
      },
      body: JSON.stringify({ dice: [1, 2] }),
    })
    const actor = first === created.playerId ? harry : hermione
    const other = actor === harry ? hermione : harry
    actor.ws.send(JSON.stringify({ type: 'action', action: { type: 'roll' } }))
    const rolled = await until(other, (msg) => msg.game?.phase === 'buy')
    assert.equal(rolled.game.players.find((p) => p.id === first).position, 3)

    actor.ws.send(JSON.stringify({ type: 'action', action: { type: 'buy' } }))
    const bought = await until(other, (msg) => msg.game?.ownership?.[3]?.ownerId === first)
    const buyer = bought.game.players.find((p) => p.id === first)
    assert.equal(buyer.money, 1420)
    assert.equal(bought.game.pot, 0)

    other.ws.send(JSON.stringify({ type: 'action', action: { type: 'roll' } }))
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.match(other.errors.at(-1) || '', /cannot roll|not your turn/i)

    harry.ws.terminate()
    const again = track(await connect(port, created))
    const restored = await again.state()
    assert.equal(restored.game.players.find((p) => p.id === first).money, 1420)

    for (const socket of sockets) socket.terminate()
    await new Promise((resolve) => server.close(resolve))
    const restarted = createServer({ dataDir, testHooks: true })
    const port2 = await listen(restarted)
    try {
      const back = await connect(port2, created)
      const persisted = await back.state()
      assert.equal(persisted.game.ownership[3].ownerId, first)
      assert.equal(persisted.game.players.find((p) => p.id === first).money, 1420)
      back.ws.terminate()
    } finally {
      await new Promise((resolve) => restarted.close(resolve))
    }
  } finally {
    for (const socket of sockets) socket.terminate()
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('the host can add computers and one of them takes a turn', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'galleon-bot-'))
  const server = createServer({ dataDir, testHooks: true, botDelay: 0 })
  const port = await listen(server)
  const sockets = []
  try {
    const created = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Harry', token: 'wand' }),
    }).then((res) => res.json())
    const harry = await connect(port, created)
    sockets.push(harry.ws)
    harry.ws.send(JSON.stringify({ type: 'add_bot' }))
    harry.ws.send(JSON.stringify({ type: 'add_bot' }))
    const seated = await until(harry, (msg) => msg.lobby?.seats.filter((seat) => seat.bot).length === 2)
    assert.deepEqual(
      seated.lobby.seats.filter((seat) => seat.bot).map((seat) => seat.name),
      ['Prefect', 'Seeker'],
    )
    const seeker = seated.lobby.seats.find((seat) => seat.name === 'Seeker')
    harry.ws.send(JSON.stringify({ type: 'remove_bot', playerId: seeker.playerId }))
    await until(harry, (msg) => msg.lobby?.seats.filter((seat) => seat.bot).length === 1)
    harry.ws.send(JSON.stringify({ type: 'start' }))
    const started = await until(harry, (msg) => msg.game)
    assert.equal(started.game.players.length, 2)
    const first = started.game.players[started.game.current].name
    if (first === 'Prefect') {
      const moved = await until(harry, (msg) => msg.game.log.some((line) => /^Prefect (rolls|buys|bids|lands|pays)/.test(line)))
      assert.match(moved.game.log.join('\n'), /Prefect (rolls|buys|bids|lands|pays)/)
    } else {
      assert.equal(started.legal.roll, true)
    }
  } finally {
    for (const socket of sockets) socket.terminate()
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    await rm(dataDir, { recursive: true, force: true })
  }
})
