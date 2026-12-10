export const TELEGRAM_PERSONAL_SETTINGS_SEGMENT = "telegramPersonal"
export const TELEGRAM_PERSONAL_CONNECT_PARAM = "connect"

export const telegramPersonalSettingsPath = (
  workspaceId: string,
  options?: { connect?: boolean },
): string => {
  const base = `/space/${workspaceId}/settings/channels/${TELEGRAM_PERSONAL_SETTINGS_SEGMENT}`
  return options?.connect
    ? `${base}?${TELEGRAM_PERSONAL_CONNECT_PARAM}=1`
    : base
}
