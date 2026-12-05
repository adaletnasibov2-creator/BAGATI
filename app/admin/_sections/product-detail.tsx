/** Məhsul (/admin/products/:id). Moved unchanged from app/admin/[...section]/page.tsx. */
import { notFound } from "next/navigation";
import VendorProductEditor from "@/components/vendor-product-editor";
// SIZE-1 S1: the variant table shows the options ("Ölçü: M") next to the name.
// VARIANTS-FIX-1 F6: and whether each variant is switched on ("Aktiv") or off ("Deaktiv", existing admin words).
import { variantLabel } from "@/lib/order-line-variant";
import { prisma } from "@/lib/prisma";
import { type SectionContext, card, productStatuses, Table, StatusForm } from "./shared";
import { AdminDetailHeader } from "@/components/admin-ui/detail-header";
import { AdminStatusBadge } from "@/components/admin-ui/admin-status-badge";
import { formatMoney } from "@/lib/format-money";
import { ProductRowActions } from "@/components/product-actions";
// SIZE-1 S5: badge Z6 on a live product in a size category without a size (nothing hidden or blocked).
import { Badge } from "@/components/ui/badge";
import { liveProductMissingSize, SIZE_1_TEXT } from "@/lib/size-requirement";

export async function renderProductDetail({ parts, shell }: SectionContext) {
  const product=await prisma.product.findUnique({where:{id:parts[1]},include:{store:{select:{id:true,name:true,vendor:{select:{displayName:true,user:{select:{email:true}}}}}},category:{include:{parent:{select:{requiresSize:true}}}},brand:true,variants:{include:{inventory:true}},inventory:true,reviews:{take:10,orderBy:{createdAt:"desc"},include:{user:true}},_count:{select:{orderItems:true}}}});
  if(!product)notFound();
  // PRODUCT-ENTRY-P3: the shared product editor in admin mode (it reads GET /api/admin/products/<id> and saves with
  // PATCH there; the older admin form was removed). Status form and Arxivlə / Aktiv et / Sil stay above it.
  const pid=encodeURIComponent(product.id),sid=encodeURIComponent(product.storeId);
  const editor={loadUrl:`/api/admin/products/${pid}`,saveUrl:`/api/admin/products/${pid}`,assetsUrl:`/api/admin/stores/${sid}/assets`,duplicateHref:`/admin/stores/${sid}/products/new?copy=${pid}`};
  return shell(<><AdminDetailHeader title={product.name} detail={`${product.store.name} · ${product.store.vendor.displayName} · ${product.store.vendor.user.email}`} badge={<><AdminStatusBadge kind="product" value={product.status}/>{liveProductMissingSize(product)&&<Badge tone="gold" data-size-missing="">{SIZE_1_TEXT.badge}</Badge>}</>}/><section className={`${card} mb-5`}><div className="grid gap-3 text-sm sm:grid-cols-2"><p>Məhsul kodu: {product.sku||"—"}</p><p>Kateqoriya: {product.category?.name||"—"}</p><p>Brend: {product.brand?.name||"—"}</p><p>Qiymət: {formatMoney(product.price)} · Endirim: {product.discountPrice?formatMoney(product.discountPrice):"—"}</p><p>Stok: {product.inventory.reduce((n:number,i:any)=>n+i.quantity,0)}</p><p>Yaradılıb: {product.createdAt.toLocaleString("az-AZ")}</p></div><StatusForm resource="products" id={product.id} status={product.status} options={productStatuses} button="Statusu yenilə" confirm="Məhsul statusunu dəyişmək istəyirsiniz?"/><ProductRowActions className="mt-4" actionsUrl="/api/admin/products/actions" product={{id:product.id,status:product.status,orderCount:product._count.orderItems}} deletedHref={`/admin/products?storeId=${encodeURIComponent(product.storeId)}`}/></section><section className="mb-5"><VendorProductEditor storeId={product.storeId} productId={product.id} admin={editor}/></section>{product.images.length>0&&<div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">{product.images.map((img:string)=><img key={img} src={img} alt="" className="aspect-square w-full rounded-xl object-cover"/>)}</div>}<Table rows={product.variants} columns={[{label:"Variant",cell:r=>variantLabel(r.name,r.options)},{label:"Məhsul kodu",cell:r=>r.sku||"—"},{label:"Stok",cell:r=>r.inventory.reduce((n:number,i:any)=>n+i.quantity,0)},{label:"Status",cell:r=><span data-variant-status={r.isActive?"active":"off"}>{r.isActive?"Aktiv":"Deaktiv"}</span>}]} empty="Variant yoxdur."/><h2 className="mb-3 mt-6 font-semibold">Son rəylər</h2><Table rows={product.reviews} columns={[{label:"Alıcı",cell:r=>r.user.email},{label:"Qiymət",cell:r=>`${r.rating}/5`},{label:"Rəy",cell:r=>r.comment||"—"},{label:"Tarix",cell:r=>r.createdAt.toLocaleDateString("az-AZ")}]} empty="Rəy yoxdur."/></>);
}
