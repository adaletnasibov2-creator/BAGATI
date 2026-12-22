/** Mağazalar (/admin/stores): list. Moved from app/admin/[...section]/page.tsx; Phase B UI kit (PageHeader, responsive DataTable, empty state). */
import Link from "next/link";
import AdminStoreActivationAction from "@/components/admin-store-activation-action";
import AdminStoreArchiveAction from "@/components/admin-store-archive-action";
import { storesListWhere } from "@/lib/admin-list-where";
import { AdminListToolbar } from "@/components/admin-list-toolbar";
import { Filters, FilterSelect } from "@/components/admin-list-filters";
import { prisma } from "@/lib/prisma";
import { type SectionContext, storeStatuses, formatStoreCityName, formatSubscriptionSummary, Pager } from "./shared";
import { AdminStatusBadge } from "@/components/admin-ui/admin-status-badge";
import { adminStatusOptions } from "@/lib/admin-labels";
import { PageHeader } from "@/components/admin-ui/page-header";
import { DataTable } from "@/components/admin-ui/data-table";
import { buttonClass } from "@/components/admin-ui/styles";
import { adminStoreOrderCount } from "@/lib/payments/unpaid-order-visibility";

export async function renderStores({ sp, q, page, take, skip, pageQuery, owner, mayChange, shell }: SectionContext) {
  // ADMIN-POWER-1: the same filter as before, shared with the CSV export (lib/admin-list-where.ts).
  const where=storesListWhere(sp,q);
  const [rows,total,cities,vendors]=await Promise.all([prisma.store.findMany({where,select:{id:true,name:true,status:true,isActive:true,legalInfoApproved:true,adminManaged:true,city:{select:{name:true,isActive:true}},vendor:{select:{displayName:true,user:{select:{email:true}}}},subscription:{select:{status:true,plan:{select:{name:true}}}},_count:{select:{products:true,storeOrders:adminStoreOrderCount()}}},orderBy:{createdAt:"desc"},skip,take}),prisma.store.count({where}),prisma.city.findMany({orderBy:{name:"asc"},select:{id:true,name:true}}),prisma.vendorProfile.findMany({orderBy:{displayName:"asc"},select:{id:true,displayName:true,user:{select:{email:true}}}})]);
  const vendorOptions=vendors.map((vendor:any)=>({id:vendor.id,name:`${vendor.displayName} · ${vendor.user.email}`}));
  return shell(<><PageHeader title="Mağazalar" description="İctimai görünürlük mağaza aktivliyindən, satış hüququ isə ayrıca hüquqi baxış və abunəlik qaydalarından asılıdır." actions={owner?<Link className={buttonClass("primary")} href="/admin/stores/new">+ Mağaza yarat</Link>:undefined}/><AdminListToolbar path="/admin/stores" sp={sp} options={adminStatusOptions("store",storeStatuses)} selected={storeStatuses.includes(sp.status??"")?sp.status!:""} exportList={owner?"stores":undefined}/><Filters path="/admin/stores" q={q}><FilterSelect name="status" label="Status" values={adminStatusOptions("store",storeStatuses)} selected={sp.status}/><FilterSelect name="cityId" label="Şəhər" values={cities} selected={sp.cityId}/><FilterSelect name="vendorId" label="Satıcı" values={vendorOptions} selected={sp.vendorId}/></Filters><DataTable rows={rows} rowKey={r=>r.id} empty="Mağaza tapılmadı." emptyDescription={q||sp.status||sp.cityId||sp.vendorId?"Filtrləri dəyişin və ya təmizləyin.":undefined} columns={[{label:"Mağaza",cell:r=><Link className="font-semibold text-primary hover:underline" href={`/admin/stores/${r.id}`}>{r.name}</Link>},{label:"Satıcı",cell:r=><span>{r.vendor?.displayName || "Satıcı yoxdur"}<small className="block text-fg-secondary">{r.vendor?.user?.email || "E-poçt yoxdur"}</small></span>},{label:"Şəhər",cell:r=>formatStoreCityName(r.city)},...(owner?[{label:"İdarəetmə / paket",cell:(r:(typeof rows)[number])=>r.adminManaged?"Admin tərəfindən · ödənişsiz":formatSubscriptionSummary(r.subscription)}]:[]),{label:"Status / görünürlük",cell:r=><span><AdminStatusBadge kind="store" value={r.status}/> · {r.status === "ACTIVE" && r.isActive ? "ictimai görünür" : "ictimai gizlidir"}</span>},{label:"Məhsul / sifariş",cell:r=>`${r._count.products} / ${r._count.storeOrders}`},...(mayChange("stores")?[{label:"İdarəetmə",cell:(r:(typeof rows)[number])=><div className="flex flex-wrap items-start gap-2"><AdminStoreActivationAction storeId={r.id} status={r.status} isActive={r.isActive} legalInfoApproved={r.legalInfoApproved}/>{owner&&<AdminStoreArchiveAction storeId={r.id} storeName={r.name} redirectToList={false} compact showArchive={false}/>}</div>}]:[]) ]}/><Pager path="/admin/stores" page={page} total={total} query={pageQuery}/></>);
}
