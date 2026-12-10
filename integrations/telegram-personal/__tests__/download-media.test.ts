import { describe, expect, it, vi } from "vitest"
import {
  downloadTelegramFileWithTimeout,
  extractTelegramFileDcId,
} from "../src/lib/download-media"

const SAMPLE_DC5_FILE_ID =
  "AgACAgUAAx0CSbW0BwABPk3RaxmmtsMHH0gVCw8Vqj7V9fSY60UAAkAYaxt5tNFU0KHBws75_ZIBAAMCAAN4AAM6BA"

describe("telegram-personal bounded media downloads", () => {
  it("extracts dcId from serialized Telegram fileId strings", () => {
    expect(extractTelegramFileDcId(SAMPLE_DC5_FILE_ID)).toBe(5)
    expect(extractTelegramFileDcId("")).toBeUndefined()
    expect(extractTelegramFileDcId("not-a-valid-file-id")).toBeUndefined()
  })

  it("forwards dcId, fileSize, stallTimeout, and abortSignal to downloadAsBuffer", async () => {
    const downloadAsBuffer = vi
      .fn()
      .mockResolvedValue(new Uint8Array([1, 2, 3, 4]))

    const buf = await downloadTelegramFileWithTimeout(
      { downloadAsBuffer },
      SAMPLE_DC5_FILE_ID,
      { fileSize: 18_054, timeoutMs: 5000, stallTimeoutMs: 3000 },
    )

    expect([...buf]).toEqual([1, 2, 3, 4])
    expect(downloadAsBuffer).toHaveBeenCalledWith(
      SAMPLE_DC5_FILE_ID,
      expect.objectContaining({
        dcId: 5,
        fileSize: 18_054,
        stallTimeout: 3000,
        abortSignal: expect.any(AbortSignal),
      }),
    )
  })

  it("aborts and rejects when downloadAsBuffer hangs indefinitely on -503 retries", async () => {
    let observedSignal: AbortSignal | undefined
    const downloadAsBuffer = vi.fn().mockImplementation((_loc, params) => {
      observedSignal = params?.abortSignal
      return new Promise<Uint8Array>(() => {
        // Simulates mtcute's infinite -503 upload.getFile retry loop.
      })
    })

    await expect(
      downloadTelegramFileWithTimeout(
        { downloadAsBuffer },
        SAMPLE_DC5_FILE_ID,
        { timeoutMs: 40, stallTimeoutMs: 30 },
      ),
    ).rejects.toThrow("Telegram media download timed out after 40ms")

    expect(observedSignal?.aborted).toBe(true)
  })
})
