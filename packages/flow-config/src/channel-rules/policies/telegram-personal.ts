import { stepTypes } from "../../steps/step-action"
import { defineChannelFlowPolicy } from "./define"

/**
 * Personal Telegram accounts send regular user messages via MTProto (4096-char
 * text limit). Personal accounts do not expose Bot API inline keyboards or
 * quick replies, so media/text steps stay `noButtons`.
 */
export const telegramPersonalFlowPolicy = defineChannelFlowPolicy({
  limits: {
    buttonCount: 0,
    cardButtonCount: 0,
    buttonLabel: 20,
    text: 4096,
  },
  textFormatting: null,
  quickReplies: false,
  supported: [stepTypes.enum.sendMultipleImages, stepTypes.enum.sendGif],
  noButtons: [
    stepTypes.enum.sendText,
    stepTypes.enum.sendImage,
    stepTypes.enum.sendFile,
    stepTypes.enum.sendVideo,
    stepTypes.enum.sendAudio,
  ],
})
