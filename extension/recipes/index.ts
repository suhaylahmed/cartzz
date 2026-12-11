import type { Recipe, WebStoreId } from "../../lib/web-stores";

/** Recipes shipped with the extension for stores in the web catalog, keyed by registrable domain. */
const recipes: Record<string, Recipe> = {};

export function bundledRecipe(store: WebStoreId): Recipe | null {
  return recipes[store.slice(4)] ?? null;
}
