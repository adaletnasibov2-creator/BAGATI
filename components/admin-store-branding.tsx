"use client";

/**
 * ADMIN-STORE-BRANDING-1: "Loqo və örtük şəkli" on /admin/stores/<id>, the admin twin of the seller panel's logo and
 * cover boxes (components/vendor-store-profile-editor.tsx: same look, same wording, same 5 MB / JPEG-PNG-WebP rule).
 * - A picture is uploaded through the existing audited admin assets route (POST /api/admin/stores/<id>/assets).
 * - "Şəkilləri yadda saxla" sends the choice with the values the card was showing (stale saves are refused) to
 *   POST /api/admin/stores/<id>/branding; afterwards the replaced files of this store are deleted through the audited
 *   admin DELETE (best effort; it refuses a picture still in use).
 * - Uploading twice before saving deletes the earlier, never-saved upload at once (owner decision E2).
 * - An old pasted logo link (not uploaded for this store) is not loaded here; the card says so (N8).
 * Visible texts: N1-N8 (lib/admin-store-branding-text.ts) and existing seller / admin texts only.
 */
import Image from "next/image";
import { useRef, useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { ImagePlus } from "lucide-react";
import { ResultMessage } from "@/components/admin-ui/result-message";
import { buttonClass } from "@/components/admin-ui/styles";
import { ADMIN_STORE_BRANDING_TEXT as TEXT } from "@/lib/admin-store-branding-text";
import BannerCropDialog from "@/components/banner-crop-dialog";
import StoreCoverImage from "@/components/store-cover-image";
import { isOldCover } from "@/lib/store-cover";
import { BANNER_CROP_TEXT } from "@/lib/banner-crop-text";

type Kind = "logo" | "banner";
type Props = { storeId: string; storeName: string; logoUrl: string | null; bannerUrl: string | null; isPublic: boolean; logoIsExternal: boolean };

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const hint = "text-xs font-normal leading-5 text-fg-muted";

export default function AdminStoreBranding({ storeId, storeName, logoUrl, bannerUrl, isPublic, logoIsExternal }: Props) {
  const freshPage = useFreshPage();
  const base = `/api/admin/stores/${encodeURIComponent(storeId)}`;
  const [saved, setSaved] = useState({ logo: logoUrl, banner: bannerUrl });
  const [logo, setLogo] = useState(logoUrl ?? "");
  const [banner, setBanner] = useState(bannerUrl ?? "");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  // STORE-COVER-1: the shown cover's URL when it is an old (too wide or too small) picture: T6 asks for a new one.
  const [oldCoverUrl, setOldCoverUrl] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  /** The upload of each kind that has not been saved yet (deleted again when a second upload replaces it). */
  const unsaved = useRef<{ logo: string | null; banner: string | null }>({ logo: null, banner: null });

  const showExternal = logoIsExternal && logo !== "" && logo === saved.logo;

  async function removeFile(url: string) {
    try { await fetch(`${base}/assets`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) }); }
    catch { /* The saved choice stays valid; an orphaned file can be cleaned up later. */ }
  }

  async function upload(file: File | undefined, kind: Kind) {
    if (!file) return;
    if (file.size < 1 || file.size > MAX_IMAGE_BYTES) { setResult({ tone: "error", text: "Şəkil faylı 5 MB-dan böyük olmamalıdır." }); return; }
    setUploading(true); setResult(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch(`${base}/assets`, { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data?.asset?.url !== "string") throw new Error(data.error || "Şəkil yüklənmədi.");
      const previous = unsaved.current[kind];
      unsaved.current[kind] = data.asset.url;
      if (kind === "logo") setLogo(data.asset.url); else setBanner(data.asset.url);
      setResult({ tone: "success", text: kind === "logo" ? TEXT.logoUploaded : TEXT.bannerUploaded });
      if (previous && previous !== saved[kind]) await removeFile(previous);
    } catch (cause) {
      setResult({ tone: "error", text: cause instanceof Error ? cause.message : "Şəkil yüklənmədi." });
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (busy || uploading) return;
    setBusy(true); setResult(null);
    try {
      const response = await fetch(`${base}/branding`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoUrl: logo || null, bannerUrl: banner || null, expectedLogoUrl: saved.logo, expectedBannerUrl: saved.banner }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Yadda saxlamaq alınmadı.");
      const next = { logo: typeof data.logoUrl === "string" ? data.logoUrl : null, banner: typeof data.bannerUrl === "string" ? data.bannerUrl : null };
      setSaved(next); setLogo(next.logo ?? ""); setBanner(next.banner ?? "");
      unsaved.current = { logo: null, banner: null };
      for (const url of Array.isArray(data.replaced) ? data.replaced : []) if (typeof url === "string") await removeFile(url);
      await freshPage();
      setResult({ tone: "success", text: data.message || TEXT.saved });
    } catch (cause) {
      setResult({ tone: "error", text: cause instanceof Error ? cause.message : "Yadda saxlamaq alınmadı." });
    } finally {
      setBusy(false);
    }
  }

  // STORE-BANNER-FIT-1: a chosen banner file opens the crop tool first; its 2000 x 500 result goes through upload().
  function pick(file: File | undefined, kind: Kind) {
    if (!file) return;
    if (kind !== "banner") { void upload(file, kind); return; }
    if (file.size < 1 || file.size > MAX_IMAGE_BYTES) { setResult({ tone: "error", text: "Şəkil faylı 5 MB-dan böyük olmamalıdır." }); return; }
    setResult(null);
    setCropFile(file);
  }

  // Same upload button as the seller panel: the transparent file input covers it, so a click or a dropped file works.
  const uploadBox = (label: string, kind: Kind) => <label className="relative inline-flex min-h-11 w-fit cursor-pointer items-center justify-center gap-2 rounded-full border border-primary bg-white px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary-subtle focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus"><ImagePlus size={16} aria-hidden="true"/>{uploading ? "Yüklənir…" : label}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading || busy} onChange={(event) => { pick(event.target.files?.[0], kind); event.currentTarget.value = ""; }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"/></label>;
  const initial = storeName.trim().slice(0, 1).toLocaleUpperCase("az-AZ") || "M";

  return <section data-admin-store-branding="" className="mb-5 rounded-card border border-line bg-white p-5">
    {cropFile && <BannerCropDialog file={cropFile} onCancel={() => setCropFile(null)} onError={(text) => { setCropFile(null); setResult({ tone: "error", text }); }} onApply={(file) => { setCropFile(null); void upload(file, "banner"); }}/>}
    <h2 className="mb-1 font-semibold">{TEXT.heading}</h2>
    <p className="mb-4 text-sm text-fg-secondary">{TEXT.intro}</p>
    {!isPublic && <p className="mb-4 rounded-control bg-amber-50 p-3 text-sm text-amber-950">{TEXT.notPublic}</p>}
    <div className="grid gap-4 md:grid-cols-2">
      <div className="grid min-w-0 content-start gap-3 rounded-control border border-line bg-surface-page p-4">
        <p className="text-sm font-semibold text-fg">Mağaza loqosu</p>
        <div className="flex items-center gap-4">
          {logo && !showExternal
            ? <Image src={logo} alt="Mağaza loqosu" width={80} height={80} unoptimized className="h-20 w-20 shrink-0 rounded-control border border-line bg-white object-contain p-1.5"/>
            : <div aria-hidden="true" className="grid h-20 w-20 shrink-0 place-items-center rounded-control border-2 border-dashed border-line-strong bg-white text-2xl font-semibold text-primary">{initial}</div>}
          <div className="grid min-w-0 gap-2">
            {uploadBox("Loqo yüklə", "logo")}
            {logo && <button type="button" disabled={uploading || busy} className="w-fit text-sm font-medium text-danger underline-offset-2 hover:underline" onClick={() => { setLogo(""); setResult(null); }}>Loqonu sil</button>}
          </div>
        </div>
        {showExternal && <p className="text-sm text-amber-950">{TEXT.externalLogo}</p>}
        {!logo && <p className="text-sm text-fg-secondary">Loqo yüklənməyib; mağaza adının baş hərfi görünəcək.</p>}
        <p className={hint}>JPEG, PNG və ya WebP · maksimum 5 MB</p>
      </div>
      <div className="grid min-w-0 content-start gap-3 rounded-control border border-line bg-surface-page p-4">
        <p className="text-sm font-semibold text-fg">Mağaza örtük şəkli</p>
        {banner
          ? <div className="relative aspect-[12/5] overflow-hidden rounded-control bg-white ring-1 ring-line"><StoreCoverImage src={banner} alt="Mağaza örtük şəkli" fallback={<div className="absolute inset-0 bg-surface-sunken"/>} onSize={(size) => setOldCoverUrl(isOldCover(size.width, size.height) ? banner : null)}/><button type="button" disabled={uploading || busy} className="absolute right-2 top-2 rounded-full bg-white/95 px-3 py-1.5 text-sm font-medium text-danger shadow-subtle" onClick={() => { setBanner(""); setResult(null); }}>Örtüyü sil</button></div>
          : <div className="grid aspect-[12/5] place-items-center rounded-control border-2 border-dashed border-line-strong bg-white px-3 text-center text-sm text-fg-secondary">Örtük şəkli seçilməyib; seçilmiş rəng mövzusu istifadə olunacaq.</div>}
        {banner && oldCoverUrl === banner && <p data-store-old-cover="" className="rounded-control bg-amber-50 p-3 text-sm text-amber-950">{BANNER_CROP_TEXT.oldCover}</p>}
        {uploadBox("Örtük şəkli yüklə", "banner")}
        <p className={hint}>JPEG, PNG və ya WebP · maksimum 5 MB</p>
        <p className={hint}>{BANNER_CROP_TEXT.sizeHint}</p>
      </div>
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" disabled={busy || uploading} onClick={() => void save()} className={buttonClass("primary")}>{busy ? "Saxlanılır…" : TEXT.save}</button>
    </div>
    {result && <ResultMessage tone={result.tone} className="mt-3">{result.text}</ResultMessage>}
  </section>;
}
