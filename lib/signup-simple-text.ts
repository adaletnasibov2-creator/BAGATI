/** SIGNUP-SIMPLE-1: the owner-approved texts (2026-12-16). Registration by e-mail needs no code any more. */
export const SIGNUP_SIMPLE_TEXT = {
  /** /register, under the heading (e-mail form). */
  registerIntro: "E-poçt və şifrə yazın. Təsdiq kodu lazım deyil.",
  /** The e-mail already has an account (any role). Shown with the links "Daxil ol" and "Şifrəmi unutdum". */
  emailTaken: "Bu e-poçtla artıq hesab var. Daxil olun və ya şifrəni yeniləyin.",
  /** The account was created but its session was not: the person signs in on /login. */
  createdSignIn: "Hesab yaradıldı. İndi daxil olun.",
  /** /vendor/apply: the one customer action that still needs a verified e-mail. */
  applyNeedsEmail: "Satıcı müraciəti üçün əvvəlcə e-poçtunuzu təsdiqləyin.",
  verifyEmailButton: "E-poçtu təsdiqlə",
  /** Existing text (reset-password, password change, Google sign-up). */
  tooManyAttempts: "Çox sayda cəhd edildi. Bir müddət sonra yenidən yoxlayın.",
} as const;
