import { createClient, type Client } from '@libsql/client'

let cachedClient: Client | null = null

export function getTursoClient(): Client {
  if (cachedClient) return cachedClient

  const rawUrl = process.env.TURSO_DATABASE_URL?.trim() || 'file:data_news.db'
  const rawAuthToken = process.env.TURSO_AUTH_TOKEN?.trim() || undefined
  const url = rawUrl.replace(/^["']|["']$/g, '')
  const authToken = rawAuthToken ? rawAuthToken.replace(/^["']|["']$/g, '') : undefined

  cachedClient = createClient({
    url,
    authToken,
  })

  return cachedClient
}
