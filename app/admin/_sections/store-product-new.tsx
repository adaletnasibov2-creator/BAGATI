/**
 * ADMIN-PRODUCTS-3: "Yeni məhsul" (/admin/stores/:id/products/new). The seller's create form in admin mode: it posts to
 * POST /api/admin/stores/:id/products (always a draft), uploads to the admin store assets route and opens the admin
 * product page after saving. Categories and brands are read exactly as the seller's product API reads them.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import VendorProductCreateForm from "@/components/vendor-product-create-form";
import { AdminDetailHeader } from "@/components/admin-ui/detail-header";
import { flattenCategoryTree, type CategoryRow } from "@/lib/category-tree";
import { ADMIN_BACK_LINKS } from "@/lib/admin-power-1";
import { prisma } from "@/lib/prisma";
import { type SectionContext } from "./shared";

const STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export async function renderStoreProductNew({ parts, sp, shell }: SectionContext) {
  // PRODUCT-ENTRY-P3: "Surətini yarat" on the admin product page opens this page with ?copy=<product id>.
  const copyFrom = typeof sp.copy === "string" && STORE_ID_PATTERN.test(sp.copy) ? sp.copy : null;
  const storeId = parts[1];
  if (!STORE_ID_PATTERN.test(storeId)) notFound();
  const [store, categories, brands] = await Promise.all([
    prisma.store.findUnique({ where: { id: storeId }, select: { id: true, name: true } }),
    prisma.category.findMany({ where: { isActive: true }, select: { id: true, name: true, slug: true, parentId: true, sortOrder: true, iconKey: true, imageUrl: true, requiresSize: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.brand.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  if (!store) notFound();
  const id = encodeURIComponent(store.id);
  return shell(<>
    <AdminDetailHeader back={ADMIN_BACK_LINKS.stores} title="Yeni məhsul" detail={<Link href={`/admin/stores/${id}`} className="font-medium text-primary">{store.name}</Link>}/>
    <VendorProductCreateForm
      storeId={store.id}
      categories={flattenCategoryTree(categories.map((category: Omit<CategoryRow, "isActive">) => ({ ...category, isActive: true })))}
      brands={brands}
      canSell={false}
      copyFrom={copyFrom}
      admin={{ submitUrl: `/api/admin/stores/${id}/products`, assetsUrl: `/api/admin/stores/${id}/assets`, savedUrlPrefix: "/admin/products/", copyUrlPrefix: "/api/admin/products/" }}
    />
  </>);
}
