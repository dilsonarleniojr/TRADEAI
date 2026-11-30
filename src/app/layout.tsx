import type { Metadata, Viewport } from "next";
import { Inter, Instrument_Sans, Instrument_Serif } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import { FeatureFlagProvider } from "@/components/providers/feature-flag-provider";
import { ObservabilityProvider } from "@/components/observability/observability-provider";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#09090B",
};

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
  variable: "--font-instrument-sans",
  display: "swap",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-instrument-serif",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Crypto IA Pro - Advanced Trading & Analysis Platform",
  description:
    "Advanced cryptocurrency trading platform with AI-powered analysis, automated trading bots, and comprehensive market insights.",
  keywords: [
    "Crypto",
    "Trading",
    "AI",
    "Bitcoin",
    "Ethereum",
    "Cryptocurrency",
    "Bot Trading",
  ],
  icons: {
    icon: "https://z-cdn.chatglm.cn/z-ai/static/logo.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      className={`${inter.variable} ${instrumentSans.variable} ${instrumentSerif.variable}`}
      suppressHydrationWarning
    >
      <body
        className="antialiased bg-background text-foreground font-sans selection:bg-blue-500/20 selection:text-foreground"
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem={true}
          disableTransitionOnChange
        >
          <ObservabilityProvider>
            <FeatureFlagProvider>
              {children}
              <Toaster />
            </FeatureFlagProvider>
          </ObservabilityProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

