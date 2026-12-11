import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./styles.css";
import "./app.css";
import "./landing.css";

export const metadata: Metadata = {
  title: "Cartfolio — Shopping carts",
  description: "Your shopping carts, delivery estimates, and cart history in one place."
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff"
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-IN"><body>{children}</body></html>;
}
