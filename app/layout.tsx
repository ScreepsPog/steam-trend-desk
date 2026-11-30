import type { Metadata, Viewport } from "next";
import { Barlow } from "next/font/google";
import DeskTitleBar from "@/components/DeskTitleBar";
import ThemeSwitch from "@/components/ThemeSwitch";
import "./globals.css";

// Barlow is downloaded at build time and served by the app itself (no request to Google at runtime).
const barlow = Barlow({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-barlow", display: "swap" });

export const metadata: Metadata = {
  title: "Steam Trend Desk",
  description:
    "Which kinds of PC games indie developers should look at on Steam — refreshed daily from SteamDB and market trackers.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e9eef3" },
    { media: "(prefers-color-scheme: dark)", color: "#1b2838" },
  ],
};

// Applies a saved theme choice before the first paint (see components/ThemeSwitch.tsx).
// Inside the desktop app it also marks <html> with data-desk, so the page leaves room for the title bar from the
// first frame: the Rust app (desktop/) is recognised by its bridge, which runs before the page's own scripts
// (data-shell="tauri"); the older Electron app adds "SteamTrendDesk/" to the user agent.
const THEME_SCRIPT = `try{var t=localStorage.getItem("std:theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}if(window.__TAURI_INTERNALS__){document.documentElement.dataset.desk="1";document.documentElement.dataset.shell="tauri"}else if(/ SteamTrendDesk\\//.test(navigator.userAgent))document.documentElement.dataset.desk="1"`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={barlow.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <DeskTitleBar />
        {children}
        <footer className="site-foot">
          <span>Theme</span>
          <ThemeSwitch />
        </footer>
      </body>
    </html>
  );
}
