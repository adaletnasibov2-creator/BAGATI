import { z } from "zod";

/**
 * Validation of Store.freeDeliveryThreshold (seller and admin store form). DELIVERY-OUT-OF-PAYMENT-1: it is information
 * only (lib/delivery-text.ts); there is no function any more that adds delivery to an amount, and Store.deliveryFee is unused.
 */
export const deliveryAmountSchema = z.union([z.string().trim().min(1), z.number()])
  .transform(Number)
  .pipe(z.number()
    .finite()
    .min(0)
    .max(9_999_999_999.99)
    .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, "Məbləğ ən çox iki onluq rəqəm daşıya bilər"));
