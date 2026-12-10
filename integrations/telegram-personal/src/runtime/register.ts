import { registerTelegramMtClientFactory } from "../lib/mtcute-factory"
import { createMtClient } from "../lib/mtcute-runtime"

registerTelegramMtClientFactory(createMtClient)
