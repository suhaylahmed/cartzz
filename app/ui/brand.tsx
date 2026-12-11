import { ShoppingBag } from "lucide-react";
import { storeLogoForUrl } from "@/lib/cart";

export function Brand() {
  return <a className="brand" href="/" aria-label="Cartfolio home">
    <span className="brand-icon"><ShoppingBag size={19} strokeWidth={1.75} aria-hidden="true" /></span>
    <span>cartfolio<span className="brand-period">.</span></span>
  </a>;
}

export function RetailerLogo({ url, size = 16 }: { url: string; size?: number }) {
  const logo = storeLogoForUrl(url);
  return logo ? <img className="retailer-inline-logo" src={logo} width={size} height={size} alt="" /> : null;
}
