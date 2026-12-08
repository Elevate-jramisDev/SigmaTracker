import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import okxBotsHandler from './api/okx-bots.js'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  for (const name of ['OKX_API_KEY', 'OKX_SECRET_KEY', 'OKX_PASSPHRASE', 'OKX_ENV', 'OKX_REGION']) {
    if (env[name] && !process.env[name]) process.env[name] = env[name]
  }
  return {
    plugins: [react(), {
      name: 'okx-bots-local-api',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const requestUrl = new URL(req.url || '/', 'http://localhost')
          if (requestUrl.pathname !== '/api/okx-bots') return next()
          req.query = Object.fromEntries(requestUrl.searchParams)
          res.status = (code) => { res.statusCode = code; return res }
          res.json = (body) => {
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(body))
            return res
          }
          void okxBotsHandler(req, res)
        })
      },
    }],
    server: {
      proxy: {
        '/api/polymarket': {
          target: 'https://data-api.polymarket.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/polymarket/, ''),
        },
        '/api/okx': {
          target: 'https://www.okx.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/okx/, ''),
        },
      },
    },
  }
})
