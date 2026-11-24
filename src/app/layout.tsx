import type { Metadata, Viewport } from "next";
import { Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import Providers from "./providers";

// Tipografía de la dirección B (ADR 0014).
const hanken = Hanken_Grotesk({
  variable: "--font-hanken",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "USDC Wallet",
  description: "Digital dollars you can hold, spend and send.",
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
      className={`${hanken.variable} h-full bg-canvas text-ink antialiased`}
    >
      {/* suppressHydrationWarning: extensiones (ej. Grammarly) agregan atributos al body antes de React. */}
      <body suppressHydrationWarning className="min-h-full bg-canvas flex justify-center text-ink selection:bg-tint selection:text-hero">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
