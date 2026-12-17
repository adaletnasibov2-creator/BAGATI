/**
 * ADMIN-STAFF-2: the store page (/admin/stores/:id) for staff with the "Mağazalar" tick. A page of its own, with its own
 * small read: Epoint ID, plan, free plan, sales, history and admin names are never loaded, so they can not leak. The forms are
 * the owner's, without the seller change, the free plan, archive and delete (the APIs refuse those too).
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import AdminStoreBranding from "@/components/admin-store-branding";
import AdminStoreProfileForm from "@/components/admin-store-profile-form";
import AdminStorePublishDrafts from "@/components/admin-store-publish-drafts";
import { AdminStorePolicies } from "@/components/admin-store-policies";
import { AdminStatusBadge } from "@/components/admin-ui/admin-status-badge";
import { AdminDetailHeader } from "@/components/admin-ui/detail-header";
import { buttonClass } from "@/components/admin-ui/styles";
import { adminStoreProductLinks } from "@/lib/admin-import-store";
import { ADMIN_BACK_LINKS } from "@/lib/admin-power-1";
import { storeProfileOptions, toAdminStoreProfileView } from "@/lib/admin-store-profile";
import { prisma } from "@/lib/prisma";
import { resolvePublicStoreEligibility } from "@/lib/public-store-eligibility";
import { isOwnedStoreAssetUrl } from "@/lib/storage/store-assets";
import { card, StatusForm, storeStatuses, type SectionContext } from "./shared";

export async function renderStoreDetailForStaff({ parts, mayChange, shell }: SectionContext) {
  const store = await prisma.store.findUnique({
    where: { id: parts[1] },
    select: {
      id: true, name: true, description: true, logoUrl: true, bannerUrl: true, status: true, isActive: true, legalInfoApproved: true,
      address: true, contactPhone: true, contactEmail: true, latitude: true, longitude: true, mapUrl: true, createdAt: true, vendorId: true, cityId: true,
      freeDeliveryThreshold: true, returnPolicy: true, deliveryNote: true, city: { select: { name: true } },
      vendor: { select: { id: true, displayName: true, sellerType: true, legalName: true, voen: true, legalAddress: true, user: { select: { email: true, isActive: true } } } },
    },
  });
  if (!store) notFound();
  const [cities, eligible] = await Promise.all([
    prisma.city.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    resolvePublicStoreEligibility([store.id]),
  ]);
  const links = adminStoreProductLinks(store.id), products = mayChange("products");
  return shell(<>
    <AdminDetailHeader back={ADMIN_BACK_LINKS.stores} title={store.name} detail={`${store.city?.name || "Şəhər yoxdur"} · Mağaza #${store.id}`} badge={<AdminStatusBadge kind="store" value={store.status} />} facts={[
      ["İctimai görünürlük", store.status === "ACTIVE" && store.isActive ? "Aktivdir" : "Deaktivdir"],
      ["Hüquqi baxış", store.legalInfoApproved ? "Təsdiqlənib" : "Tamamlanmayıb"],
      ["Yaradılıb", store.createdAt.toLocaleDateString("az-AZ")],
    ]} />
    {mayChange("stores") && <>
      <AdminStoreProfileForm owner={false} store={toAdminStoreProfileView(store)} vendorOptions={[]} cityOptions={storeProfileOptions(cities, store.city ? { id: store.cityId, name: store.city.name } : null)} />
      <AdminStoreBranding storeId={store.id} storeName={store.name} logoUrl={store.logoUrl} bannerUrl={store.bannerUrl} isPublic={eligible.has(store.id)} logoIsExternal={Boolean(store.logoUrl && !isOwnedStoreAssetUrl(store.id, store.logoUrl))} />
    </>}
    <AdminStorePolicies returnPolicy={store.returnPolicy} deliveryNote={store.deliveryNote} />
    <div className="mt-5 grid gap-5 xl:grid-cols-2">
      <section className={card}>
        <h2 className="font-semibold">Mağaza məlumatları</h2>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <dt className="text-fg-secondary">Satıcı</dt><dd className="min-w-0 break-words"><Link href={`/admin/vendors/${store.vendor.id}`} className="font-medium text-primary">{store.vendor.displayName || "Satıcı adı yoxdur"}</Link> · {store.vendor.user.email}</dd>
          <dt className="text-fg-secondary">Hesab</dt><dd>{store.vendor.user.isActive ? "Aktiv" : "Deaktiv"}</dd>
          <dt className="text-fg-secondary">Ünvan</dt><dd className="min-w-0 break-words">{store.address || "—"}</dd>
          <dt className="text-fg-secondary">Əlaqə</dt><dd className="min-w-0 break-words">{store.contactPhone || "—"} · {store.contactEmail || "—"}</dd>
        </dl>
        {mayChange("stores") && <div className="mt-5 border-t pt-4"><h3 className="mb-3 text-sm font-semibold">Statusu dəyiş</h3><StatusForm resource="stores" id={store.id} status={store.status} options={storeStatuses} isActive={store.isActive} legalInfoApproved={store.legalInfoApproved} /></div>}
      </section>
      <section className={card}>
        <h2 className="font-semibold">Məhsullar</h2>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={links.products} className={buttonClass("secondary")}>Bütün məhsullar</Link>
          {products && <><Link href={links.imports} className={buttonClass("secondary")}>Məhsul idxal et</Link><Link href={`/admin/stores/${encodeURIComponent(store.id)}/products/new`} className={buttonClass("secondary")}>Yeni məhsul</Link></>}
        </div>
        {products && <div className="mt-4"><AdminStorePublishDrafts storeId={store.id} /></div>}
      </section>
    </div>
  </>);
}
