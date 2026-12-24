import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Script from "next/script";
import "@fontsource/pixelify-sans/latin-400.css";
import "@fontsource/pixelify-sans/latin-700.css";
import "@fontsource/atkinson-hyperlegible/latin-400.css";
import "@fontsource/atkinson-hyperlegible/latin-700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Infinite RPG — an AI Game Master campaign",
  description: "A never-ending, deterministic-rules RPG where the AI narrates and the engine rolls the dice.",
  icons: { icon: "/assets/icons/d20.svg" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b0614" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Script src="https://js.puter.com/v2/" strategy="afterInteractive" />
      </body>
    </html>
  );
}
