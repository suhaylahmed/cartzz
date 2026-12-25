import { ArrowLeft } from "lucide-react";
import { Brand } from "../ui/brand";

export default function Privacy() {
  return <><header className="topbar"><Brand /></header><main className="article">
    <a className="article-back" href="/"><ArrowLeft size={16} /> Back to Cartfolio</a>
    <h1>Privacy</h1>
    <p>Cartfolio uses your account and shopping cart information to show your carts and their history across devices. Cartfolio’s use of information received through Chrome complies with the Chrome Web Store Limited Use requirements.</p>
    <h2>What Cartfolio collects</h2>
    <p>When you sign in, we use your Google account identifier and email for authentication. Pairing Chrome enables supported stores by default. The extension reads the product name, variant, quantity, price, product link, photo URL, and expected delivery date from tracked stores. We store those fields with the store name and time of the observation. After an add, Cartfolio can read the retailer’s cart in a temporary background tab. When Myntra is enabled, Cartfolio also records the product and confirmed wishlist changes you make there. Product photos load from the retailer’s image servers.</p>
    <p>The extension requests access to HTTPS websites so it can show a prompt on unfamiliar shops. Shopping cues stay in your browser. Syncing a new store starts when you select Track this store. You can turn off these prompts in the extension.</p>
    <p>Railway hosts the dashboard, API, and cart database. Google provides sign-in. Operational logs record service events, retailer identifiers, and error codes. Cartfolio uses cart information to provide and operate the dashboard.</p>
    <p>When the extension needs help recognizing an unfamiliar cart layout, Cartfolio may send an outline of the page structure to its AI provider. The extension masks the page text, prices, links, and photos before sending the outline.</p>
    <h2>Your controls</h2>
    <p>Pause a retailer to stop new captures. Disconnect Chrome to revoke its sync access. Use Delete cart data in the dashboard to erase your stored carts, wishlisted products, and history and revoke the paired profile. We otherwise retain your history so you can revisit it.</p>
  </main></>;
}
