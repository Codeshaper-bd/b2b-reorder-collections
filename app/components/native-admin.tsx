import type { ReactNode } from "react";

// Presentation-only wrappers: Shopify owns typography, color and spacing.
export function AdminPage({ heading, children }: { heading: string; children: ReactNode }) {
  return <s-page heading={heading}>{children}</s-page>;
}

export function AdminSection({ heading, children }: { heading: string; children: ReactNode }) {
  return <s-section heading={heading}>{children}</s-section>;
}

export function PendingData({ children }: { children: ReactNode }) {
  return <s-paragraph>{children}</s-paragraph>;
}
