import { ArrowLeft } from "lucide-react";
import { Brand } from "../ui/brand";

export default function Privacy() {
  return <><header className="topbar"><Brand /></header><main className="article">
    <a className="article-back" href="/"><ArrowLeft size={16} /> Back to Cartzz</a>
    <h1>Privacy</h1>
    <p>Cartzz uses your account and shopping cart information to show your carts and their history across devices. Cartzz’s use of information received through Chrome complies with the Chrome Web Store Limited Use requirements.</p>
    <h2>What Cartzz collects</h2>
    <p>When you sign in, we use your Google account identifier and email for authentication. Pairing Chrome enables supported stores by default. The extension reads the product name, variant, quantity, price, product link, photo URL, and expected delivery date from tracked stores. When a cart shows no delivery date, the extension uses the one on the product page you open. Dates for products that aren’t in your cart stay in your browser until you close it. We store those fields with the store name and time of the observation. After an add, Cartzz can read the retailer’s cart in a temporary background tab. When Myntra is enabled, Cartzz also records the product and confirmed wishlist changes you make there. For IKEA, it also records the Saved for later list on your cart page. Product photos load from the retailer’s image servers.</p>
    <p>The store extension starts with access to the Cartzz dashboard and its bundled retailers. If you turn on New-store prompts, it asks for additional HTTPS access to recognize unfamiliar shops. Shopping cues stay in your browser. Syncing a new store starts when you select Track this store. You can turn off these prompts in the extension.</p>
    <p>Railway hosts the dashboard, API, and cart database. Google provides sign-in. Operational logs record service events, retailer identifiers, and error codes. Cartzz uses cart information to provide and operate the dashboard.</p>
    <p>The published extension recognizes cart layouts in your browser and doesn’t send page outlines to an AI provider. Local development builds can send an outline of an unfamiliar cart page to learn its layout. They mask the page text, prices, links, and photos first.</p>
    <p>When you request a price comparison, Cartzz uses the selected product and variant to search public retailer listings. The comparison service uses an AI provider to identify the product and read listing details. Cartzz uses this information to return the comparison you requested.</p>
    <h2>Your controls</h2>
    <p>Pause a retailer to stop new captures. Disconnect Chrome to revoke its sync access. Use Delete cart data in the dashboard to erase your stored carts, wishlisted and saved products, and history and revoke the paired profile. We otherwise retain your history so you can revisit it.</p>
  </main></>;
}
