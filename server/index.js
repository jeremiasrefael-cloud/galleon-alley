import { createServer } from './createServer.js'

const port = Number(process.env.PORT) || 8787
const server = createServer({ testHooks: process.env.TEST_HOOKS === '1' })
server.listen(port, '0.0.0.0', () => {
  console.log(`Galleon Alley on http://localhost:${port}`)
})
