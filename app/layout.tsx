import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Steam Trend Desk",
  description:
    "Which kinds of PC games indie developers should look at on Steam — refreshed daily from SteamDB and market trackers.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
