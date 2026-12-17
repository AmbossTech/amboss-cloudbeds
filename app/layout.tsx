import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Amboss for Cloudbeds",
  description: "Cash App, Bitcoin, and stablecoin pay links for Cloudbeds. Funds settle directly to the hotel's own wallet.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
