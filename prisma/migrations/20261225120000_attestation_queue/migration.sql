-- Queue of checked tasks waiting to be recorded on-chain. Additive only: existing rows keep a null
-- status, so they are never sent.
ALTER TABLE "AttestationRecord" ADD COLUMN "status" TEXT;
ALTER TABLE "AttestationRecord" ADD COLUMN "reason" TEXT;
ALTER TABLE "AttestationRecord" ADD COLUMN "contractAddress" TEXT;
ALTER TABLE "AttestationRecord" ADD COLUMN "requestedAt" TIMESTAMP(3);
ALTER TABLE "AttestationRecord" ADD COLUMN "sentAt" TIMESTAMP(3);
ALTER TABLE "AttestationRecord" ADD COLUMN "sends" INTEGER DEFAULT 0;

-- CreateIndex
CREATE INDEX "AttestationRecord_status_requestedAt_idx" ON "AttestationRecord"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "AttestationRecord_sentAt_idx" ON "AttestationRecord"("sentAt");

-- CreateTable: which request may send from the submitting wallet right now.
CREATE TABLE "SubmitterLease" (
    "id" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SubmitterLease_pkey" PRIMARY KEY ("id")
);
