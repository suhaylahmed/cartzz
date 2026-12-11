import { z } from "zod";
import { priceCurrency, storeId } from "./cart";
import { comparisonMode, comparisonProductUrl, comparisonUrl, dateRange } from "./comparison";

// A product kept from "Find live prices". It's a snapshot: the price is what the store showed when it was found.
const amount = z.int().positive().max(1_000_000_000);
export const savedOffer = z.strictObject({
  title: z.string().trim().min(1).max(300),
  store: z.string().trim().min(1).max(120),
  url: comparisonProductUrl,
  imageUrl: comparisonUrl.nullable(),
  pricePaise: amount,
  priceCurrency: priceCurrency.optional(),
  mrpPaise: amount.nullable(),
  condition: z.enum(["new", "used", "refurbished"]),
  variant: z.string().trim().min(1).max(120).nullable(),
  location: z.string().trim().min(1).max(80).nullable(),
  deliveryText: z.string().trim().min(1).max(240).nullable(),
  delivery: dateRange.nullable(),
  checkedAt: z.iso.datetime({ offset: true }),
  mode: comparisonMode,
  foundFor: z.string().trim().min(1).max(220),
  foundIn: storeId,
});
export type SavedOffer = z.infer<typeof savedOffer>;

export const listName = z.string().trim().min(1).max(60);
export const saveInput = z.union([
  z.strictObject({ listId: z.uuid(), offer: savedOffer }),
  z.strictObject({ newList: listName, offer: savedOffer }),
]);
export const removeSavedInput = z.strictObject({ itemId: z.uuid() });
export const deleteListInput = z.strictObject({ listId: z.uuid() });

export type SavedItem = SavedOffer & { id: string; savedAt: string };
export type SavedList = { id: string; name: string; createdAt: string; items: SavedItem[] };

export const savedLimits = { lists: 25, itemsPerList: 100 };
