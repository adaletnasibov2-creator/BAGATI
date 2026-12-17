/** ADMIN-STAFF-2: the owner-approved texts T1-T37 (2026-12-17; T11 as the owner wrote it). No imports: safe for client code. */
export const STAFF_TEXT = {
  title: "İşçilər", // T1
  description: "Saytı idarə etməyə kömək edən adamlar. Bu səhifəni yalnız siz görürsünüz.", // T2
  newStaff: "Yeni işçi", // T3
  columnName: "Ad", columnLevel: "Vəzifə", columnState: "Vəziyyət", columnLastLogin: "Son giriş", // T4
  thisIsYou: "Bu sizsiniz", // T5 (the label "Admin": lib/admin-sections.ts)
  stateActive: "Aktiv", stateWaiting: "Keçidi gözləyir", stateExpired: "Keçidin vaxtı bitib", stateBlocked: "Bloklanıb", // T6
  neverLoggedIn: "Hələ girməyib", // T7
  empty: "Hələ işçi yoxdur.", // T8
  fieldName: "Ad", fieldEmail: "E-poçt", fieldLevel: "Vəzifə", // T9
  emailHint: "İşçi bu e-poçtla daxil olacaq. Məktub göndərilmir.", // T10
  levelHint: {
    CEO: "Ən etibarlı adamınız. Pul və təhlükəsizlikdən başqa bütün bölmələrdə işləyir.", // T11
    MANAGER: "Gündəlik iş: sifarişlər, məhsullar, mağazalar, mesajlar.", // T12
    HELPER: "Əsasən baxır. Dəstək müraciətləri ilə işləyir.", // T13
  },
  sectionsTitle: "Nə edə bilər?", // T14
  look: "Baxır", change: "Dəyişir", // T15
  closedNote: "Pul, ödəniş, komissiya, parametrlər, təhlükəsizlik və silmə heç bir işçiyə açılmır.", // T16
  createLink: "Keçid yarat", save: "Yadda saxla", // T17
  linkReady: "Keçid hazırdır. Kopyalayın və işçiyə göndərin. 24 saat işləyir, bir dəfə istifadə olunur.", // T18
  linkOnce: "Bu keçid bir daha göstərilməyəcək.", // T19
  copy: "Kopyala", copied: "Kopyalandı", // T20
  newLink: "Yeni keçid yarat", // T21
  confirmNewLink: "Yeni keçid yaradılsın? Köhnə şifrə və telefon kodu işləməyəcək. İşçi hesabdan çıxacaq.", // T22
  block: "Hesabı blokla", confirmBlock: "Bu hesab bloklansın? İşçi dərhal çıxacaq və girə bilməyəcək.", // T23
  unblock: "Bloku götür", confirmUnblock: "Blok götürülsün? İşçi yenidən girə biləcək.", // T24
  saved: "Yadda saxlanıldı.", blocked: "Hesab bloklandı.", unblocked: "Blok götürüldü.", // T25
  emailTaken: "Bu e-poçt artıq istifadə olunur. Başqa e-poçt yazın.", // T26
  ownerTwoFactorFirst: "Əvvəlcə öz hesabınızda iki mərhələli təsdiqi qoşun.", // T26
  keyMissing: "İki mərhələli təsdiq serverdə qurulmayıb. İşçi yaratmaq olmur.", // T27
  setupTitle: "Hesabınızı hazırlayın", // T28
  setupHint: "Özünüzə şifrə seçin. Ən azı 12 simvol olsun.", // T29
  password: "Yeni şifrə", passwordAgain: "Yeni şifrəni təkrar yazın", continue: "Davam et", // T30
  phoneStep: "İndi telefonda təsdiqi qoşun. Onsuz girmək olmur.", // T31
  badLink: "Bu keçid işləmir. Yeni keçid istəyin.", // T32
  startTitle: "Sizə açıq bölmələr", // T33
  startEmpty: "Sizə hələ bölmə açılmayıb.", // T34
  sectionClosed: "Bu bölmə sizə açıq deyil.", // T35 (T36 "Admin": lib/admin-sections.ts adminNameFor)
} as const;

/** Existing texts of the admin panel used on these pages. */
export const STAFF_REUSED_TEXT = {
  forbidden: "İcazə yoxdur",
  badRequest: "Sorğu məlumatı yanlışdır",
  failed: "Əməliyyat alınmadı.",
  mismatch: "Şifrələr uyğun gəlmir.",
  busy: "Gözləyin…",
  offline: "Bağlantı xətası. Yenidən cəhd edin.",
} as const;

export const STAFF_AUDIT = {
  created: "STAFF_CREATED", accessChanged: "STAFF_ACCESS_CHANGED", linkCreated: "STAFF_LINK_CREATED",
  setupDone: "STAFF_SETUP_DONE", blocked: "STAFF_BLOCKED", unblocked: "STAFF_UNBLOCKED",
} as const;
/** T37 */
export const STAFF_AUDIT_LABELS: Readonly<Record<string, string>> = {
  [STAFF_AUDIT.created]: "İşçi yaradıldı",
  [STAFF_AUDIT.accessChanged]: "İşçinin icazələri dəyişdirildi",
  [STAFF_AUDIT.linkCreated]: "İşçi üçün yeni keçid yaradıldı",
  [STAFF_AUDIT.setupDone]: "İşçi hesabını hazırladı",
  [STAFF_AUDIT.blocked]: "İşçi hesabı bloklandı",
  [STAFF_AUDIT.unblocked]: "İşçi hesabının bloku götürüldü",
};
