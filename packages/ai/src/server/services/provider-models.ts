import { integrationOpenaiCompatibleService } from "@chatbotx.io/business"
import { invalidateCacheKeys, withCache } from "@chatbotx.io/redis"
import { secretTextAuthSchema } from "@chatbotx.io/sdk"
import { logger } from "../../logger"
import { type AiChatModelOption, aiChatProviders } from "../../models/registry"
import { type AIProvider, aiProviders } from "../../schemas"
import { getCachedAIIntegration } from "../cache"

const PROVIDER_MODELS_CACHE_TTL_SECONDS = 2 * 60
const PROVIDER_FETCH_TIMEOUT_MS = 5000

const OPENAI_EXCLUDED_PATTERN =
  /(embedding|whisper|tts|dall-e|moderation|realtime|audio|transcribe|sora|image)/i
const GEMINI_MODEL_PREFIX_RE = /^models\//

export type WorkspaceProviderModelsResult = {
  providers: Record<AIProvider, AiChatModelOption[]>
  openaiCompatible: Record<string, AiChatModelOption[]>
  fetchedProviders: AIProvider[]
}

export const getProviderModelsCacheKey = (workspaceId: string) =>
  `ai-provider-models:${workspaceId}`

export const invalidateProviderModelsCache = (workspaceId: string) =>
  invalidateCacheKeys([getProviderModelsCacheKey(workspaceId)])

async function fetchJsonWithTimeout(
  url: string,
  headers?: Record<string, string>,
): Promise<unknown> {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(PROVIDER_FETCH_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`)
  }
  return await response.json()
}

function dedupeModelOptions(
  primary: AiChatModelOption[],
  fallback: AiChatModelOption[],
): AiChatModelOption[] {
  const seen = new Set<string>()
  const merged: AiChatModelOption[] = []
  for (const option of [...primary, ...fallback]) {
    const value = option.value.trim()
    if (!value || seen.has(value)) {
      continue
    }
    seen.add(value)
    merged.push({ label: option.label || value, value })
  }
  return merged
}

function parseOpenAIStyleModels(
  payload: unknown,
  filterFn?: (id: string) => boolean,
): AiChatModelOption[] {
  const items = (payload as { data?: Array<{ id?: unknown; name?: unknown }> })
    ?.data
  if (!Array.isArray(items)) {
    return []
  }
  return items
    .map((item) => {
      const id = typeof item.id === "string" ? item.id.trim() : ""
      if (!id || (filterFn && !filterFn(id))) {
        return null
      }
      const name =
        typeof item.name === "string" && item.name.trim()
          ? item.name.trim()
          : id
      return {
        value: id,
        label: name === id ? id : `${name} (${id})`,
      }
    })
    .filter((item): item is AiChatModelOption => item !== null)
}

function parseGeminiModels(payload: unknown): AiChatModelOption[] {
  const models = (
    payload as {
      models?: Array<{
        name?: unknown
        displayName?: unknown
        supportedGenerationMethods?: unknown
      }>
    }
  )?.models
  if (!Array.isArray(models)) {
    return []
  }
  return models
    .map((item) => {
      const rawName = typeof item.name === "string" ? item.name.trim() : ""
      const methods = Array.isArray(item.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : []
      if (!(rawName && methods.includes("generateContent"))) {
        return null
      }
      const value = rawName.replace(GEMINI_MODEL_PREFIX_RE, "")
      const displayName =
        typeof item.displayName === "string" ? item.displayName.trim() : ""
      return {
        value,
        label:
          displayName && displayName !== value
            ? `${displayName} (${value})`
            : value,
      }
    })
    .filter((item): item is AiChatModelOption => item !== null)
}

function parseAnthropicModels(payload: unknown): AiChatModelOption[] {
  const items = (
    payload as { data?: Array<{ id?: unknown; display_name?: unknown }> }
  )?.data
  if (!Array.isArray(items)) {
    return []
  }
  return items
    .map((item) => {
      const id = typeof item.id === "string" ? item.id.trim() : ""
      if (!id) {
        return null
      }
      const displayName =
        typeof item.display_name === "string" ? item.display_name.trim() : ""
      return {
        value: id,
        label:
          displayName && displayName !== id ? `${displayName} (${id})` : id,
      }
    })
    .filter((item): item is AiChatModelOption => item !== null)
}

async function fetchModelsForBuiltinProvider(
  provider: AIProvider,
  apiKey: string,
): Promise<AiChatModelOption[]> {
  switch (provider) {
    case aiProviders.enum.gemini: {
      const data = await fetchJsonWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(apiKey)}`,
      )
      return parseGeminiModels(data)
    }
    case aiProviders.enum.openai: {
      const data = await fetchJsonWithTimeout(
        "https://api.openai.com/v1/models",
        { Authorization: `Bearer ${apiKey}` },
      )
      return parseOpenAIStyleModels(
        data,
        (id) => !OPENAI_EXCLUDED_PATTERN.test(id),
      ).sort((a, b) => a.value.localeCompare(b.value))
    }
    case aiProviders.enum.claude: {
      const data = await fetchJsonWithTimeout(
        "https://api.anthropic.com/v1/models?limit=100",
        {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
      )
      return parseAnthropicModels(data)
    }
    case aiProviders.enum.deepseek: {
      const data = await fetchJsonWithTimeout(
        "https://api.deepseek.com/models",
        { Authorization: `Bearer ${apiKey}` },
      )
      return parseOpenAIStyleModels(data)
    }
    case aiProviders.enum.openrouter: {
      const data = await fetchJsonWithTimeout(
        "https://openrouter.ai/api/v1/models",
        { Authorization: `Bearer ${apiKey}` },
      )
      return parseOpenAIStyleModels(data)
    }
    case aiProviders.enum.muse:
      return []
    default:
      return []
  }
}

async function fetchModelsForOpenaiCompatible(
  baseURL: string,
  apiKey?: string,
): Promise<AiChatModelOption[]> {
  const normalizedBase = baseURL.endsWith("/") ? baseURL : `${baseURL}/`
  const modelsUrl = new URL("models", normalizedBase).toString()
  const data = await fetchJsonWithTimeout(
    modelsUrl,
    apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
  )
  return parseOpenAIStyleModels(data)
}

async function loadWorkspaceProviderModels(
  workspaceId: string,
): Promise<WorkspaceProviderModelsResult> {
  const providers = {} as Record<AIProvider, AiChatModelOption[]>
  const fetchedProviders: AIProvider[] = []

  await Promise.all(
    aiChatProviders.map(async (entry) => {
      const fallback = entry.modelOptions
      try {
        const integration = await getCachedAIIntegration({
          workspaceId,
          provider: entry.provider,
        })
        const authParsed = integration
          ? secretTextAuthSchema.safeParse(integration.auth)
          : null
        const apiKey = authParsed?.success ? authParsed.data.secretText : ""
        if (!apiKey) {
          providers[entry.provider] = fallback
          return
        }
        const live = await fetchModelsForBuiltinProvider(entry.provider, apiKey)
        if (live.length > 0) {
          fetchedProviders.push(entry.provider)
          providers[entry.provider] = dedupeModelOptions(live, fallback)
        } else {
          providers[entry.provider] = fallback
        }
      } catch (err) {
        logger.warn(
          { err, workspaceId, provider: entry.provider },
          "Failed to fetch live models from AI provider",
        )
        providers[entry.provider] = fallback
      }
    }),
  )

  const openaiCompatible: Record<string, AiChatModelOption[]> = {}
  try {
    const compatList =
      await integrationOpenaiCompatibleService.listByWorkspaceId(workspaceId)
    await Promise.all(
      compatList
        .filter((item) => item.enabled)
        .map(async (item) => {
          try {
            const authParsed = secretTextAuthSchema.safeParse(item.auth)
            const apiKey = authParsed.success
              ? authParsed.data.secretText
              : undefined
            const live = await fetchModelsForOpenaiCompatible(
              item.baseURL,
              apiKey,
            )
            if (live.length > 0) {
              openaiCompatible[item.id] = live
            }
          } catch (err) {
            logger.warn(
              { err, workspaceId, integrationId: item.id },
              "Failed to fetch live models from OpenAI-compatible provider",
            )
          }
        }),
    )
  } catch (err) {
    logger.warn(
      { err, workspaceId },
      "Failed to list OpenAI-compatible integrations for model discovery",
    )
  }

  return { providers, openaiCompatible, fetchedProviders }
}

export async function listWorkspaceProviderModels(props: {
  workspaceId: string
  refresh?: boolean
}): Promise<WorkspaceProviderModelsResult> {
  if (props.refresh) {
    await invalidateProviderModelsCache(props.workspaceId)
  }
  return await withCache(
    getProviderModelsCacheKey(props.workspaceId),
    () => loadWorkspaceProviderModels(props.workspaceId),
    { ttl: PROVIDER_MODELS_CACHE_TTL_SECONDS },
  )
}
