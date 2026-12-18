import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { WebSocket, WebSocketServer } from 'ws'
import { TOKENS } from '../shared/board.js'
import { chooseAction } from './ai.js'
import { apply, createGame, legal, toPublicState } from './engine.js'

const BOT_NAMES = ['Prefect', 'Seeker', 'Keeper', 'Beater', 'Ghost']

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const TOKEN_IDS = new Set(TOKENS.map((t) => t.id))
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

function makeCode() {
  const bytes = crypto.randomBytes(6)
  let code = ''
  for (let i = 0; i < 6; i++) code += ALPHABET[bytes[i] % ALPHABET.length]
  return code
}

function cleanName(name) {
  if (typeof name !== 'string') return null
  const trimmed = name.trim().replace(/\s+/g, ' ')
  if (!/^[\p{L}\p{N} .'-]{1,18}$/u.test(trimmed)) return null
  return trimmed
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  if (left.length !== right.length) return false
  return crypto.timingSafeEqual(left, right)
}

function send(ws, msg) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
}

export function createServer({ dataDir = path.join(ROOT, 'data', 'rooms'), testHooks = false, botDelay = 750 } = {}) {
  fs.mkdirSync(dataDir, { recursive: true })
  const rooms = new Map()

  function seatPublic(seat, sockets) {
    return {
      playerId: seat.playerId,
      name: seat.name,
      token: seat.token,
      bot: !!seat.bot,
      connected: !!seat.bot || (sockets.has(seat.playerId) && sockets.get(seat.playerId).size > 0),
    }
  }

  function snapshot(room, playerId) {
    return {
      type: 'state',
      you: playerId,
      lobby: {
        roomId: room.id,
        status: room.status,
        hostId: room.hostId,
        seats: room.seats.map((seat) => seatPublic(seat, room.sockets)),
      },
      game: room.game ? toPublicState(room.game) : null,
      legal: room.game ? legal(room.game, playerId) : null,
    }
  }

  function broadcast(room) {
    for (const [playerId, sockets] of room.sockets) {
      const msg = snapshot(room, playerId)
      for (const socket of sockets) send(socket, msg)
    }
  }

  function serialize(room) {
    return {
      id: room.id,
      hostId: room.hostId,
      status: room.status,
      seats: room.seats,
      game: room.game,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
    }
  }

  function save(room) {
    room.updatedAt = Date.now()
    const dest = path.join(dataDir, `${room.id}.json`)
    const tmp = `${dest}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(serialize(room)))
    fs.renameSync(tmp, dest)
  }

  function destroy(room) {
    rooms.delete(room.id)
    const dest = path.join(dataDir, `${room.id}.json`)
    if (fs.existsSync(dest)) fs.unlinkSync(dest)
  }

  function load() {
    for (const file of fs.readdirSync(dataDir)) {
      if (!file.endsWith('.json')) continue
      try {
        const room = JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'))
        if (!room?.id || Date.now() - (room.updatedAt || 0) > MAX_AGE_MS) {
          fs.unlinkSync(path.join(dataDir, file))
          continue
        }
        room.sockets = new Map()
        room.botDelay = botDelay
        rooms.set(room.id, room)
        scheduleBots(room)
      } catch {
        // Ignore a torn file; the next save replaces it.
      }
    }
  }
  load()

  function addSocket(room, ws) {
    let set = room.sockets.get(ws.playerId)
    if (!set) {
      set = new Set()
      room.sockets.set(ws.playerId, set)
    }
    set.add(ws)
  }

  function removeSocket(room, ws) {
    const set = room.sockets.get(ws.playerId)
    if (!set) return
    set.delete(ws)
    if (set.size === 0) room.sockets.delete(ws.playerId)
  }

  const app = express()
  app.use(express.json({ limit: '40kb' }))
  app.use((req, res, next) => {
    if (req.path === '/' || /\.(html|js|css)$/.test(req.path)) res.setHeader('Cache-Control', 'no-cache')
    next()
  })
  app.get('/health', (_req, res) => res.json({ ok: true }))
  app.get('/r/:code', (req, res) => {
    res.redirect(302, `/?room=${encodeURIComponent(String(req.params.code || '').toUpperCase())}`)
  })

  app.post('/api/rooms', (req, res) => {
    const name = cleanName(req.body?.name)
    const token = req.body?.token
    if (!name) return res.status(400).json({ error: 'Use a name of up to 18 letters.' })
    if (!TOKEN_IDS.has(token)) return res.status(400).json({ error: 'Choose a token.' })
    let id = makeCode()
    while (rooms.has(id)) id = makeCode()
    const seat = {
      playerId: crypto.randomUUID(),
      secret: crypto.randomBytes(24).toString('base64url'),
      name,
      token,
    }
    const room = {
      id,
      hostId: seat.playerId,
      status: 'lobby',
      seats: [seat],
      game: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sockets: new Map(),
      botDelay,
    }
    rooms.set(id, room)
    save(room)
    res.json({ roomId: id, playerId: seat.playerId, secret: seat.secret, name, token })
  })

  app.post('/api/rooms/:id/join', (req, res) => {
    const room = rooms.get(String(req.params.id || '').toUpperCase())
    if (!room) return res.status(404).json({ error: 'No table with that code.' })
    if (room.status !== 'lobby') return res.status(409).json({ error: 'That match has already begun.' })
    if (room.seats.length >= 6) return res.status(409).json({ error: 'That table is full.' })
    const name = cleanName(req.body?.name)
    const token = req.body?.token
    if (!name) return res.status(400).json({ error: 'Use a name of up to 18 letters.' })
    if (!TOKEN_IDS.has(token)) return res.status(400).json({ error: 'Choose a token.' })
    if (room.seats.some((seat) => seat.token === token)) {
      return res.status(409).json({ error: 'Someone already took that token.' })
    }
    const seat = {
      playerId: crypto.randomUUID(),
      secret: crypto.randomBytes(24).toString('base64url'),
      name,
      token,
    }
    room.seats.push(seat)
    save(room)
    broadcast(room)
    res.json({ roomId: room.id, playerId: seat.playerId, secret: seat.secret, name, token })
  })

  app.get('/api/rooms/:id', (req, res) => {
    const room = rooms.get(String(req.params.id || '').toUpperCase())
    if (!room) return res.status(404).json({ error: 'No table with that code.' })
    res.json({
      roomId: room.id,
      status: room.status,
      seats: room.seats.map((seat) => seatPublic(seat, room.sockets)),
    })
  })

  if (testHooks) {
    app.post('/api/test/rooms/:id/dice', (req, res) => {
      const room = rooms.get(String(req.params.id || '').toUpperCase())
      if (!room?.game) return res.status(404).json({ error: 'No match.' })
      const seat = room.seats.find((item) => item.playerId === req.get('x-player-id'))
      if (!seat || seat.playerId !== room.hostId || !safeEqual(seat.secret, req.get('x-player-secret') || '')) {
        return res.status(403).json({ error: 'Host only.' })
      }
      const dice = req.body?.dice
      if (!Array.isArray(dice) || dice.some((n) => !Number.isInteger(n) || n < 1 || n > 6)) {
        return res.status(400).json({ error: 'Dice must be integers from 1 to 6.' })
      }
      room.game.diceQueue.push(...dice)
      save(room)
      res.json({ ok: true, queued: room.game.diceQueue.length })
    })
  }

  app.use('/shared', express.static(path.join(ROOT, 'shared')))
  app.use(express.static(path.join(ROOT, 'public')))

  const server = http.createServer(app)
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 })

  function authed(ws) {
    if (!ws.roomId) return null
    return rooms.get(ws.roomId) || null
  }

  wss.on('connection', (ws) => {
    ws.isAlive = true
    ws.on('pong', () => {
      ws.isAlive = true
    })
    ws.on('message', (buf) => {
      let msg
      try {
        msg = JSON.parse(buf.toString())
      } catch {
        return
      }
      if (!msg || typeof msg.type !== 'string') return
      try {
        handle(ws, msg)
      } catch (error) {
        console.error(error)
        send(ws, { type: 'error', error: 'The spell fizzled. Try that again.' })
      }
    })
    ws.on('close', () => {
      const room = authed(ws)
      if (!room) return
      removeSocket(room, ws)
      broadcast(room)
    })
  })

  function handle(ws, msg) {
    if (msg.type === 'hello') {
      const room = rooms.get(String(msg.roomId || '').toUpperCase())
      if (!room) return send(ws, { type: 'error', error: 'No table with that code.' })
      const seat = room.seats.find((item) => item.playerId === msg.playerId)
      if (!seat || !safeEqual(seat.secret, msg.secret || '')) {
        return send(ws, { type: 'error', error: 'This device is not seated at that table.' })
      }
      ws.roomId = room.id
      ws.playerId = seat.playerId
      addSocket(room, ws)
      broadcast(room)
      return
    }

    const room = authed(ws)
    if (!room) return send(ws, { type: 'error', error: 'Join the table first.' })

    if (msg.type === 'start') {
      if (room.status !== 'lobby') return send(ws, { type: 'error', error: 'The match has already begun.' })
      if (ws.playerId !== room.hostId) return send(ws, { type: 'error', error: 'Only the host can begin.' })
      if (room.seats.length < 2) return send(ws, { type: 'error', error: 'Add a computer or invite a friend first.' })
      room.game = createGame(
        room.seats.map((seat) => ({ id: seat.playerId, name: seat.name, token: seat.token })),
        { seed: crypto.randomInt(1, 2 ** 31), shuffleTurn: true },
      )
      room.status = 'playing'
      save(room)
      broadcast(room)
      scheduleBots(room)
      return
    }

    if (msg.type === 'rematch') {
      if (ws.playerId !== room.hostId) return send(ws, { type: 'error', error: 'Only the host can rematch.' })
      if (room.game?.phase !== 'game_over') return send(ws, { type: 'error', error: 'Finish this match first.' })
      room.game = createGame(
        room.seats.map((seat) => ({ id: seat.playerId, name: seat.name, token: seat.token })),
        { seed: crypto.randomInt(1, 2 ** 31), shuffleTurn: true },
      )
      room.status = 'playing'
      save(room)
      broadcast(room)
      scheduleBots(room)
      return
    }

    if (msg.type === 'add_bot') {
      if (room.status !== 'lobby') return send(ws, { type: 'error', error: 'The match has already begun.' })
      if (ws.playerId !== room.hostId) return send(ws, { type: 'error', error: 'Only the host can add a computer.' })
      if (room.seats.length >= 6) return send(ws, { type: 'error', error: 'That table is full.' })
      const token = TOKENS.map((item) => item.id).find((id) => !room.seats.some((seat) => seat.token === id))
      if (!token) return send(ws, { type: 'error', error: 'Every token is taken.' })
      const used = new Set(room.seats.map((seat) => seat.name))
      const name = BOT_NAMES.find((item) => !used.has(item)) || `Computer ${room.seats.length}`
      room.seats.push({
        playerId: crypto.randomUUID(),
        secret: crypto.randomBytes(24).toString('base64url'),
        name,
        token,
        bot: true,
      })
      save(room)
      broadcast(room)
      return
    }

    if (msg.type === 'remove_bot') {
      if (room.status !== 'lobby') return send(ws, { type: 'error', error: 'The match has already begun.' })
      if (ws.playerId !== room.hostId) return send(ws, { type: 'error', error: 'Only the host can remove a computer.' })
      const seat = room.seats.find((item) => item.playerId === msg.playerId)
      if (!seat?.bot) return send(ws, { type: 'error', error: 'That is not a computer.' })
      room.seats = room.seats.filter((item) => item.playerId !== seat.playerId)
      save(room)
      broadcast(room)
      return
    }

    if (msg.type === 'leave') {
      if (room.status !== 'lobby') return send(ws, { type: 'error', error: 'Use resign once the match has begun.' })
      room.seats = room.seats.filter((seat) => seat.playerId !== ws.playerId)
      removeSocket(room, ws)
      if (room.seats.length === 0) {
        destroy(room)
        ws.close()
        return
      }
      if (room.hostId === ws.playerId) room.hostId = room.seats[0].playerId
      save(room)
      broadcast(room)
      ws.close()
      return
    }

    if (msg.type === 'action') {
      if (!room.game) return send(ws, { type: 'error', error: 'The match has not begun.' })
      const result = apply(room.game, ws.playerId, msg.action)
      if (!result.ok) return send(ws, { type: 'error', error: result.error })
      room.game = result.state
      room.status = room.game.phase === 'game_over' ? 'over' : 'playing'
      save(room)
      broadcast(room)
      scheduleBots(room)
      return
    }
  }

  function botActor(room) {
    const game = room.game
    if (!game || game.phase === 'game_over') return null
    for (const seat of room.seats) {
      if (!seat.bot) continue
      const options = legal(game, seat.playerId)
      if (options.actorId !== seat.playerId) continue
      if (
        options.youAreRecipient ||
        options.roll ||
        options.endTurn ||
        options.buy ||
        options.decline ||
        options.auctionBid ||
        options.jailRoll ||
        options.taxFlat ||
        options.payDebt ||
        options.bankrupt
      ) {
        return seat.playerId
      }
    }
    return null
  }

  function delayFor(room) {
    const base = room.botDelay ?? 750
    if (!base) return 0
    const move = room.game?.lastMove
    if (move?.path?.length && move.id !== room.botSeenMove) {
      room.botSeenMove = move.id
      return base + (move.teleport ? 280 : move.path.length * 120 + 200)
    }
    return base
  }

  function fallbackAction(state, playerId) {
    const options = legal(state, playerId)
    if (options.youAreRecipient) return { type: 'trade_decline' }
    if (options.decline) return { type: 'decline' }
    if (options.auctionPass) return { type: 'auction_pass' }
    if (options.payDebt) return { type: 'pay_debt' }
    if (options.bankrupt) return { type: 'bankrupt' }
    if (options.taxFlat) return { type: 'tax', choice: 'flat' }
    if (options.jailRoll) return { type: 'jail', choice: 'roll' }
    if (options.roll) return { type: 'roll' }
    if (options.endTurn) return { type: 'end_turn' }
    return null
  }

  function runBot(room) {
    const actorId = botActor(room)
    if (!actorId || !room.game) return
    const memory = room.botMemory || (room.botMemory = { proposed: [] })
    let action = chooseAction(room.game, actorId, memory)
    let result = action ? apply(room.game, actorId, action) : { ok: false, error: 'The computer hesitated.' }
    if (!result.ok) {
      const alt = fallbackAction(room.game, actorId)
      if (!alt) return
      action = alt
      result = apply(room.game, actorId, action)
      if (!result.ok) {
        console.error('Computer could not move:', result.error)
        return
      }
    }
    room.game = result.state
    room.status = room.game.phase === 'game_over' ? 'over' : 'playing'
    save(room)
    broadcast(room)
    scheduleBots(room)
  }

  function scheduleBots(room) {
    if (room.botTimer) clearTimeout(room.botTimer)
    room.botTimer = null
    if (!botActor(room)) return
    room.botTimer = setTimeout(() => {
      room.botTimer = null
      try {
        runBot(room)
      } catch (error) {
        console.error(error)
      }
    }, delayFor(room))
    room.botTimer.unref?.()
  }

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.isAlive === false) {
        socket.terminate()
        continue
      }
      socket.isAlive = false
      socket.ping()
    }
  }, 25000)
  heartbeat.unref()

  const expiry = setInterval(() => {
    for (const room of rooms.values()) {
      if (Date.now() - room.updatedAt > MAX_AGE_MS && room.sockets.size === 0) destroy(room)
    }
  }, 60 * 60 * 1000)
  expiry.unref()

  server.on('close', () => {
    clearInterval(heartbeat)
    clearInterval(expiry)
    for (const room of rooms.values()) {
      if (room.botTimer) clearTimeout(room.botTimer)
    }
    wss.close()
  })

  return server
}
