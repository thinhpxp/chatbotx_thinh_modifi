ALTER TYPE "coexistChannel" ADD VALUE 'telegramPersonal';--> statement-breakpoint
CREATE TABLE "IntegrationTelegramPersonal" (
	"id" bigint PRIMARY KEY,
	"createdAt" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"auth" jsonb NOT NULL,
	"telegramUserId" text NOT NULL,
	"name" text NOT NULL,
	"username" text,
	"avatar" text,
	"phoneNumber" text,
	"lastError" text,
	"lastConnectedAt" timestamp(6) with time zone,
	"coexistEnabled" boolean DEFAULT false NOT NULL,
	"coexistAiReadsSyncedHistory" boolean DEFAULT false NOT NULL,
	"aiRepliesToBots" boolean DEFAULT false NOT NULL,
	"groupReceiveMode" "groupReceiveMode" DEFAULT 'all'::"groupReceiveMode" NOT NULL,
	"groupAiTriggerMode" "groupAiTriggerMode" DEFAULT 'mention_or_prefix'::"groupAiTriggerMode" NOT NULL,
	"groupAiTriggerPrefixes" jsonb DEFAULT '["/ai","/bot","!bot"]' NOT NULL,
	"workspaceId" bigint NOT NULL,
	"inboxId" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "IntegrationTelegramPersonal_workspaceId_idx" ON "IntegrationTelegramPersonal" ("workspaceId");--> statement-breakpoint
CREATE UNIQUE INDEX "IntegrationTelegramPersonal_inboxId_key" ON "IntegrationTelegramPersonal" ("inboxId");--> statement-breakpoint
CREATE UNIQUE INDEX "IntegrationTelegramPersonal_telegramUserId_key" ON "IntegrationTelegramPersonal" ("telegramUserId");--> statement-breakpoint
ALTER TABLE "IntegrationTelegramPersonal" ADD CONSTRAINT "IntegrationTelegramPersonal_workspaceId_Workspace_id_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "IntegrationTelegramPersonal" ADD CONSTRAINT "IntegrationTelegramPersonal_inboxId_Inbox_id_fkey" FOREIGN KEY ("inboxId") REFERENCES "Inbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;