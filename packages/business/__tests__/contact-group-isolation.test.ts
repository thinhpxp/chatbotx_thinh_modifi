import { PgDialect } from "drizzle-orm/pg-core"
import { describe, expect, it } from "vitest"
import { macTrackingService } from "@chatbotx.io/analytics"
import {
  contactInboxIsRealContactSQL,
} from "@chatbotx.io/database/queries"
import { buildContactListWhere } from "@chatbotx.io/database/repositories"

describe("contact group anchor isolation", () => {
  it("always constrains buildContactListWhere to kind = contact", () => {
    const where = buildContactListWhere({
      workspaceId: "ws-1",
      includeEmailAndPhone: true,
    })

    expect(where).toMatchObject({
      workspaceId: "ws-1",
      kind: "contact",
    })
  })

  it("exposes contactInboxIsRealContactSQL checking Contact.kind = 'contact'", () => {
    const rendered = new PgDialect().sqlToQuery(contactInboxIsRealContactSQL())
    expect(rendered.sql).toContain('"Contact"."kind"')
    expect(rendered.sql).toContain("'contact'")
  })

  it("skips MAC tracking for group conversations", async () => {
    const deltas = await macTrackingService.trackMessageIn([
      {
        workspaceId: "ws-1",
        contactId: "c-group",
        contactInboxId: "ci-group",
        inboxId: "inb-1",
        occurredAt: new Date("2026-12-08T10:00:00Z"),
        sourceId: "m-1",
        isGroup: true,
      } as never,
    ])
    expect(deltas.size).toBe(0)
  })
})
