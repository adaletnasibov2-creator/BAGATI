/**
 * DEVICES-1: the owner-approved texts D1-D30 (release-output/devices-1-phase0.md section 7, approved 2026-12-05).
 * No imports: safe for client components. Reused existing texts are listed in DEVICES_1_REUSED.
 */
export const DEVICES_1_TEXT = {
  tab: "Cihazlar", // D1
  adminTitle: "Hesabın cihazları", // D2
  adminDescription: "Hesabın daxil olduğu cihazlar. Bağlanan cihaz hesabdan çıxır, yenidən daxil ola bilər; bloklanan cihazdan bu hesaba giriş mümkün olmur.", // D3
  searchLabel: "Hesabın e-poçtu", // D4
  searchButton: "Göstər", // D5
  accountNotFound: "Bu e-poçtla hesab tapılmadı.", // D6
  noDevices: "Bu hesab üçün cihaz qeydi yoxdur.", // D7
  columnDevice: "Cihaz", // D8
  columnIp: "IP (qismən)", // D8
  columnFirstLogin: "İlk giriş", // D8
  columnLastActive: "Son fəaliyyət", // D8
  columnState: "Vəziyyət", // D8
  stateClosed: "Bağlanıb", // D9
  stateBlocked: "Bloklanıb", // D10
  closeAll: "Bütün cihazları bağla", // D11
  block: "Blokla", // D12
  unblock: "Bloku götür", // D13
  confirmClose: "Bu cihaz hesabdan çıxarılsın? Şifrəni bilirsə, yenidən daxil ola bilər.", // D14
  confirmCloseAll: "Bütün cihazlar hesabdan çıxarılsın?", // D15
  confirmBlock: "Bu cihaz bloklansın? Bu cihazdan bu hesaba daxil olmaq mümkün olmayacaq.", // D16
  confirmUnblock: "Cihazın bloku götürülsün?", // D17
  limitNote: "Blok yalnız bu brauzeri tanıyır: kukiləri silən, gizli pəncərə və ya başqa cihaz istifadə edən yeni cihaz kimi görünür. Tam kəsmək üçün bütün cihazları bağlayın və şifrəni dəyişin.", // D18
  closed: "Cihaz bağlandı.", // D19
  closedMany: (count: number) => `${count} cihaz bağlandı.`, // D19
  blocked: "Cihaz bloklandı.", // D19
  unblocked: "Cihazın bloku götürüldü.", // D19
  auditAdminClosed: "Admin hesabın cihazını bağladı", // D20
  auditAdminClosedAll: "Admin hesabın bütün cihazlarını bağladı", // D21
  auditBlocked: "Admin cihazı blokladı", // D22
  auditUnblocked: "Admin cihazın blokunu götürdü", // D23
  auditSellerClosed: "Satıcı öz cihazını bağladı", // D24
  loginBlocked: "Bu cihazdan bu hesaba giriş bloklanıb.", // D25
  sellerTitle: "Cihazlarım", // D26
  sellerDescription: "Hesabınıza daxil olmuş cihazlar. Tanımadığınız və ya artıq istifadə etmədiyiniz cihazı bağlayın.", // D27
  thisDevice: "Bu cihaz", // D28
  closeOthers: "Digər bütün cihazları bağla", // D29
  timesNote: "Vaxtlar Bakı vaxtı ilə göstərilir.", // D30
} as const;

/** DEVICES-2: owner-approved texts (release-output/devices-2-phase0.md section 6, approved 2026-12-05). */
export const DEVICES_2_TEXT = {
  searchLabel: "Satıcını axtarın: e-poçt, satıcı adı və ya mağaza adı", // N1 (replaces D4 on the admin tab)
  searchHint: "Sözün istənilən hissəsini yazın. Müştəri hesabı üçün tam e-poçtu yazın.", // N2 (owner wording)
  columnOpenDevices: "Açıq cihazlar", // N3
  noMatch: "Uyğun satıcı tapılmadı.", // N4
  noSellers: "Satıcı hesabı yoxdur.", // N5
  firstResults: "İlk 20 nəticə göstərilir. Daha dəqiq yazın.", // N6
  backToList: "← Satıcı siyahısı", // N7
  unknownTime: "məlum deyil", // N8: no recorded activity (never the login time)
  moreStores: (count: number) => `+${count} mağaza`, // N11
  activityNote: "Son fəaliyyət 5 dəqiqəyə qədər gec göstərilə bilər. Satıcı paneli açıq olanda özü yenilənir.", // N9 (owner wording)
  unknownDeviceNote: "«Naməlum cihaz» cihaz qeydi başlamazdan əvvəlki girişdir. Növbəti istifadədə brauzer və IP yazılacaq.", // N10 (owner wording)
  stateExpired: "Müddəti bitib", // N15: the session ran out, nobody closed it
} as const;

/** DEVICES-2: existing texts reused as they are (admin vendors list, audit tab pager, Girişlər tab). */
export const DEVICES_2_REUSED = {
  sellers: "Satıcılar",
  seller: "Satıcı",
  email: "E-poçt",
  stores: "Mağazalar",
  previous: "Əvvəlki",
  next: "Növbəti",
  pages: "Səhifələr",
  ipFull: "IP",
} as const;

/** Existing texts reused as they are (components/admin-sessions-list.tsx and the admin kit). */
export const DEVICES_1_REUSED = {
  close: "Bağla",
  closing: "Bağlanır…",
  unknownDevice: "Naməlum cihaz",
  active: "Aktiv",
  failed: "Əməliyyat alınmadı.",
  confirmCloseOthers: "Cari sessiyadan başqa bütün sessiyalar bağlansın?",
} as const;
