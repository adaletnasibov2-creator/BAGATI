import { serializeJsonLd, type JsonLd } from "@/lib/structured-data";

/** One <script type="application/ld+json">, or nothing for null. serializeJsonLd escapes "<" so seller text is safe. */
export function JsonLdScript({ data }: { data: JsonLd | null }) {
  return data ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}/> : null;
}
