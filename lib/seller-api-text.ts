/**
 * SELLER-API-1: every visible text of the seller API screens, word for word as the owner approved them
 * (T1-T19 of release-output/seller-api-audit-1.md §13, T7 without "Müddətsiz"; J1-J7, N1, A1-A10 of the Stage A report).
 * Existing words reused (not new): "Cari şifrə", "Cari şifrə yanlışdır", "Gözləyin…", "Əməliyyat alınmadı.", "Bağla",
 * "Kopyalandı", the rate-limit sentence. scripts/seller-api-1.test.ts pins this file.
 */
export const SELLER_API_TEXT = {
  /** T1 */
  title: "API açarları",
  /** T2 */
  intro: "Öz anbar və ya mühasibat proqramınızı (məsələn 1C) BAGATI-yə qoşun: stok və qiymətlər avtomatik yenilənsin, sifarişlər proqramınıza gəlsin.",
  /** T3 */
  create: "Yeni açar yarat",
  /** T4 */
  nameLabel: "Açarın adı (məsələn: 1C anbar)",
  /** T5 */
  scopesLabel: "İcazələr",
  scopes: {
    "catalog:read": "Məhsul siyahısını oxumaq",
    "stock:write": "Stoku yeniləmək",
    "price:write": "Qiyməti yeniləmək",
    "orders:read": "Sifarişləri oxumaq",
  },
  /** T6 */
  stockModeLabel: "Stok necə göndərilir",
  stockModes: {
    ON_HAND: "Rəfdəki say (sayt açıq sifarişləri özü çıxır)",
    AVAILABLE: "Satışa hazır say (proqramım sifarişləri artıq çıxır)",
  },
  /** T7 (owner change: no "Müddətsiz"; 12 ay by default) */
  expiryLabel: "Bitmə tarixi",
  expiryOption: (months: number) => `${months} ay`,
  /** T8 */
  shownOnce: "Açar yalnız indi göstərilir. Kopyalayın və təhlükəsiz yerdə saxlayın. Sonra onu yenidən görmək mümkün olmayacaq.",
  /** T9 */
  copy: "Kopyala",
  /** T10 */
  revoke: "Ləğv et",
  revokeConfirm: "Bu açar dərhal işləməyəcək. Davam edilsin?",
  /** T11 */
  columns: { name: "Ad", prefix: "Açarın başlanğıcı", scopes: "İcazələr", created: "Yaradılıb", lastUsed: "Son istifadə", expires: "Bitir", state: "Vəziyyət" },
  states: { active: "Aktiv", revoked: "Ləğv edilib", expired: "Müddəti bitib", paused: "Dayandırılıb" },
  /** T13 */
  docsLink: "API təlimatı",
  /** T14 */
  adminCardTitle: "Satıcı API açarları",
  adminRevokeReason: "Ləğv səbəbi",
  /** T16 */
  emailCreatedSubject: "BAGATI: mağazanız üçün yeni API açarı yaradıldı",
  emailRevokedSubject: "BAGATI: API açarı ləğv edildi",
  /** T17 */
  emailAdvice: "Əgər bunu siz etməmisinizsə, dərhal panelə daxil olub açarı ləğv edin və şifrənizi dəyişin.",
  /** T18 */
  expiryWarning: (name: string, date: string) => `API açarınızın (${name}) müddəti ${date} tarixində bitir. Yeni açar yaradıb proqramınıza daxil edin.`,
  /** T19 */
  docsTitle: "Satıcı API",
  docsSubtitle: "Mağazanızın stok, qiymət və sifarişlərini öz proqramınızla idarə edin",
  /** J1-J7 */
  journalTitle: "Sinxronizasiya jurnalı",
  journalIntro: "Proqramınızın bu mağaza üçün göndərdiyi son 50 sorğu. Açar və göndərilən məlumatlar burada göstərilmir.",
  journalLastSync: (time: string) => `Son sinxronizasiya: ${time}`,
  journalEmpty: "Hələ sorğu olmayıb.",
  journalColumns: { time: "Vaxt", key: "Açar", operation: "Əməliyyat", result: "Nəticə", changed: "Dəyişdi", refused: "Rədd edildi", errors: "Xəta kodları" },
  journalOperations: { ping: "Yoxlama", catalog: "Məhsul siyahısı", "stock-price": "Stok və qiymət", orders: "Sifarişlər" },
  journalResults: { ok: "Uğurlu", refused: "Rədd edildi", error: "Xəta" },
  /** N1 */
  manualChangeNotice: "Bu mağazanın aktiv API açarı var. Burada etdiyiniz stok və qiymət dəyişikliklərini proqramınızın növbəti sinxronizasiyası yenidən yaza bilər.",
  /** A1-A10 */
  admin: {
    title: "Satıcı API",
    columns: { store: "Mağaza", key: "Açar", plan: "Paket", lastUsed: "Son istifadə", requests: "Sorğular (24 saat)", errors: "Xətalar (24 saat)", state: "Vəziyyət" },
    switchTitle: "Satıcı API-nin ümumi açarı",
    switchOn: "Açıqdır — mağazaların proqramları işləyir",
    switchOff: "Söndürülüb — bütün API sorğuları dayandırılıb",
    turnOff: "API-ni söndür",
    turnOn: "API-ni aç",
    confirmOff: "Bütün mağazaların API sorğuları dərhal dayanacaq. Davam edilsin?",
    confirmOn: "Mağazaların proqramları yenidən işləyəcək. Davam edilsin?",
    reason: "Səbəb (məcburi)",
    auditOff: "Satıcı API söndürüldü",
    auditOn: "Satıcı API açıldı",
    pepperMissing: "Server açarı qurulmayıb: ümumi açar açıq olsa da API işləməyəcək.",
    empty: "Hələ API açarı yaradılmayıb.",
  },
  /** T15 */
  audit: {
    created: "API açarı yaradıldı",
    revokedBySeller: "API açarı ləğv edildi (satıcı)",
    revokedByAdmin: "API açarı ləğv edildi (admin)",
  },
} as const;

/**
 * The public docs page /seller-api (commit 11): owner-approved D1-D12 (Stage B report), word for word. D9 is one
 * approved text; the page shows its four sentences as four list items (same words, same order).
 */
export const SELLER_API_DOCS_TEXT = {
  /** D1 */
  sections: {
    start: "Başlamaq",
    address: "Ünvan və başlıqlar",
    codes: "Məhsul kodları",
    stockModes: "Stok rejimləri",
    latest: "Ən son dəyişiklik qalib gəlir",
    repeat: "Təkrar sorğular",
    limits: "Limitlər",
    endpoints: "Son nöqtələr",
    examples: "Nümunələr",
    errors: "Xəta kodları",
    security: "Təhlükəsizlik",
  },
  /** D2 */
  start: "Açarı satıcı panelində «API açarları» bölməsində yaradın. Açarı yalnız serverinizdə saxlayın; brauzerdə və ya mobil tətbiqdə istifadə etməyin.",
  /** D3 */
  address: "Bütün sorğular https://shopbagati.com/api/seller/v1/ ünvanına göndərilir (www olmadan). Açar yalnız «Authorization: Bearer …» başlığında göndərilir. Vaxtlar ISO-8601 formatında, saat qurşağı ilə yazılır.",
  /** D4 */
  codes: "Kodlarda böyük-kiçik hərf (yalnız A–Z) və kənar boşluqlar nəzərə alınmır; kod ən çox 80 simvoldur. Kodlarınızı uyğunlaşdırmaq üçün əvvəlcə GET /catalog çağırın. Eyni kod həm məhsulda, həm variantda varsa, variantId və ya productId göndərin.",
  /** D5 */
  stockModes: "Rəfdəki say: sayt hələ kuryerə verilməmiş sifarişləri özü çıxır. Satışa hazır say: göndərdiyiniz rəqəm olduğu kimi saxlanılır.",
  /** D6 */
  latest: "Hər məhsul üçün asOf (saymağın vaxtı) göndərin. Saytda sonradan edilmiş dəyişiklikdən və ya API-nin son dəyərindən köhnə olan dəyər tətbiq edilmir (STALE_UPDATE).",
  /** D7 */
  repeat: "POST /stock-price üçün Idempotency-Key başlığı məcburidir. Eyni açar və eyni məzmun təkrar göndərilsə, ilk cavab qaytarılır və heç nə iki dəfə yazılmır.",
  /** D8 */
  limits: "Hər açar üçün dəqiqədə 60 sorğu (stok və qiymət üçün 30), mağaza üçün dəqiqədə 120 sorğu, bir sorğuda ən çox 500 məhsul, saatda ən çox 20 000 məhsul.",
  /** D9 */
  endpoints: "GET /ping — açarı və mağazanın vəziyyətini yoxlayır. GET /catalog — məhsulları, variantları, qiymət və stokları qaytarır. POST /stock-price — stok və qiymətləri yeniləyir. GET /orders — sifarişləri alıcının əlaqə məlumatları olmadan qaytarır.",
  /** D10 */
  errors: "429, 503 və BUSY_RETRY: Retry-After qədər gözləyib eyni Idempotency-Key ilə təkrarlayın. Digər 4xx cavablar: sorğunu düzəldin.",
  /** D11 */
  security: "Açar sızıbsa, dərhal ləğv edin və yenisini yaradın. Açarları ən azı ildə bir dəfə yeniləyin.",
  /** D12 */
  audience: "Bu səhifə satıcıların proqramçıları üçündür.",
} as const;

/** Existing words reused by the seller API screens (not new text). */
export const SELLER_API_EXISTING_TEXT = {
  currentPassword: "Cari şifrə",
  wrongPassword: "Cari şifrə yanlışdır",
  busy: "Gözləyin…",
  failed: "Əməliyyat alınmadı.",
  close: "Bağla",
  copied: "Kopyalandı",
  noAccess: "Mağazaya giriş icazəsi yoxdur",
} as const;

/** Audit actions of the seller API (labels T15 / A8 in lib/audit-action-labels.ts). */
export const SELLER_API_AUDIT = {
  created: "SELLER_API_KEY_CREATED",
  revokedBySeller: "SELLER_API_KEY_REVOKED",
  revokedByAdmin: "ADMIN_SELLER_API_KEY_REVOKED",
  switchedOff: "ADMIN_SELLER_API_DISABLED",
  switchedOn: "ADMIN_SELLER_API_ENABLED",
} as const;
