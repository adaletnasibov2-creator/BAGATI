/** Rəylər (/admin/reviews): list with delete. Moved unchanged from app/admin/[...section]/page.tsx. */
import AdminMutationForm from "@/components/admin-mutation-form";
import { Filters } from "@/components/admin-list-filters";
import { prisma } from "@/lib/prisma";
import { type SectionContext, Header, Table, Pager } from "./shared";
import { adminSearchContains } from "@/lib/admin-list-where";

export async function renderReviews({ q, page, take, skip, pageQuery, owner, shell }: SectionContext) {
  const where:any=q?{OR:[{comment:adminSearchContains(q)},{product:{name:adminSearchContains(q)}},{user:{email:adminSearchContains(q)}}]}:{};const [rows,total]=await Promise.all([prisma.review.findMany({where,include:{product:{include:{store:{select:{name:true}}}},user:{select:{email:true}}},orderBy:{createdAt:"desc"},skip,take}),prisma.review.count({where})]);return shell(<><Header title="Rəylər" detail={owner?"Moderasiya silmə əməliyyatı və audit qeydi yaradır.":undefined}/><Filters path="/admin/reviews" q={q}/><Table rows={rows} columns={[{label:"Məhsul / mağaza",cell:r=><span>{r.product.name}<small className="block text-fg-secondary">{r.product.store.name}</small></span>},{label:"Müştəri",cell:r=>r.user.email},{label:"Reytinq",cell:r=>`${r.rating}/5`},{label:"Rəy",cell:r=>r.comment||"—"},{label:owner?"Tarix / əməl":"Tarix",cell:r=><div>{r.createdAt.toLocaleDateString("az-AZ")}{owner&&<AdminMutationForm resource="reviews" method="DELETE" className="mt-2" fields={[{name:"id",label:"",type:"hidden",value:r.id}]} button="Rəyi sil" confirmMessage="Bu rəyi silmək istədiyinizə əminsiniz?"/>}</div>} ]}/><Pager path="/admin/reviews" page={page} total={total} query={pageQuery}/></>);
}
