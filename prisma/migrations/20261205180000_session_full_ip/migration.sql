-- DEVICES-2 (R4): the full client IP of a session (only from the trusted Cloudflare header; the latest one), shown to
-- admins only after the audited reveal and cleared 30 days after it was last written. Additive: existing rows get NULL
-- and are filled at their next request. Every statement can run twice safely. Run it BEFORE deploying the code.

ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "ipFull" VARCHAR(45);

-- The retention job finds the sessions whose full IP must be cleared without reading the old rows (sessions are never
-- deleted). Empty at creation, so it is built instantly.
CREATE INDEX IF NOT EXISTS "AuthSession_ipFull_expiresAt_idx" ON "AuthSession"("expiresAt") WHERE "ipFull" IS NOT NULL;
