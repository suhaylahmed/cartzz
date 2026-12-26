import type { Metadata } from "next";
import { TryCarts } from "./try-carts";
import "./try.css";

export const metadata: Metadata = {
  title: "Try Cartzz — Live price comparisons",
  description: "Choose an item from a sample cart and see Cartzz check the exact product, alternatives, or second-hand offers.",
  robots: { index: false, follow: false },
};

export default function TryPage() {
  return <TryCarts />;
}
