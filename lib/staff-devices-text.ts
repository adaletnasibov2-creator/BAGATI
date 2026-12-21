/**
 * ADMIN-STAFF-3: the owner-approved texts T28-T43 and X1-X5 (approved 2026-12-21). No imports: safe for client components.
 * Existing texts that are reused are in STAFF_DEVICES_REUSED with their source.
 */
export const STAFF_DEVICES_TEXT = {
  tab: "İşçilər", // T28
  columnPlace: "Yer", // T30
  columnLogin: "Giriş vaxtı", // T33
  columnLogout: "Çıxış vaxtı", // T34
  reasonSelf: "Özü çıxıb", // T38
  reasonOwner: "Siz bağladınız", // T39
  /** T41: "Yeni cihazdan giriş: {e-poçt}, {cihaz}, {vaxt}." */
  alert: (email: string, device: string, time: string) => `Yeni cihazdan giriş: ${email}, ${device}, ${time}.`,
  acknowledge: "Tanıyıram", // T42
  placeUnknown: "Yer məlum deyil", // T43
  currentDeviceBlock: "Bu cihazla indi daxil olmusunuz. Onu bloklamaq olmaz.", // X1
  alertsTitle: "Yeni cihazdan girişlər", // X2
  auditAcknowledged: "Yeni cihazdan giriş tanındı", // X3
  emailSubject: "BAGATI: işçi yeni cihazdan daxil oldu", // X4
  emailLastLine: "Tanımırsınızsa, Təhlükəsizlik mərkəzində «İşçilər» bölməsində cihazı bloklayın.", // X5
} as const;

/** Existing texts, reused as they are (T29, T31, T32, T35-T37, T40 and the page pieces). */
export const STAFF_DEVICES_REUSED = {
  device: "Cihaz", // T29 = D8 (lib/devices-text.ts)
  firstLogin: "İlk giriş", // T31 = D8
  lastActive: "Son fəaliyyət", // T32 = D8
  state: "Vəziyyət", // D8
  close: "Bağla", // T35 (components/admin-sessions-list.tsx)
  block: "Blokla", // T36 = D12
  closeAll: "Bütün cihazları bağla", // T37 = D11
  reasonExpired: "Müddəti bitib", // T40 = DEVICES-2 N15
  closedNoReason: "Bağlanıb", // D9: a logout from before this step (no reason stored)
  active: "Aktiv", // admin kit
  blocked: "Bloklanıb", // D10
  thisDevice: "Bu cihaz", // D28
  unknownDevice: "Naməlum cihaz", // components/admin-sessions-list.tsx
  noStaff: "Hələ işçi yoxdur.", // ADMIN-STAFF-2 T8 (lib/staff-text.ts)
  noDevices: "Bu hesab üçün cihaz qeydi yoxdur.", // D7
  logins: "Girişlər", // the security center tab
  description: "Hesabın daxil olduğu cihazlar. Bağlanan cihaz hesabdan çıxır, yenidən daxil ola bilər; bloklanan cihazdan bu hesaba giriş mümkün olmur.", // D3
  blockedAccount: "Bloklanıb", // ADMIN-STAFF-2 T6 state
  failed: "Əməliyyat alınmadı.", // admin kit
  forbidden: "İcazə yoxdur",
  badRequest: "Sorğu məlumatı yanlışdır",
} as const;

/** ADMIN-STAFF-3: why a session ended (AuthSession.revokedReason; CHECK in migration 20261221120000_admin_staff_devices). */
export const SESSION_END = { self: "SELF", owner: "OWNER", expired: "EXPIRED" } as const;
export type SessionEndReason = (typeof SESSION_END)[keyof typeof SESSION_END];
