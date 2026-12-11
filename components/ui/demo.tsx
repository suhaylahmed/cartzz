"use client";

import { useState } from "react";
import NumberFlow, { type Value } from "@number-flow/react";

const values: Value[] = [398.43, -3243.5, 1435237];

export function NumberFlowDemo() {
  const [currentIndex, setCurrentIndex] = useState(0);

  return <button type="button" style={{ display: "grid", gap: 12, justifyItems: "center", fontSize: 40 }}
    onClick={() => setCurrentIndex(previous => (previous + 1) % values.length)}>
    <NumberFlow value={values[currentIndex]} trend={0} respectMotionPreference />
    <span style={{ fontSize: 14 }}>Change value</span>
  </button>;
}
