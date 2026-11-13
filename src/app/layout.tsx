import type { Metadata, Viewport } from "next";
import { Geist, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import Providers from "./providers";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "USDC Wallet - Amoy Testnet",
  description: "Wallet USDC en Polygon Amoy con Privy",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${jetbrainsMono.variable} h-full bg-slate-50 text-slate-900 antialiased`}
    >
      {/* suppressHydrationWarning: extensiones (ej. Grammarly) agregan atributos al body antes de React. */}
      <body suppressHydrationWarning className="min-h-full bg-slate-100/90 flex justify-center text-slate-900 selection:bg-blue-100 selection:text-blue-700">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
