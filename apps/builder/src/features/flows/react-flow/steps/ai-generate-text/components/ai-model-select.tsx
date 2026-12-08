"use client"

import type { AIProvider } from "@chatbotx.io/ai"
import {
  claudeModelOptions,
  deepseekModelOptions,
  geminiModelOptions,
  museModelOptions,
  openaiModelOptions,
  openrouterModelOptions,
} from "@chatbotx.io/ai"
import type {
  SelectFieldProps,
  SelectOption,
} from "@chatbotx.io/ui/components/form/select-field"
import { useTranslations } from "next-intl"
import { useMemo } from "react"
import type { FieldValues } from "react-hook-form"
import { ModelPickerField } from "@/features/ai-agents/components/agent-model-fields"
import { useAIProviderModels } from "@/features/ai-agents/hooks/use-ai-provider-models"
import { useWorkspaceId } from "@/hooks/routing"

const fallbackModelOptions: Record<AIProvider, SelectOption[]> = {
  openai: openaiModelOptions,
  claude: claudeModelOptions,
  gemini: geminiModelOptions,
  deepseek: deepseekModelOptions,
  openrouter: openrouterModelOptions,
  muse: museModelOptions,
}

type AIModelSelectProps = SelectFieldProps<FieldValues> & {
  provider: AIProvider | "openaiCompatible"
}

export const AIModelSelect = (props: AIModelSelectProps) => {
  const { provider, name, label, required } = props
  const t = useTranslations()
  const workspaceId = useWorkspaceId()
  const { data: liveModels } = useAIProviderModels(workspaceId)

  const options = useMemo(() => {
    if (provider === "openaiCompatible") {
      return []
    }
    return (
      liveModels?.providers[provider] ?? fallbackModelOptions[provider] ?? []
    )
  }, [liveModels, provider])

  return (
    <ModelPickerField
      defaultCustom={provider === "openaiCompatible"}
      label={label ?? t("fields.model.label")}
      name={name}
      options={options}
      required={required}
    />
  )
}
