-- Cupons de desconto no agendamento (site e recepção).
CREATE TYPE "CouponKind" AS ENUM ('PERCENT', 'AMOUNT');

CREATE TABLE "Coupon" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "CouponKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "validUntil" TEXT,
    "maxUses" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");

ALTER TABLE "Appointment" ADD COLUMN "couponId" TEXT;
ALTER TABLE "Appointment" ADD COLUMN "couponCode" TEXT;
ALTER TABLE "Appointment" ADD COLUMN "couponDiscountCents" INTEGER;
CREATE INDEX "Appointment_couponId_idx" ON "Appointment"("couponId");
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE SET NULL ON UPDATE CASCADE;
