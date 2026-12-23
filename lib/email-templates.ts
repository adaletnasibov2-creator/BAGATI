import { DELIVERY_TEXT } from "@/lib/delivery-text";
import type { SendMailOptions } from "nodemailer";
import { ORDER_NOTIFY_TEXT as NOTIFY } from "@/lib/order-notify-text";
import { PAYMENT_PAID_TEXT } from "@/lib/payment-paid-text";
import { SELLER_API_TEXT } from "@/lib/seller-api-text";
import { FIRST_DAY_TEXT } from "@/lib/first-day-text";
import { PLAN_RENEW_TEXT } from "@/lib/plan-renew-text";
import { STAFF_DEVICES_TEXT } from "@/lib/staff-devices-text";
import { ADMIN_STATUS_LABELS } from "@/lib/admin-labels";
import { SHIPMENT_STATUSES, shipmentStatusLabel, type ShipmentStatusValue } from "@/lib/shipment-tracking";

export const EMAIL_TEMPLATES = [
  "EMAIL_VERIFICATION",
  "PASSWORD_RESET",
  "WELCOME_CUSTOMER",
  "WELCOME_SELLER",
  "SELLER_APPLICATION_SUBMITTED",
  "SELLER_APPLICATION_APPROVED",
  "SELLER_APPLICATION_REJECTED",
  "STORE_REVIEW",
  "SELLER_NEW_ORDER",
  "CUSTOMER_ORDER_CONFIRMED",
  "ORDER_STATUS",
  "SHIPMENT_UPDATE",
  "SELLER_RETURN_REQUEST",
  "RETURN_STATUS",
  "SELLER_RETURN_STATUS",
  "SUBSCRIPTION_STATUS",
  "ACCOUNT_SECURITY",
  "STORE_INQUIRY",
  "SELLER_ORDER_CANCELLED",
  "SELLER_CANCELLATION_REQUEST",
  "CANCELLATION_REQUEST_DECISION",
  "MESSAGE_TO_STORE",
  "MESSAGE_TO_CUSTOMER",
  "STORE_NOTIFICATION_EMAIL_VERIFY",
  "CUSTOMER_ORDER_PROGRESS",
  "SELLER_CUSTOMER_CONFIRMED",
  // EPOINT-FIX-1 (G7, G4): one store order's Epoint payment became PAID (lib/payment-paid-notices.ts).
  "CUSTOMER_PAYMENT_RECEIVED",
  "SELLER_ORDER_PAID",
  // SELLER-API-1: a seller API key of the store was created / revoked (lib/seller-api-panel.ts; texts T16, T17).
  "SELLER_API_KEY_CREATED",
  "SELLER_API_KEY_REVOKED",
  // PLAN-RENEW-1: the paid plan ends in 7 days, 1 day or today (lib/plan-reminders.ts; texts R9, R5, R6).
  "PLAN_REMINDER",
  // ADMIN-STAFF-3: a staff member signed in from a never-seen device; to the owner (lib/staff-devices.ts; texts X4, T41, X5).
  "ADMIN_STAFF_NEW_DEVICE",
] as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number];
export type EmailPayload = Record<string, string | number | boolean | null>;

/** ORDER_STATUS payload `reason` for an order cancelled by the unpaid-order expiry (SCALE-FIX-4 B5): adds one line. */
export const ORDER_EXPIRED_UNPAID_REASON = "UNPAID_EXPIRED";

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

const value = (payload: EmailPayload, key: string, fallback = "") => String(payload[key] ?? fallback);

/**
 * EPOINT-FIX-1: the order number as the customer sees it on the site ("AB12CD34": the last 8 characters, upper case,
 * the same as the order page). A full order id is cut to it, so rows already queued with the full id are shown short
 * too; a value that is already short is kept. Used where a customer e-mail writes "Sifariş #<number>".
 */
export function shortOrderRef(raw: string): string {
  const text = raw.trim().replace(/^#/, "");
  return /^[A-Za-z0-9]{9,}$/.test(text) ? text.slice(-8).toUpperCase() : text;
}
const azn = (payload: EmailPayload, key: string) => {
  const amount = Number(payload[key]);
  return Number.isFinite(amount) ? `${amount.toFixed(2)} AZN` : "—";
};
const orderStatus = (raw: string) => ({
  NEW: "Yeni", PENDING: "Gözləyir", CONFIRMED: "Təsdiqlənib", PREPARING: "Hazırlanır", READY: "Hazırdır",
  HANDED_TO_COURIER: "Kuryerə verilib", PROCESSING: "Emal olunur", SHIPPED: "Göndərilib", DELIVERED: "Çatdırılıb",
  CANCELLED: "Ləğv edilib", RETURNED: "Qaytarılıb",
} as Record<string, string>)[raw] || "Yenilənib";
const returnStatus = (raw: string) => ({
  REQUESTED: "Sorğu yaradılıb", APPROVED: "Təsdiqlənib", REJECTED: "Rədd edilib", ITEM_RECEIVED: "Məhsul qəbul edilib",
  REFUND_PENDING: "Geri ödəniş gözləyir", REFUNDED: "Geri ödəniş tamamlanıb", EXCHANGE_PENDING: "Dəyişdirilmə gözləyir",
  EXCHANGED: "Məhsul dəyişdirilib", CANCELLED: "Ləğv edilib",
} as Record<string, string>)[raw] || "Yenilənib";
// SMALL-FIXES-2 (A): a stored status code never reaches the reader. The words are the existing ones: the subscription
// words of the seller panel (lib/admin-labels.ts) and the shipment words of lib/shipment-tracking.ts. Text that is
// already a word (older queued e-mails, other callers) passes through unchanged.
const subscriptionStatus = (raw: string) => (ADMIN_STATUS_LABELS.subscription as Record<string, readonly [string, unknown]>)[raw]?.[0] ?? raw;
const shipmentStatus = (raw: string) => ((SHIPMENT_STATUSES as readonly string[]).includes(raw) ? shipmentStatusLabel(raw as ShipmentStatusValue) : raw);

function senderDomain(from: string) {
  const address = (from.match(/<([^<>]+)>/)?.[1] ?? from).trim();
  const at = address.lastIndexOf("@");
  const domain = address.slice(at + 1).toLowerCase();
  if (at <= 0 || !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain)) {
    throw new Error("Email sender must use a fully qualified domain.");
  }
  return domain;
}

/** A single plain address safe for the Reply-To header (no display name, no CR/LF, no list), or undefined. */
export function safeReplyTo(raw: string): string | undefined {
  const address = raw.trim();
  if (!address || address.length > 254) return undefined;
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(address)) return undefined;
  return address;
}

/** An http(s) link without credentials, else null (same rule as the password-reset link). */
function safeLink(raw: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** FIRST-DAY-1 (D1): the one fixed path of the link in both approval e-mails (store, application). Usual sign-in there. */
export const SELLER_PANEL_PATH = "/vendor";

/** Only the exact panel page: no other path, query or fragment can come from a queued row. */
function sellerPanelLink(raw: string): string | null {
  const link = safeLink(raw);
  if (!link) return null;
  const url = new URL(link);
  return url.pathname === SELLER_PANEL_PATH && !url.search && !url.hash ? link : null;
}

/** SELLER_NEW_ORDER subject; the store name cannot add header lines. */
export function sellerNewOrderSubject(storeName: string, orderRef: string): string {
  return `Yeni sifariş: ${storeName} · №${orderRef}`.replace(/[\r\n]+/g, " ").slice(0, 200);
}

export function buildTransactionalEmail(template: EmailTemplate, payload: EmailPayload, from: string, to: string, messageId: string): SendMailOptions {
  let subject = "BAGATI hesab yeniləməsi";
  let lines: string[] = ["BAGATI marketplace hesabınızda yenilik var."];
  let verificationCode: string | undefined;
  let passwordResetUrl: string | undefined;
  let trackingUrl: string | undefined;
  let replyTo: string | undefined;
  let actionLink: { url: string; label: string } | undefined;
  switch (template) {
    case "EMAIL_VERIFICATION":
      verificationCode = value(payload, "code");
      if (!/^\d{6}$/.test(verificationCode)) throw new Error("Invalid verification message payload.");
      subject = "BAGATI — Email təsdiq kodunuz";
      lines = [`Hesabınızı təsdiqləmək üçün kod: ${verificationCode}`, "Kod 10 dəqiqə ərzində qüvvədədir. Təhlükəsizliyiniz üçün bu kodu heç kimlə paylaşmayın."];
      break;
    case "PASSWORD_RESET": {
      passwordResetUrl = value(payload, "resetUrl");
      let parsed: URL;
      try { parsed = new URL(passwordResetUrl); }
      catch { throw new Error("Invalid password reset message payload."); }
      if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
        throw new Error("Invalid password reset message payload.");
      }
      subject = "BAGATI — Şifrənin yenilənməsi";
      lines = ["BAGATI hesabınız üçün şifrə yeniləmə sorğusu aldıq.", "Şifrənizi yeniləmək üçün aşağıdakı keçidi açın. Keçid 30 dəqiqə ərzində yalnız bir dəfə istifadə edilə bilər.", "Bu sorğunu siz etməmisinizsə, məktubu nəzərə almayın."];
      break;
    }
    case "WELCOME_CUSTOMER": subject = "BAGATI-ya xoş gəlmisiniz"; lines = [`Salam ${value(payload, "name", "")},`, "BAGATI hesabınız yaradıldı. Alış-verişinizdə xoş təcrübə arzulayırıq."]; break;
    case "WELCOME_SELLER": subject = "BAGATI satıcı platformasına xoş gəlmisiniz"; lines = [`Salam ${value(payload, "name", "")},`, "Satıcı profiliniz yaradıldı. Mağazanız təsdiqlənənədək satış üçün aktiv olmayacaq."]; break;
    case "SELLER_APPLICATION_SUBMITTED": subject = "Satıcı müraciətiniz qeydə alındı"; lines = ["Satıcı müraciətiniz BAGATI-da qeydə alındı və admin tərəfindən yoxlanılacaq.", "Yoxlama bitənədək hesabınız müştəri hesabı olaraq qalır. Müraciətin statusunu hesabınızda “Satıcı müraciəti” bölməsində görə bilərsiniz."]; break;
    case "SELLER_APPLICATION_APPROVED": {
      subject = "Satıcı müraciətiniz təsdiqləndi"; lines = [`Salam ${value(payload, "displayName", "")},`.replace(" ,", ","), "Satıcı müraciətiniz təsdiqləndi. Hesabınız artıq satıcı hesabıdır.", "Satıcı girişindən daxil olub mağaza qaralamasını yarada bilərsiniz. Mağaza ictimai satış üçün ayrıca admin yoxlamasından keçir."];
      // RETURNS-CLEANUP-1: same link and label as the store approval; a row queued before this change has no link.
      const panelUrl = sellerPanelLink(value(payload, "panelUrl"));
      if (panelUrl) actionLink = { url: panelUrl, label: FIRST_DAY_TEXT.openPanel };
      break;
    }
    case "SELLER_APPLICATION_REJECTED": subject = "Satıcı müraciəti barədə qərar"; lines = ["Satıcı müraciətiniz rədd edildi.", `Səbəb: ${value(payload, "reason", "Qeyd göstərilməyib")}`, "Hesabınız müştəri hesabı olaraq qalır. Səbəbi aradan qaldırdıqdan sonra yeni müraciət göndərə bilərsiniz."]; break;
    case "STORE_REVIEW": {
      const status = value(payload, "status");
      if (status === "ACTIVE") {
        subject = "Mağazanız təsdiqləndi";
        // FIRST-DAY-1 (D2): with the free grant no subscription line; "opened" only when the store really opened.
        // Rows queued before this change have no freeSale and keep the old line.
        const sale = payload.freeSale !== true ? ["Satış üçün aktiv abunəlik də tələb olunur."] : payload.open === true ? [FIRST_DAY_TEXT.openedFree] : [];
        lines = [`${value(payload, "storeName", "Mağaza")} admin tərəfindən təsdiqləndi.`, ...sale];
        const panelUrl = sellerPanelLink(value(payload, "panelUrl"));
        if (panelUrl) actionLink = { url: panelUrl, label: FIRST_DAY_TEXT.openPanel };
      }
      else if (status === "REJECTED") { subject = "Mağaza müraciəti barədə qərar"; lines = [`${value(payload, "storeName", "Mağaza")} müraciəti rədd edildi.`, `Səbəb: ${value(payload, "reason", "Qeyd göstərilməyib")}`]; }
      else if (status === "SUSPENDED") { subject = "Mağaza fəaliyyəti dayandırıldı"; lines = [`${value(payload, "storeName", "Mağaza")} fəaliyyəti dayandırıldı.`, `Səbəb: ${value(payload, "reason", "Qeyd göstərilməyib")}`]; }
      else { subject = "Mağaza fəaliyyəti bərpa edildi"; lines = [`${value(payload, "storeName", "Mağaza")} yenidən aktivləşdirildi.`]; }
      break;
    }
    case "SELLER_NEW_ORDER": {
      // SELLER-ALERTS: store name, order number, the store's items, subtotal / delivery / total and a panel link.
      // Never customer data. Rows queued before this change (no itemLines) keep their old wording.
      if (payload.itemLines === undefined) { subject = "Mağazanıza yeni sifariş daxil oldu"; lines = [`${value(payload, "storeName", "Mağaza")}: yeni sifariş #${value(payload, "orderRef")}.`, `Mağaza sifarişi: #${value(payload, "storeOrderRef")}`, `Məbləğ: ${azn(payload, "total")}`, "Sifarişə vendor panelindən baxın."]; break; }
      const storeName = value(payload, "storeName", "Mağaza");
      subject = sellerNewOrderSubject(storeName, value(payload, "orderRef"));
      lines = [
        `${storeName} mağazanıza yeni sifariş gəldi.`,
        `Sifariş №${value(payload, "orderRef")}`,
        "Məhsullar:",
        ...value(payload, "itemLines").split("\n").filter(Boolean).map((line) => `• ${line}`),
        // DELIVERY-OUT-OF-PAYMENT-1: no fee in the payload = goods only; older rows keep their three lines.
        ...(payload.deliveryFee === undefined
          ? [`Mağaza cəmi: ${azn(payload, "total")}`, DELIVERY_TEXT.sellerNotice]
          : [`Ara cəm: ${azn(payload, "subtotal")}`, `Çatdırılma: ${azn(payload, "deliveryFee")}`, `Mağaza cəmi: ${azn(payload, "total")}`]),
        "Alıcının məlumatlarını və sifarişin təfərrüatını satıcı panelində görə bilərsiniz.",
      ];
      const panelUrl = safeLink(value(payload, "panelUrl"));
      if (panelUrl) actionLink = { url: panelUrl, label: "Sifarişlərə bax" };
      break;
    }
    // ORDER-NOTIFY-1: one store order's progress for the customer. Store name, order number and a link to the order
    // page only: never payment, prices or delivery times.
    case "CUSTOMER_ORDER_PROGRESS": {
      const event = value(payload, "event");
      const head = `Sifariş ${value(payload, "orderRef")} — ${value(payload, "storeName", "Mağaza")}.`;
      if (event === "ON_THE_WAY") { subject = NOTIFY.onTheWaySubject; lines = [head, NOTIFY.onTheWayLine, NOTIFY.onTheWayReceiptHint]; }
      else if (event === "DELIVERED") { subject = NOTIFY.deliveredSubject; lines = [head, NOTIFY.deliveredLine, NOTIFY.deliveredReceiptHint]; }
      else if (event === "CANCELLED") { subject = NOTIFY.cancelledSubject; lines = [head, NOTIFY.cancelledLine]; }
      else { subject = NOTIFY.confirmedSubject; lines = [head, NOTIFY.confirmedLine]; }
      const orderUrl = safeLink(value(payload, "orderUrl"));
      if (orderUrl) actionLink = { url: orderUrl, label: NOTIFY.orderLink };
      break;
    }
    // ORDER-NOTIFY-1: the customer confirmed receiving the store order. Seller-side facts only, no customer data.
    case "SELLER_CUSTOMER_CONFIRMED": {
      subject = NOTIFY.sellerConfirmed;
      lines = [`${value(payload, "storeName", "Mağaza")}: sifariş №${value(payload, "orderRef")}.`, NOTIFY.sellerEmailLine, NOTIFY.sellerEmailStatusNote];
      const panelUrl = safeLink(value(payload, "panelUrl"));
      if (panelUrl) actionLink = { url: panelUrl, label: NOTIFY.sellerLink };
      break;
    }
    // EPOINT-FIX-1 (G7): the customer's proof of one store order's Epoint payment (owner's wording, nothing added).
    case "CUSTOMER_PAYMENT_RECEIVED":
      subject = PAYMENT_PAID_TEXT.customerSubject;
      lines = PAYMENT_PAID_TEXT.customerLines({
        orderRef: shortOrderRef(value(payload, "orderRef")),
        storeName: value(payload, "storeName", "Mağaza"),
        amount: azn(payload, "amount"),
        date: value(payload, "paidAt"),
        transaction: value(payload, "transaction"),
      });
      break;
    // EPOINT-FIX-1 (G4): the seller's "payment arrived" e-mail (subject = the notification title).
    case "SELLER_ORDER_PAID":
      subject = PAYMENT_PAID_TEXT.sellerTitle;
      lines = [PAYMENT_PAID_TEXT.sellerBody(value(payload, "storeName", "Mağaza"), shortOrderRef(value(payload, "orderRef")))];
      break;
    case "STORE_NOTIFICATION_EMAIL_VERIFY": {
      // SELLER-ALERTS part B: confirms the store's extra notification address. Single-use link, 24 hours.
      const verifyUrl = safeLink(value(payload, "verifyUrl"));
      if (!verifyUrl) throw new Error("Invalid notification email verification payload.");
      subject = "BAGATI — bildiriş e-poçtunu təsdiqləyin";
      lines = [
        `${value(payload, "storeName", "Mağaza")} mağazası bu ünvanı yeni sifariş bildirişləri üçün əlavə etdi.`,
        "Təsdiqləmək üçün aşağıdakı keçidi açın. Keçid 24 saat ərzində yalnız bir dəfə istifadə edilə bilər.",
        "Bu sorğunu siz etməmisinizsə, məktubu nəzərə almayın.",
      ];
      actionLink = { url: verifyUrl, label: "E-poçtu təsdiqlə" };
      break;
    }
    // SIZE-2 S7b-2 (E1, E2): the ordered products with their size / colour, no line prices (D7). Rows queued before this
    // change have no itemLines and keep the old wording.
    case "CUSTOMER_ORDER_CONFIRMED": subject = "Sifarişiniz BAGATI-da qeydə alındı"; lines = [
      `Sifariş #${shortOrderRef(value(payload, "orderRef"))} yaradıldı.`,
      ...(payload.itemLines === undefined ? [] : ["Məhsullar:", ...value(payload, "itemLines").split("\n").filter(Boolean).map((line) => `• ${line}`)]),
      `Məbləğ: ${azn(payload, "total")}`,
      ...(payload.deliveryNotIncluded === true ? [DELIVERY_TEXT.notice] : []),
      "Sifarişinizin statusu dəyişdikdə sizə məlumat göndəriləcək.",
    ]; break;
    case "ORDER_STATUS": subject = "Sifariş statusu yeniləndi"; lines = [`Sifariş #${shortOrderRef(value(payload, "orderRef"))} — ${value(payload, "storeName", "Mağaza")}.`, `Yeni status: ${orderStatus(value(payload, "status"))}.`, ...(value(payload, "reason") === ORDER_EXPIRED_UNPAID_REASON ? ["Ödəniş vaxtında tamamlanmadığı üçün sifariş avtomatik ləğv edildi."] : [])]; break;
    case "SHIPMENT_UPDATE":
      subject = "Sifarişinizin çatdırılma məlumatı yeniləndi";
      lines = [`Sifariş #${shortOrderRef(value(payload, "orderRef"))} — ${value(payload, "storeName", "Mağaza")}.`, `Göndəriş statusu: ${shipmentStatus(value(payload, "statusLabel", "Yenilənib"))}.`, ...(value(payload, "carrier") ? [`Daşıyıcı: ${value(payload, "carrier")}`] : []), ...(value(payload, "trackingCode") ? [`İzləmə kodu: ${value(payload, "trackingCode")}`] : [])];
      trackingUrl = value(payload, "trackingUrl") || undefined;
      if (trackingUrl && !/^https:\/\//i.test(trackingUrl)) trackingUrl = undefined;
      break;
    case "SELLER_RETURN_REQUEST": subject = "Mağazanıza qaytarılma sorğusu daxil oldu"; lines = [`${value(payload, "productName", "Məhsul")} üçün ${value(payload, "resolution") === "EXCHANGE" ? "dəyişdirilmə" : "geri ödəniş"} sorğusu yaradılıb.`, `Sifariş: #${value(payload, "orderRef")}`, "Sorğunu vendor panelində nəzərdən keçirin."]; break;
    case "RETURN_STATUS": subject = "Qaytarılma sorğusu yeniləndi"; lines = [`${value(payload, "productName", "Məhsul")} sorğusu: ${returnStatus(value(payload, "status"))}.`, ...(value(payload, "resolution") === "REFUND" ? [`Geri ödəniş məbləği: ${azn(payload, "refundAmount")}`] : [])]; break;
    case "SELLER_RETURN_STATUS": subject = "Mağaza qaytarılma sorğusu yeniləndi"; lines = [`${value(payload, "storeName", "Mağaza")} üçün ${value(payload, "productName", "məhsul")} sorğusu: ${returnStatus(value(payload, "status"))}.`, `Sifariş: #${value(payload, "orderRef")}`, ...(value(payload, "resolution") === "REFUND" ? [`Geri ödəniş məbləği: ${azn(payload, "refundAmount")}`] : [])]; break;
    case "SUBSCRIPTION_STATUS": subject = "Mağaza abunəliyinin statusu yeniləndi"; lines = [`${value(payload, "storeName", "Mağaza")} üçün ${value(payload, "planName", "abunəlik")} planının statusu: ${subscriptionStatus(value(payload, "status"))}.`, "Abunəlik statusu ödəniş provayderinin təsdiqi kimi qəbul edilmir."]; break;
    case "SELLER_ORDER_CANCELLED": subject = "Sifariş müştəri tərəfindən ləğv edildi"; lines = [`${value(payload, "storeName", "Mağaza")}: sifariş #${value(payload, "orderRef")} müştəri tərəfindən ləğv edildi.`, `Mağaza sifarişi: #${value(payload, "storeOrderRef")}`, "Sifarişdəki məhsulların stoku avtomatik bərpa edildi. Sifarişi göndərməyin."]; break;
    case "SELLER_CANCELLATION_REQUEST": subject = "Müştəri sifarişin ləğvini istəyir"; lines = [`${value(payload, "storeName", "Mağaza")}: sifariş #${value(payload, "orderRef")} üçün ləğv müraciəti daxil oldu.`, `Mağaza sifarişi: #${value(payload, "storeOrderRef")}`, `Səbəb: ${value(payload, "reason", "Qeyd göstərilməyib")}`, "Müraciət açıq olduğu müddətdə sifariş kuryerə verilə bilməz. Satıcı panelində müraciəti təsdiqləyin və ya rədd edin."]; break;
    case "CANCELLATION_REQUEST_DECISION": {
      const approved = value(payload, "decision") === "APPROVED";
      subject = approved ? "Ləğv müraciətiniz təsdiqləndi" : "Ləğv müraciətiniz rədd edildi";
      lines = [
        `Sifariş #${shortOrderRef(value(payload, "orderRef"))} — ${value(payload, "storeName", "Mağaza")}.`,
        approved ? "Mağaza sifarişin ləğvini təsdiqlədi." : "Mağaza sifarişin ləğvini rədd etdi; sifariş davam edir.",
        ...(value(payload, "response") ? [`Mağazanın cavabı: ${value(payload, "response")}`] : []),
        ...(approved && value(payload, "paid") === "true" ? ["Ödənilmiş məbləğin geri qaytarılması əl ilə həyata keçirilir."] : []),
      ];
      break;
    }
    // Messaging (owner decision): a link only, never the message text.
    case "MESSAGE_TO_STORE": subject = "Yeni müştəri mesajı"; lines = [`${value(payload, "storeName", "Mağaza")}: müştəridən yeni mesajınız var.`, "Mesajı oxumaq və cavab vermək üçün satıcı panelinə daxil olun.", ...(value(payload, "url") ? [value(payload, "url")] : [])]; break;
    case "MESSAGE_TO_CUSTOMER": subject = "Mağaza sizə cavab yazdı"; lines = [`${value(payload, "storeName", "Mağaza")} sizə cavab yazdı.`, "Mesajı oxumaq üçün BAGATI hesabınıza daxil olun.", ...(value(payload, "url") ? [value(payload, "url")] : [])]; break;
    // SELLER-API-1: owner-approved subject (T16) and advice (T17); the middle line is data only (store · key name · key start).
    case "SELLER_API_KEY_CREATED":
    case "SELLER_API_KEY_REVOKED":
      subject = template === "SELLER_API_KEY_CREATED" ? SELLER_API_TEXT.emailCreatedSubject : SELLER_API_TEXT.emailRevokedSubject;
      lines = [[value(payload, "storeName"), value(payload, "keyName"), value(payload, "keyLabel")].filter(Boolean).join(" · ").replace(/[\r\n]+/g, " "), SELLER_API_TEXT.emailAdvice];
      break;
    case "ADMIN_STAFF_NEW_DEVICE":
      // ADMIN-STAFF-3: e-mail, device summary and Baku time were set by the server (lib/staff-devices.ts), escaped below.
      subject = STAFF_DEVICES_TEXT.emailSubject;
      lines = [STAFF_DEVICES_TEXT.alert(value(payload, "email"), value(payload, "device"), value(payload, "time")), STAFF_DEVICES_TEXT.emailLastLine];
      break;
    case "PLAN_REMINDER": {
      // PLAN-RENEW-1: the store's name, then R5 (7 or 1 days left) or R6 (the last day).
      const days = Number(payload.daysLeft);
      subject = PLAN_RENEW_TEXT.emailSubject;
      lines = [value(payload, "storeName").replace(/[\r\n]+/g, " "), days === 0 ? PLAN_RENEW_TEXT.endsToday : PLAN_RENEW_TEXT.daysLeft(days)];
      break;
    }
    case "ACCOUNT_SECURITY": subject = "BAGATI hesabınızda təhlükəsizlik dəyişikliyi"; lines = [value(payload, "change") === "admin-2fa-enrolled" ? "İki mərhələli təsdiq aktivləşdirildi." : "Hesabınızın şifrəsi yeniləndi.", "Bu əməliyyatı siz etməmisinizsə, hesabınıza daxil olun və dəstək xidməti ilə əlaqə saxlayın."]; break;
    case "STORE_INQUIRY": {
      // Buyer text is plain text: every line is HTML-escaped below, and nothing from the buyer reaches a header except a validated Reply-To.
      const storeName = value(payload, "storeName", "Mağaza").slice(0, 120);
      const senderEmail = value(payload, "senderEmail");
      const senderPhone = value(payload, "senderPhone");
      subject = `BAGATI — "${storeName}" mağazası üçün yeni mesaj`.replace(/[\r\n]+/g, " ");
      lines = [
        `"${storeName}" mağazanıza BAGATI-da yeni mesaj gəlib.`,
        `Göndərən: ${value(payload, "senderName", "Alıcı")}`,
        ...(senderEmail ? [`E-poçt: ${senderEmail}`] : []),
        ...(senderPhone ? [`Telefon: ${senderPhone}`] : []),
        "Mesaj:",
        ...value(payload, "message").split(/\r?\n/),
        ...(value(payload, "inboxUrl") ? [`Bütün mesajlar: ${value(payload, "inboxUrl")}`] : []),
        senderEmail ? "Bu məktuba cavab versəniz, cavabınız birbaşa alıcıya gedəcək." : "Alıcı e-poçt qeyd etməyib; telefonla əlaqə saxlayın.",
      ];
      replyTo = safeReplyTo(senderEmail);
      break;
    }
  }
  const htmlLines = lines.map((line) => `<p style="margin:12px 0;font-size:15px;line-height:1.65;color:#344254">${escapeHtml(line)}</p>`).join("");
  const link = trackingUrl ? `<p style="margin:18px 0"><a href="${escapeHtml(trackingUrl)}" rel="noopener noreferrer" style="color:#176b63">Göndərişi izləyin</a></p>` : "";
  const codeHtml = verificationCode ? `<p style="margin:24px 0;padding:18px;text-align:center;border-radius:12px;background:#f7f5ef;color:#0b1726;font-size:32px;font-weight:bold;letter-spacing:8px">${escapeHtml(verificationCode)}</p>` : "";
  const action = actionLink ? `<p style="margin:18px 0"><a href="${escapeHtml(actionLink.url)}" rel="noopener noreferrer" style="color:#176b63">${escapeHtml(actionLink.label)}</a></p>` : "";
  const resetLink = passwordResetUrl ? `<p style="margin:18px 0"><a href="${escapeHtml(passwordResetUrl)}" rel="noopener noreferrer" style="color:#176b63">Şifrəni yenilə</a></p>` : "";
  return {
    from, to, subject, text: [...lines, ...(passwordResetUrl ? [passwordResetUrl] : []), ...(trackingUrl ? [trackingUrl] : []), ...(actionLink ? [`${actionLink.label}: ${actionLink.url}`] : [])].join("\n\n"),
    html: `<!doctype html><html lang="az"><body style="margin:0;background:#f7f5ef;font-family:Arial,sans-serif;color:#16202c"><main style="max-width:560px;margin:32px auto;padding:32px;background:#fff;border:1px solid #e8e7e2;border-radius:20px"><p style="margin:0;color:#9a701e;font-size:12px;font-weight:bold;letter-spacing:3px">BAGATI</p><h1 style="font-size:23px;margin:24px 0 16px">${escapeHtml(subject)}</h1>${htmlLines}${codeHtml}${resetLink}${link}${action}<p style="margin-top:28px;border-top:1px solid #eee;padding-top:18px;font-size:12px;color:#718096">Bu, BAGATI marketplace tərəfindən göndərilən avtomatik məlumat məktubudur.</p></main></body></html>`,
    messageId: `<${messageId}@${senderDomain(from)}>`,
    ...(replyTo ? { replyTo } : {}),
  };
}
