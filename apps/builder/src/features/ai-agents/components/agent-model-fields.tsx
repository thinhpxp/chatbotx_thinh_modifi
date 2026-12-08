"use client"

import { aiChatProviders, openaiCompatiblePresetConfigs } from "@chatbotx.io/ai"
import { FormFieldWrapper } from "@chatbotx.io/ui/components/form/field-wrapper"
import type { SelectOption } from "@chatbotx.io/ui/components/form/select-field"
import { SliderField } from "@chatbotx.io/ui/components/form/slider-field"
import { Button } from "@chatbotx.io/ui/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@chatbotx.io/ui/components/ui/command"
import { Input } from "@chatbotx.io/ui/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@chatbotx.io/ui/components/ui/popover"
import { cn } from "@chatbotx.io/ui/lib/utils"
import {
  Check,
  ChevronsUpDown,
  ListIcon,
  PencilIcon,
  RefreshCwIcon,
} from "lucide-react"
import { useTranslations } from "next-intl"
import { useMemo, useState } from "react"
import type { FieldValues, Path } from "react-hook-form"
import { useAIProviderModels } from "@/features/ai-agents/hooks/use-ai-provider-models"
import { getAiProviderLabelKey } from "@/features/ai-agents/lib/ai-provider-label"
import type {
  CreateAIAgentRequest,
  UpdateAIAgentRequest,
} from "@/features/ai-agents/schema/action"
import type { IntegrationOpenaiCompatibleResource } from "@/features/integration-openai-compatible/schema/resource"
import { getOpenaiCompatibleIntegrationLabel } from "../openai-compatible-models"

type ModelPickerFieldProps<T extends FieldValues> = {
  name: Path<T>
  label: string
  options: SelectOption[]
  required?: boolean
  defaultCustom?: boolean
}

export function ModelPickerField<T extends FieldValues>({
  name,
  label,
  options,
  required,
  defaultCustom = false,
}: ModelPickerFieldProps<T>) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [manualMode, setManualMode] = useState(
    defaultCustom && options.length === 0,
  )

  const optionMap = useMemo(
    () => new Map(options.map((option) => [option.value, option.label])),
    [options],
  )

  const trimmedSearch = search.trim()
  const showCustomOption =
    Boolean(trimmedSearch) && !optionMap.has(trimmedSearch)

  return (
    <FormFieldWrapper<T> label={label} name={name} required={required}>
      {(field) => {
        const currentValue = typeof field.value === "string" ? field.value : ""
        const currentLabel = optionMap.get(currentValue) || currentValue
        const setModelValue = (nextValue: string) => {
          field.onChange(nextValue as T[Path<T>])
        }

        return (
          <div className="flex items-center gap-1.5">
            {manualMode ? (
              <Input
                className="flex-1"
                onBlur={field.onBlur}
                onChange={(e) => setModelValue(e.target.value)}
                placeholder="model-id"
                value={currentValue}
              />
            ) : (
              <Popover modal={true} onOpenChange={setOpen} open={open}>
                <PopoverTrigger
                  render={
                    <Button
                      aria-expanded={open}
                      aria-label={label}
                      className={cn(
                        "min-w-0 flex-1 justify-between",
                        !currentValue && "text-muted-foreground",
                      )}
                      role="combobox"
                      type="button"
                      variant="outline"
                    >
                      <span className="min-w-0 truncate">
                        {currentLabel || "Select model..."}
                      </span>
                      <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  }
                />
                <PopoverContent align="start" className="w-75 p-0">
                  <Command>
                    <CommandInput
                      className="h-9"
                      onValueChange={setSearch}
                      placeholder="Search or type model ID..."
                      value={search}
                    />
                    <CommandList>
                      <CommandEmpty>No matching model.</CommandEmpty>
                      {showCustomOption && (
                        <CommandItem
                          onSelect={() => {
                            setModelValue(trimmedSearch)
                            setSearch("")
                            setOpen(false)
                          }}
                          value={`__custom__${trimmedSearch}`}
                        >
                          <PencilIcon className="me-2 h-3.5 w-3.5 shrink-0" />
                          <span className="truncate font-mono text-xs">
                            {trimmedSearch}
                          </span>
                        </CommandItem>
                      )}
                      {options.map((option) => (
                        <CommandItem
                          key={option.value}
                          keywords={[option.label, option.value]}
                          onSelect={() => {
                            setModelValue(option.value)
                            setSearch("")
                            setOpen(false)
                          }}
                          value={option.value}
                        >
                          <span className="truncate">{option.label}</span>
                          <Check
                            className={cn(
                              "ms-auto h-4 w-4 shrink-0",
                              currentValue === option.value
                                ? "opacity-100"
                                : "opacity-0",
                            )}
                          />
                        </CommandItem>
                      ))}
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            )}
            <Button
              aria-label={manualMode ? "List" : "Custom"}
              className="shrink-0"
              onClick={() => setManualMode((prev) => !prev)}
              size="icon"
              title={manualMode ? "Choose from list" : "Enter custom model ID"}
              type="button"
              variant="outline"
            >
              {manualMode ? (
                <ListIcon className="h-4 w-4" />
              ) : (
                <PencilIcon className="h-4 w-4" />
              )}
            </Button>
          </div>
        )
      }}
    </FormFieldWrapper>
  )
}

type AgentModelFieldsProps = {
  workspaceId: string
  modelFields: Array<
    { id: string } & NonNullable<UpdateAIAgentRequest["models"]>[number]
  >
  openaiCompatibleIntegrations: IntegrationOpenaiCompatibleResource[]
}

export function AgentModelFields({
  workspaceId,
  modelFields,
  openaiCompatibleIntegrations,
}: AgentModelFieldsProps) {
  const t = useTranslations()
  const {
    data: liveModels,
    refresh,
    isRefreshing,
  } = useAIProviderModels(workspaceId)

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-muted-foreground text-xs">
          {t("fields.model.label")}
        </span>
        <Button
          aria-label={t("analytics.refresh")}
          className="h-7 gap-1 px-2 text-xs"
          disabled={isRefreshing}
          onClick={() => {
            refresh()
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          <RefreshCwIcon
            className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")}
          />
          {t("analytics.refresh")}
        </Button>
      </div>

      {modelFields.map((field, index) => {
        if ("kind" in field) {
          const integration = openaiCompatibleIntegrations.find(
            (item) => item.id === field.integrationId,
          )
          const presetConfig = integration
            ? openaiCompatiblePresetConfigs[
                integration.preset as keyof typeof openaiCompatiblePresetConfigs
              ]
            : undefined
          const providerLabel = integration
            ? getOpenaiCompatibleIntegrationLabel(integration)
            : t("openaiCompatible.provider")
          const label = `${providerLabel} ${t("fields.model.label")}`
          const liveOptions =
            liveModels?.openaiCompatible[field.integrationId] ?? []
          const options =
            liveOptions.length > 0
              ? liveOptions
              : (presetConfig?.modelOptions ?? [])

          return (
            <ModelPickerField<CreateAIAgentRequest>
              defaultCustom={options.length === 0}
              key={field.id}
              label={label}
              name={`models.${index}.model`}
              options={options}
              required
            />
          )
        }

        const provider = aiChatProviders.find(
          (item) => item.provider === field.provider,
        )
        if (!provider) {
          return null
        }

        const options =
          liveModels?.providers[provider.provider] ?? provider.modelOptions

        return (
          <ModelPickerField<CreateAIAgentRequest>
            key={field.id}
            label={`${t(getAiProviderLabelKey(provider.provider))} ${t("fields.model.label")}`}
            name={`models.${index}.model`}
            options={options}
            required
          />
        )
      })}

      <SliderField
        label={t("fields.temperature.label")}
        max={2}
        min={0}
        name="temperature"
        step={0.1}
      />

      <SliderField
        label={t("fields.maxOutputTokens.label")}
        max={32_768}
        min={1}
        name="maxOutputTokens"
        step={1}
      />
    </>
  )
}
