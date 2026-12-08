import { getAdminClient } from '@/lib/supabase/admin'

export interface RoutingResult {
  isDeveloperProductIssue: boolean
  brandId: string | null
  productId: string | null
  confidence: number
  reasoning: string
  routingSource: 'GROQ_AI' | 'CATALOG_MATCH' | 'NONE'
}

/**
 * Intelligent Support Ticket Routing Engine using Groq AI
 * Classifies whether an incoming query is a Developer Plugin issue or Platform-level inquiry
 */
export async function analyzeAndRouteTicket({
  subject,
  description,
  daw,
  osPlatform,
}: {
  subject: string
  description: string
  daw?: string | null
  osPlatform?: string | null
}): Promise<RoutingResult> {
  const supabase = getAdminClient()

  // 1. Fetch all brands and active products
  const [{ data: brands }, { data: products }] = await Promise.all([
    supabase.from('brands').select('id, name, slug'),
    supabase.from('products').select('id, name, slug, brand_id'),
  ])

  const brandsList = brands || []
  const productsList = products || []

  const contentText = `${subject} ${description} ${daw || ''} ${osPlatform || ''}`.toLowerCase()

  // 2. AI Dispatcher: Oracle Ollama -> Google Gemini -> Groq
  const systemMsg = `You are an AI Support Dispatcher for ProducerToy Audio Marketplace.
Your job is to determine whether an incoming support ticket is specifically an issue regarding a developer's audio plugin, preset, or sound pack (e.g. plugin crash, VST installation, DAW compatibility, preset issue, sound bug), OR if it is a ProducerToy platform-level issue (checkout error, website login, developer onboarding, platform payout, partnership request).

Studio Brands:
${brandsList.map((b) => `- ID: "${b.id}", Name: "${b.name}"`).join('\n')}

Products:
${productsList.map((p) => `- ID: "${p.id}", Name: "${p.name}", BrandID: "${p.brand_id}"`).join('\n')}

Rules:
1. If the ticket is about a developer's product (e.g. mentions the plugin/pack name or brand name or DAW crash with that plugin), return isDeveloperProductIssue: true, and match the corresponding brandId and productId.
2. If the ticket is about platform billing, general login, developer registration/partnership, general website issue, or does not clearly belong to a specific third-party studio brand, return isDeveloperProductIssue: false, brandId: null, productId: null.
3. Respond ONLY with raw JSON without markdown code fences:
{"isDeveloperProductIssue": boolean, "brandId": string | null, "productId": string | null, "confidence": number, "reasoning": string}`.trim()
  const userMsg = `Subject: ${subject}\nDescription: ${description}\nDAW: ${daw || 'N/A'}\nOS: ${osPlatform || 'N/A'}`

  const parseClassification = (rawContent: string, sourceLabel: string): RoutingResult | null => {
    try {
      const cleanContent = rawContent.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim()
      const parsed = JSON.parse(cleanContent)
      if (parsed && typeof parsed.isDeveloperProductIssue === 'boolean') {
        const brandExists = parsed.brandId ? brandsList.some((b) => b.id === parsed.brandId) : false
        return {
          isDeveloperProductIssue: parsed.isDeveloperProductIssue && brandExists,
          brandId: brandExists ? parsed.brandId : null,
          productId: parsed.productId || null,
          confidence: parsed.confidence || 0.9,
          reasoning: parsed.reasoning || sourceLabel,
          routingSource: 'GROQ_AI',
        }
      }
    } catch {}
    return null
  }

  const ollamaBaseUrl = process.env.OLLAMA_BASE_URL?.trim()?.replace(/\/+$/, '')
  if (ollamaBaseUrl && brandsList.length > 0) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (process.env.OLLAMA_API_KEY?.trim()) headers.Authorization = `Bearer ${process.env.OLLAMA_API_KEY.trim()}`
      const oRes = await fetch(`${ollamaBaseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: process.env.OLLAMA_MODEL?.trim() || 'qwen2.5:3b',
          messages: [
            { role: 'system', content: systemMsg },
            { role: 'user', content: userMsg },
          ],
          temperature: 0.1,
        }),
        signal: AbortSignal.timeout(20000),
      })
      if (oRes.ok) {
        const oData = await oRes.json()
        const routed = parseClassification(oData.choices?.[0]?.message?.content?.trim() || '', 'Oracle Ollama Classification')
        if (routed) return routed
      }
    } catch (err) {
      console.warn('[analyzeAndRouteTicket] Oracle Ollama fallback to Gemini:', err)
    }
  }

  const geminiApiKey = process.env.GEMINI_API_KEY?.trim()
  if (geminiApiKey && brandsList.length > 0) {
    try {
      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${systemMsg}\n\n${userMsg}` }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
          }),
          signal: AbortSignal.timeout(10000),
        }
      )
      if (gRes.ok) {
        const gData = await gRes.json()
        const routed = parseClassification(gData.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '', 'Gemini AI Classification')
        if (routed) return routed
      }
    } catch (err) {
      console.warn('[analyzeAndRouteTicket] Gemini fallback to Groq:', err)
    }
  }

  const groqApiKey = process.env.GROQ_API_KEY?.trim()
  if (groqApiKey && brandsList.length > 0) {
    for (const model of ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b']) {
      try {
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${groqApiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: systemMsg },
              { role: 'user', content: userMsg },
            ],
            temperature: 0.1,
            max_tokens: 300,
          }),
          signal: AbortSignal.timeout(10000),
        })

        if (response.ok) {
          const json = await response.json()
          const routed = parseClassification(json.choices?.[0]?.message?.content?.trim() || '', 'Groq AI Classification')
          if (routed) return routed
        }
      } catch (groqErr) {
        console.warn('[analyzeAndRouteTicket] Groq routing fallback:', groqErr)
      }
    }
  }

  // 3. Fallback: Direct Substring Catalog Matching
  for (const prod of productsList) {
    if (prod.name && prod.name.length > 2 && contentText.includes(prod.name.toLowerCase())) {
      return {
        isDeveloperProductIssue: true,
        brandId: prod.brand_id,
        productId: prod.id,
        confidence: 0.85,
        reasoning: `Catalog match: product "${prod.name}"`,
        routingSource: 'CATALOG_MATCH',
      }
    }
  }

  for (const b of brandsList) {
    if (b.name && b.name.length > 2 && contentText.includes(b.name.toLowerCase())) {
      return {
        isDeveloperProductIssue: true,
        brandId: b.id,
        productId: null,
        confidence: 0.8,
        reasoning: `Catalog match: brand "${b.name}"`,
        routingSource: 'CATALOG_MATCH',
      }
    }
  }

  return {
    isDeveloperProductIssue: false,
    brandId: null,
    productId: null,
    confidence: 1.0,
    reasoning: 'Platform inquiry',
    routingSource: 'NONE',
  }
}
