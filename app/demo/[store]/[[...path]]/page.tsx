import { notFound } from "next/navigation";
import { fixtureMode } from "@/server/db";
import { isCoreStore, storeId } from "@/lib/cart";
import { Fixture } from "./fixture";

export const dynamic = "force-dynamic";

export default async function StoreDemo({ params }: { params: Promise<{ store: string; path?: string[] }> }) {
  const { store, path = [] } = await params;
  const parsed = storeId.safeParse(store);
  if (!fixtureMode() || !parsed.success || !isCoreStore(parsed.data)) notFound();
  const valid = path.length === 0 || (path.length === 1 && path[0] === "shop")
    || (path.length === 2 && path[0] === "product");
  if (!valid) notFound();
  return <Fixture store={parsed.data} mode={!path.length ? "cart" : "shop"} />;
}
