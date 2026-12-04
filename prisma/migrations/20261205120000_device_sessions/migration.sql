-- DEVICES-1: device data for every session + blocked devices per account. Additive: existing rows are not changed
-- (old sessions keep deviceHash NULL = "Naməlum cihaz"). Every statement can run twice safely. Names and types are
-- exactly what Prisma generates for prisma/schema.prisma. Run it BEFORE deploying the code that reads it.

ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "deviceHash" VARCHAR(64);

CREATE INDEX IF NOT EXISTS "AuthSession_userId_deviceHash_idx" ON "AuthSession"("userId", "deviceHash");

CREATE TABLE IF NOT EXISTS "DeviceBlock" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceHash" VARCHAR(64) NOT NULL,
    "label" VARCHAR(120),
    "blockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blockedById" TEXT,
    "unblockedAt" TIMESTAMP(3),
    "unblockedById" TEXT,

    CONSTRAINT "DeviceBlock_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DeviceBlock_userId_deviceHash_key" ON "DeviceBlock"("userId", "deviceHash");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DeviceBlock_userId_fkey') THEN
    ALTER TABLE "DeviceBlock" ADD CONSTRAINT "DeviceBlock_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
