import { ProductShelf } from "@/components/home/product-shelf";
import { ProductCard } from "@/components/product-card";
import { PILOT_READY_TEXT } from "@/lib/pilot-ready-text";
import type { MoreFromStoreCard } from "@/lib/store-more-products";
import type { ProductRating } from "@/lib/product-ratings";

/**
 * PILOT-READY-1 item 6: the same store's other products on the product page, in the home page's shelf (the shared
 * card, the shared track widths, arrows from 640 px, swipe on phones) with "Hamısına bax" to the store page.
 * Kicker = the store name. Nothing is rendered when the store has no other public product.
 */
export function StoreMoreProducts({ storeId, storeName, cards, ratings }: { storeId: string; storeName: string; cards: readonly MoreFromStoreCard[]; ratings?: ReadonlyMap<string, ProductRating> }) {
  if (!cards.length) return null;
  return <ProductShelf id="store-more-products" eyebrow={storeName} title={PILOT_READY_TEXT.moreFromStore} href={`/stores/${storeId}`} actionLabel="Hamısına bax" className="mt-10" count={cards.length}>
    {cards.map((card) => <div key={card.id} className="min-w-0 snap-start">
      <ProductCard id={card.id} name={card.name} price={card.price} originalPrice={card.originalPrice} store={card.store} storeHref={card.storeHref} campaignName={card.campaignName} image={card.image} secondaryImage={card.secondaryImage} stock={card.stock} variantCount={card.variantCount} rating={ratings?.get(card.id)}/>
    </div>)}
  </ProductShelf>;
}
