/**
 * FIRST-DAY-1: the approved texts D1-D8, word for word as in the owner-approved table, and the owner's wording rules.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_DAY_TEXT } from "../lib/first-day-text";

test("D1-D8 exactly as approved", () => {
  assert.deepEqual(FIRST_DAY_TEXT, {
    openPanel: "Satıcı panelini aç",
    openedFree: "Mağazanız ödənişsiz satış ilə açıldı.",
    required: "Məcburi",
    optional: "İstəyə bağlı",
    neededForReview: "Yoxlamaya göndərmək üçün lazım olanlar",
    adminChecks: "Administrator yoxlayır",
    productReady: "Məhsul hazırdır. Mağaza təsdiqləndikdən sonra yayımlana bilər.",
    draftsGoLive: "Mağaza təsdiqlənəndə yayıma hazır qaralamalar avtomatik yayımlanacaq.",
    importLater: "Toplu idxal mağaza təsdiqləndikdən sonra açılır.",
    firstProduct: "İlk məhsulunuzu 3 addımda əlavə edin: şəkil, qiymət, kateqoriya.",
    addProduct: "Məhsul əlavə et",
  });
});

test("owner rules: no return / refund wording, no plan names, no other currency", () => {
  for (const text of Object.values(FIRST_DAY_TEXT)) assert.doesNotMatch(text, /qaytar|geri ödə|dəyişdiril|abunə|paket|BASIC|PRO\b|USD|EUR|\$|€/i, text);
});
