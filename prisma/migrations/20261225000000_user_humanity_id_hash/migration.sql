-- One person, one wallet: a hash of the person's Humanity id (additive only; no data rewritten).
ALTER TABLE "User" ADD COLUMN "humanityIdHash" TEXT;

-- One verified wallet per person.
CREATE UNIQUE INDEX "User_humanityIdHash_key" ON "User"("humanityIdHash");
