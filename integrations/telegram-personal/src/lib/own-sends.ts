/** How long a sent message key is remembered to skip its echo. */
export const OWN_SEND_TTL_SECONDS = 10 * 60

/**
 * Ephemeral-store key for a message ChatbotX sent (`<threadId>:<msgId>`), so
 * the incoming listener skips our own echo.
 */
export const ownSendKey = (threadId: string, msgId: string): string =>
  `own:${threadId}:${msgId}`
