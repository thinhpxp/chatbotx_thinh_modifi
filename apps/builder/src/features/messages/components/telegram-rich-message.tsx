"use client"

import { Badge } from "@chatbotx.io/ui/components/ui/badge"
import { Button, buttonVariants } from "@chatbotx.io/ui/components/ui/button"
import { cn } from "@chatbotx.io/ui/lib/utils"
import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  CreditCardIcon,
  ExternalLinkIcon,
  FileIcon,
  Gamepad2Icon,
  ImageIcon,
  Loader2Icon,
  MicIcon,
  MusicIcon,
  QuoteIcon,
  SendIcon,
  SparklesIcon,
  StickerIcon,
  VideoIcon,
} from "lucide-react"
import Image from "next/image"
import { useTranslations } from "next-intl"
import { useAction } from "next-safe-action/hooks"
import { Fragment, type ReactNode, useState } from "react"
import { toast } from "sonner"
import { useCopyToClipboard } from "usehooks-ts"
import type { AttachmentResource } from "@/features/attachments/schema/resource"
import { useAttachmentUrl } from "@/features/attachments/utils"
import { pressTelegramCallbackAction } from "../actions/press-telegram-callback.action"
import {
  buildTelegramRenderedBlocks,
  type TelegramMentionSpan,
  type TelegramQuoteMediaKind,
  type TelegramQuoteMeta,
  type TelegramRenderedBlock,
  type TelegramRenderedSlice,
  type TelegramRichButton,
  type TelegramRichEntity,
  type TelegramRichMarkup,
  toSafeTelegramHref,
} from "../lib/telegram-rich-content"

function SpoilerSlice({ children }: { children: ReactNode }) {
  const t = useTranslations("messages")
  const [revealed, setRevealed] = useState(false)
  return (
    <button
      aria-label={revealed ? undefined : t("telegramRevealSpoiler")}
      className={cn(
        "inline cursor-pointer rounded px-0.5 text-left transition-all",
        revealed
          ? "bg-foreground/5"
          : "select-none bg-foreground/20 text-transparent blur-[3px] hover:bg-foreground/25",
      )}
      onClick={(event) => {
        event.stopPropagation()
        setRevealed((prev) => !prev)
      }}
      title={revealed ? undefined : t("telegramRevealSpoiler")}
      type="button"
    >
      {children}
    </button>
  )
}

function renderSliceNode(
  slice: TelegramRenderedSlice,
  isOutgoing: boolean,
): ReactNode {
  let content: ReactNode = slice.text

  if (slice.code) {
    content = (
      <code className="rounded bg-foreground/10 px-1 font-mono text-[0.9em]">
        {content}
      </code>
    )
  }
  if (slice.bold) {
    content = <strong className="font-bold">{content}</strong>
  }
  if (slice.italic) {
    content = <em className="italic">{content}</em>
  }
  if (slice.underline) {
    content = <span className="underline">{content}</span>
  }
  if (slice.strikethrough) {
    content = <s className="line-through">{content}</s>
  }
  if (slice.botCommand && !slice.href) {
    content = (
      <span
        className={cn(
          "rounded px-1 font-mono text-[0.95em]",
          isOutgoing
            ? "bg-primary-foreground/20 font-medium text-primary-foreground ring-1 ring-primary-foreground/30 ring-inset"
            : "bg-blue-500/10 text-blue-600 dark:text-blue-300",
        )}
      >
        {content}
      </span>
    )
  } else if ((slice.mentionUid || slice.hashtag) && !slice.href) {
    content = (
      <span
        className={cn(
          "rounded px-1",
          isOutgoing
            ? "bg-primary-foreground/20 font-semibold text-primary-foreground ring-1 ring-primary-foreground/35 ring-inset"
            : "bg-blue-500/15 font-medium text-blue-600 dark:text-blue-300",
        )}
      >
        {content}
      </span>
    )
  }

  if (slice.href) {
    content = (
      <a
        className={cn(
          "underline decoration-current/60 underline-offset-2 hover:opacity-80",
          isOutgoing
            ? "text-primary-foreground"
            : "text-blue-600 dark:text-blue-400",
        )}
        href={slice.href}
        rel="noopener noreferrer"
        target="_blank"
        title={slice.href}
      >
        {content}
      </a>
    )
  }

  if (slice.spoiler) {
    content = <SpoilerSlice>{content}</SpoilerSlice>
  }

  return content
}

function renderBlock(
  block: TelegramRenderedBlock,
  isOutgoing: boolean,
): ReactNode {
  const children = block.slices.map((slice) => (
    <Fragment key={slice.key}>{renderSliceNode(slice, isOutgoing)}</Fragment>
  ))

  if (block.blockType === "pre") {
    return (
      <code className="my-1 block overflow-x-auto whitespace-pre-wrap rounded bg-foreground/10 p-2 font-mono text-xs">
        {block.language && (
          <span className="mb-1 block font-sans text-[10px] uppercase tracking-wide opacity-60">
            {block.language}
          </span>
        )}
        {children}
      </code>
    )
  }

  if (block.blockType === "blockquote") {
    return (
      <span className="my-0.5 block border-current/40 border-s-2 ps-2 opacity-90">
        {children}
      </span>
    )
  }

  return children
}

export function TelegramFormattedText({
  text,
  entities,
  mentions = [],
  isOutgoing = false,
}: {
  text: string
  entities: readonly TelegramRichEntity[]
  mentions?: readonly TelegramMentionSpan[]
  isOutgoing?: boolean
}) {
  const blocks = buildTelegramRenderedBlocks(text, entities, mentions)
  return (
    <>
      {blocks.map((block) => (
        <Fragment key={block.key}>{renderBlock(block, isOutgoing)}</Fragment>
      ))}
    </>
  )
}

export function TelegramBotBadge({ label }: { label?: string }) {
  const t = useTranslations("messages")
  return (
    <Badge
      className="h-4 gap-1 px-1.5 py-0 font-medium text-[10px]"
      variant="secondary"
    >
      <BotIcon aria-hidden className="size-2.5 shrink-0" />
      <span>{label ?? t("telegramBot")}</span>
    </Badge>
  )
}

const variantButtonClass = (
  variant: TelegramRichButton["variant"],
): string | undefined => {
  switch (variant) {
    case "primary":
      return "bg-primary/90 text-primary-foreground hover:bg-primary"
    case "danger":
      return "bg-destructive/90 text-destructive-foreground hover:bg-destructive"
    case "success":
      return "bg-emerald-600 text-white hover:bg-emerald-700"
    default:
      return
  }
}

function CopyKeyboardButton({ button }: { button: TelegramRichButton }) {
  const t = useTranslations("messages")
  const [, copy] = useCopyToClipboard()
  const [copied, setCopied] = useState(false)

  return (
    <Button
      className={cn(
        "h-auto min-h-8 w-full justify-center gap-1.5 whitespace-normal px-2.5 py-1.5 text-center text-xs",
        variantButtonClass(button.variant),
      )}
      onClick={() => {
        copy(button.copyText ?? button.text)
          .then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
          .catch(() => undefined)
      }}
      size="sm"
      title={t("copiedToClipboard")}
      type="button"
      variant="secondary"
    >
      {copied ? (
        <CheckIcon aria-hidden className="size-3.5 shrink-0" />
      ) : (
        <CopyIcon aria-hidden className="size-3.5 shrink-0" />
      )}
      <span className="truncate">{button.text}</span>
    </Button>
  )
}

function getButtonIcon(kind: TelegramRichButton["kind"]): ReactNode {
  switch (kind) {
    case "url":
    case "webview":
    case "url_auth":
      return <ExternalLinkIcon aria-hidden className="size-3.5 shrink-0" />
    case "switch_inline":
      return <SparklesIcon aria-hidden className="size-3.5 shrink-0" />
    case "game":
      return <Gamepad2Icon aria-hidden className="size-3.5 shrink-0" />
    case "pay":
      return <CreditCardIcon aria-hidden className="size-3.5 shrink-0" />
    case "reply_text":
      return <SendIcon aria-hidden className="size-3.5 shrink-0" />
    default:
      return null
  }
}

const quoteMediaLabelKey = (
  kind: TelegramQuoteMediaKind,
):
  | "quotedMediaPhoto"
  | "quotedMediaGif"
  | "quotedMediaVideo"
  | "quotedMediaVoice"
  | "quotedMediaAudio"
  | "quotedMediaSticker"
  | "quotedMediaFile" => {
  switch (kind) {
    case "photo":
      return "quotedMediaPhoto"
    case "gif":
      return "quotedMediaGif"
    case "video":
      return "quotedMediaVideo"
    case "voice":
      return "quotedMediaVoice"
    case "audio":
      return "quotedMediaAudio"
    case "sticker":
      return "quotedMediaSticker"
    default:
      return "quotedMediaFile"
  }
}

const renderQuoteMediaIcon = (kind: TelegramQuoteMediaKind): ReactNode => {
  switch (kind) {
    case "photo":
    case "gif":
      return <ImageIcon aria-hidden className="size-3.5 shrink-0" />
    case "video":
      return <VideoIcon aria-hidden className="size-3.5 shrink-0" />
    case "voice":
      return <MicIcon aria-hidden className="size-3.5 shrink-0" />
    case "audio":
      return <MusicIcon aria-hidden className="size-3.5 shrink-0" />
    case "sticker":
      return <StickerIcon aria-hidden className="size-3.5 shrink-0" />
    default:
      return <FileIcon aria-hidden className="size-3.5 shrink-0" />
  }
}

export function TelegramQuotePreview({
  quote,
  defaultLabel,
  jumpTitle,
  isOutgoing = false,
  thumbnailAttachment,
  onJump,
}: {
  quote: TelegramQuoteMeta
  defaultLabel: string
  jumpTitle?: string
  isOutgoing?: boolean
  thumbnailAttachment?: AttachmentResource | null
  onJump?: () => void
}) {
  const t = useTranslations("messages")
  const thumbUrl = useAttachmentUrl(thumbnailAttachment)

  let previewBody: ReactNode
  if (quote.text) {
    previewBody =
      quote.entities.length > 0 ? (
        <span className="wrap-break-word line-clamp-2 whitespace-pre-wrap text-xs opacity-90">
          <TelegramFormattedText
            entities={quote.entities}
            isOutgoing={isOutgoing}
            text={quote.text}
          />
        </span>
      ) : (
        <span className="wrap-break-word line-clamp-2 whitespace-pre-wrap text-xs opacity-85">
          {quote.text}
        </span>
      )
  } else if (quote.mediaKind) {
    previewBody = (
      <span className="inline-flex items-center gap-1 text-xs opacity-85">
        {renderQuoteMediaIcon(quote.mediaKind)}
        <span>{t(quoteMediaLabelKey(quote.mediaKind))}</span>
      </span>
    )
  } else {
    previewBody = (
      <span className="truncate text-xs opacity-75">{defaultLabel}</span>
    )
  }

  const inner = (
    <>
      {thumbUrl && (
        <Image
          alt=""
          className="size-8 shrink-0 rounded object-cover"
          height={32}
          src={thumbUrl}
          unoptimized
          width={32}
        />
      )}
      <div className="min-w-0 flex-1 text-left">
        {(quote.senderName || quote.isQuote) && (
          <div className="flex items-center justify-between gap-2">
            {quote.senderName && (
              <span
                className={cn(
                  "truncate font-semibold text-xs",
                  isOutgoing
                    ? "text-primary-foreground"
                    : "text-sky-700 dark:text-sky-300",
                )}
              >
                {quote.senderName}
              </span>
            )}
            {quote.isQuote && (
              <QuoteIcon aria-hidden className="size-3 shrink-0 opacity-65" />
            )}
          </div>
        )}
        <div className="min-w-0">{previewBody}</div>
      </div>
    </>
  )

  const containerClass = cn(
    "mb-1.5 flex w-full items-center gap-2 rounded-md border-s-[3px] px-2.5 py-1.5 text-xs transition-colors",
    isOutgoing
      ? "border-primary-foreground/75 bg-primary-foreground/15"
      : "border-sky-500 bg-sky-500/10 dark:bg-sky-400/15",
    onJump &&
      (isOutgoing
        ? "cursor-pointer hover:bg-primary-foreground/25"
        : "cursor-pointer hover:bg-sky-500/20 dark:hover:bg-sky-400/25"),
  )

  if (onJump) {
    return (
      <button
        className={containerClass}
        onClick={(event) => {
          event.stopPropagation()
          onJump()
        }}
        title={jumpTitle}
        type="button"
      >
        {inner}
      </button>
    )
  }

  return <div className={containerClass}>{inner}</div>
}

export function TelegramInteractiveKeyboard({
  markup,
  workspaceId,
  messageId,
  createdAt,
}: {
  markup: TelegramRichMarkup
  workspaceId: string
  messageId: string
  createdAt: Date
}) {
  const t = useTranslations("messages")
  const [busyData, setBusyData] = useState<string | null>(null)
  const { execute } = useAction(
    pressTelegramCallbackAction.bind(null, workspaceId),
    {
      onSuccess: ({ data }) => {
        setBusyData(null)
        if (data?.message) {
          toast.info(data.message)
        } else {
          toast.success(t("telegramCallbackSent"))
        }
        const safeUrl = data?.url ? toSafeTelegramHref(data.url) : null
        if (safeUrl) {
          window.open(safeUrl, "_blank", "noopener,noreferrer")
        }
      },
      onError: ({ error }) => {
        setBusyData(null)
        toast.error(error.serverError ?? t("unknownError"))
      },
    },
  )

  return (
    <TelegramKeyboardButtons
      busyCallbackData={busyData}
      markup={markup}
      onCallbackClick={(button) => {
        if (!button.callbackData) {
          return
        }
        setBusyData(button.callbackData)
        execute({
          messageId,
          createdAt,
          callbackData: button.callbackData,
        })
      }}
    />
  )
}

export function TelegramKeyboardButtons({
  markup,
  onCallbackClick,
  busyCallbackData,
}: {
  markup: TelegramRichMarkup
  onCallbackClick?: (button: TelegramRichButton) => void
  busyCallbackData?: string | null
}) {
  const t = useTranslations("messages")

  return (
    <div className="mt-1.5 flex w-full flex-col gap-1">
      {markup.markupType === "reply" && (
        <span className="px-0.5 text-[10px] text-muted-foreground">
          {t("telegramReplyKeyboardLabel")}
        </span>
      )}
      {markup.rows.map((row) => {
        const rowKey = row.map((b) => `${b.kind}:${b.text}`).join("|")
        return (
          <div className="grid auto-cols-fr grid-flow-col gap-1" key={rowKey}>
            {row.map((button) => {
              const key = `${rowKey}:${button.kind}:${button.text}:${button.url ?? button.callbackData ?? button.copyText ?? ""}`
              const safeUrl = button.url ? toSafeTelegramHref(button.url) : null

              if (
                safeUrl &&
                (button.kind === "url" ||
                  button.kind === "webview" ||
                  button.kind === "url_auth")
              ) {
                return (
                  <a
                    className={cn(
                      buttonVariants({ size: "sm", variant: "secondary" }),
                      "h-auto min-h-8 w-full justify-center gap-1.5 whitespace-normal px-2.5 py-1.5 text-center text-xs",
                      variantButtonClass(button.variant),
                    )}
                    href={safeUrl}
                    key={key}
                    rel="noopener noreferrer"
                    target="_blank"
                    title={safeUrl}
                  >
                    {getButtonIcon(button.kind)}
                    <span className="truncate">{button.text}</span>
                  </a>
                )
              }

              if (button.kind === "copy") {
                return <CopyKeyboardButton button={button} key={key} />
              }

              if (button.kind === "callback" && button.callbackData) {
                const isBusy = busyCallbackData === button.callbackData
                const canClick =
                  Boolean(onCallbackClick) && !button.requiresPassword
                return (
                  <Button
                    className={cn(
                      "h-auto min-h-8 w-full justify-center gap-1.5 whitespace-normal px-2.5 py-1.5 text-center text-xs",
                      variantButtonClass(button.variant),
                    )}
                    disabled={!canClick || Boolean(busyCallbackData)}
                    key={key}
                    onClick={() => onCallbackClick?.(button)}
                    size="sm"
                    title={
                      button.requiresPassword
                        ? t("telegramCallbackRequiresPassword")
                        : undefined
                    }
                    type="button"
                    variant="secondary"
                  >
                    {isBusy && (
                      <Loader2Icon
                        aria-hidden
                        className="size-3.5 shrink-0 animate-spin"
                      />
                    )}
                    <span className="truncate">{button.text}</span>
                  </Button>
                )
              }

              return (
                <Button
                  className={cn(
                    "h-auto min-h-8 w-full justify-center gap-1.5 whitespace-normal px-2.5 py-1.5 text-center text-xs opacity-85",
                    variantButtonClass(button.variant),
                  )}
                  disabled
                  key={key}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {getButtonIcon(button.kind)}
                  <span className="truncate">{button.text}</span>
                </Button>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
