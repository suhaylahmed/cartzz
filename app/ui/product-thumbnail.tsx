"use client";

import { useState } from "react";
import { ShoppingBag } from "lucide-react";
import { flipkartDisplayImage, type Item } from "@/lib/cart";

export function ProductThumbnail({ item }: { item: Item }) {
  const [failed, setFailed] = useState<string>();
  const [failedOriginal, setFailedOriginal] = useState<string>();
  const original = item.imageUrl;
  const larger = flipkartDisplayImage(original);
  const image = larger && larger !== failed ? larger : original;
  return <span className="product-thumb" aria-hidden="true">
    {image && failedOriginal !== image
      ? <img src={image} alt="" width={256} height={256} loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => image === original ? setFailedOriginal(image) : setFailed(image)} />
      : <ShoppingBag size={24} strokeWidth={1.5} />}
  </span>;
}
