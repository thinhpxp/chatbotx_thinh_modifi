CREATE TYPE "groupAiTriggerMode" AS ENUM('mention_or_prefix', 'all', 'off');--> statement-breakpoint
CREATE TYPE "groupReceiveMode" AS ENUM('all', 'allowlist', 'off');--> statement-breakpoint
CREATE TYPE "channelGroupMemberRole" AS ENUM('owner', 'admin', 'member');--> statement-breakpoint
CREATE TYPE "contactKind" AS ENUM('contact', 'group');--> statement-breakpoint
CREATE TABLE "ChannelGroup" (
	"id" bigint PRIMARY KEY,
	"createdAt" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"workspaceId" bigint NOT NULL,
	"inboxId" bigint NOT NULL,
	"channel" text NOT NULL,
	"sourceId" text NOT NULL,
	"name" text NOT NULL,
	"avatar" text,
	"memberCount" integer DEFAULT 0 NOT NULL,
	"aiTriggerMode" "groupAiTriggerMode" DEFAULT 'mention_or_prefix'::"groupAiTriggerMode" NOT NULL,
	"aiTriggerPrefixes" jsonb,
	"isAllowed" boolean DEFAULT true NOT NULL,
	"lastSyncedAt" timestamp(6) with time zone,
	"metadata" jsonb
);
--> statement-breakpoint
CREATE TABLE "ChannelGroupMember" (
	"id" bigint PRIMARY KEY,
	"createdAt" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"workspaceId" bigint NOT NULL,
	"groupId" bigint NOT NULL,
	"externalUserId" text NOT NULL,
	"displayName" text NOT NULL,
	"zaloName" text,
	"avatar" text,
	"role" "channelGroupMemberRole" DEFAULT 'member'::"channelGroupMemberRole" NOT NULL,
	"linkedContactId" bigint,
	"lastSeenAt" timestamp(6) with time zone,
	"leftAt" timestamp(6) with time zone
);
--> statement-breakpoint
ALTER TABLE "Contact" ADD COLUMN "kind" "contactKind" DEFAULT 'contact'::"contactKind" NOT NULL;--> statement-breakpoint
ALTER TABLE "Conversation" ADD COLUMN "groupId" bigint;--> statement-breakpoint
ALTER TABLE "IntegrationZaloPersonal" ADD COLUMN "groupReceiveMode" "groupReceiveMode" DEFAULT 'all'::"groupReceiveMode" NOT NULL;--> statement-breakpoint
ALTER TABLE "IntegrationZaloPersonal" ADD COLUMN "groupAiTriggerMode" "groupAiTriggerMode" DEFAULT 'mention_or_prefix'::"groupAiTriggerMode" NOT NULL;--> statement-breakpoint
ALTER TABLE "IntegrationZaloPersonal" ADD COLUMN "groupAiTriggerPrefixes" jsonb DEFAULT '["/ai","/bot","!bot"]' NOT NULL;--> statement-breakpoint
CREATE INDEX "ChannelGroup_workspaceId_idx" ON "ChannelGroup" ("workspaceId");--> statement-breakpoint
CREATE INDEX "ChannelGroup_inboxId_idx" ON "ChannelGroup" ("inboxId");--> statement-breakpoint
CREATE UNIQUE INDEX "ChannelGroup_inboxId_sourceId_key" ON "ChannelGroup" ("inboxId","sourceId");--> statement-breakpoint
CREATE INDEX "ChannelGroupMember_workspaceId_idx" ON "ChannelGroupMember" ("workspaceId");--> statement-breakpoint
CREATE INDEX "ChannelGroupMember_groupId_idx" ON "ChannelGroupMember" ("groupId");--> statement-breakpoint
CREATE UNIQUE INDEX "ChannelGroupMember_groupId_externalUserId_key" ON "ChannelGroupMember" ("groupId","externalUserId");--> statement-breakpoint
CREATE INDEX "ChannelGroupMember_workspaceId_externalUserId_idx" ON "ChannelGroupMember" ("workspaceId","externalUserId");--> statement-breakpoint
CREATE INDEX "ChannelGroupMember_linkedContactId_idx" ON "ChannelGroupMember" ("linkedContactId") WHERE "linkedContactId" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_contact_workspace_kind_created_at" ON "Contact" ("workspaceId","kind","createdAt");--> statement-breakpoint
CREATE INDEX "Conversation_groupId_idx" ON "Conversation" ("groupId") WHERE "groupId" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "ChannelGroup" ADD CONSTRAINT "ChannelGroup_workspaceId_Workspace_id_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ChannelGroup" ADD CONSTRAINT "ChannelGroup_inboxId_Inbox_id_fkey" FOREIGN KEY ("inboxId") REFERENCES "Inbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ChannelGroupMember" ADD CONSTRAINT "ChannelGroupMember_workspaceId_Workspace_id_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ChannelGroupMember" ADD CONSTRAINT "ChannelGroupMember_groupId_ChannelGroup_id_fkey" FOREIGN KEY ("groupId") REFERENCES "ChannelGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ChannelGroupMember" ADD CONSTRAINT "ChannelGroupMember_linkedContactId_Contact_id_fkey" FOREIGN KEY ("linkedContactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_groupId_ChannelGroup_id_fkey" FOREIGN KEY ("groupId") REFERENCES "ChannelGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;