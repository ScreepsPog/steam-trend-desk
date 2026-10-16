import type { Metadata, Viewport } from "next";
import ThemeSwitch from "@/components/ThemeSwitch";
import "./globals.css";

export const metadata: Metadata = {
  title: "Steam Trend Desk",
  description:
    "Which kinds of PC games indie developers should look at on Steam — refreshed daily from SteamDB and market trackers.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f6f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0d1117" },
  ],
};

// Applies a saved theme choice before the first paint (see components/ThemeSwitch.tsx).
const THEME_SCRIPT = `try{var t=localStorage.getItem("std:theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {children}
        <footer className="site-foot">
          <span>Theme</span>
          <ThemeSwitch />
        </footer>
      </body>
    </html>
  );
}
