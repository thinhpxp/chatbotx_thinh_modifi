"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"
import type { MessageResourceWithRelations } from "@/features/messages/schema/resource"
import type { RealtimeHandlerMap } from "@/features/realtime/types"
import { useWorkspaceRealtimeEvents } from "@/features/realtime/use-workspace-realtime-events"
import { useTenantSettings } from "@/features/tenant/tenant-settings-provider"
import { useWorkspaceId } from "@/hooks/routing"

function playNotificationTone() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!AudioCtx) {
      return
    }
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = "sine"
    osc.frequency.setValueAtTime(880, ctx.currentTime)
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.08)
    gain.gain.setValueAtTime(0.08, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.22)
    osc.onended = () => {
      ctx.close().catch(() => undefined)
    }
  } catch {
    // Ignore autoplay restrictions before user interaction
  }
}

export function BrowserMessageNotifier() {
  const router = useRouter()
  const workspaceId = useWorkspaceId()
  const { name: brandName, faviconUrl } = useTenantSettings()

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("Notification" in window) ||
      Notification.permission !== "default"
    ) {
      return
    }
    const requestOnGesture = () => {
      Notification.requestPermission().catch(() => undefined)
    }
    window.addEventListener("pointerdown", requestOnGesture, { once: true })
    return () => {
      window.removeEventListener("pointerdown", requestOnGesture)
    }
  }, [])

  const handlers: RealtimeHandlerMap = {
    messageCreated: (event) => {
      const msg = event.data as MessageResourceWithRelations
      if (msg.messageType !== "incoming" || msg.type !== "message") {
        return
      }

      const isCurrentConversation =
        !document.hidden &&
        window.location.pathname.includes("/inbox") &&
        window.location.search.includes(msg.conversationId)

      if (isCurrentConversation) {
        return
      }

      playNotificationTone()

      if (
        typeof window === "undefined" ||
        !("Notification" in window) ||
        Notification.permission !== "granted"
      ) {
        return
      }

      const body = msg.text?.trim() || "📎"
      const notification = new Notification(brandName || "ChatbotX", {
        body,
        icon: faviconUrl,
        tag: `conv-${msg.conversationId}`,
      })

      notification.onclick = () => {
        window.focus()
        if (workspaceId && msg.conversationId) {
          router.push(
            `/space/${workspaceId}/inbox?conversationId=${msg.conversationId}`,
          )
        }
        notification.close()
      }
    },
  }

  useWorkspaceRealtimeEvents(handlers)

  return null
}
