import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./theme.css";
import { Providers } from "@/components/providers";

const dmSans = localFont({
  src: "../../public/fonts/dm-sans.woff2",
  weight: "400 900",
  display: "swap",
  variable: "--dm-sans",
});

export const metadata: Metadata = {
  title: "Negotiation Arena",
  description: "AI-driven multi-agent negotiation training and simulation platform"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={dmSans.variable} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <noscript>
          <style>{`#home .story-track, #home .feature-guide, #home .table-stage, #home .guide-stage { height: auto !important; margin: 0 !important; position: static !important; }
          #home .hero, #home .offer-story, #home .guide-rail { display: block !important; }
          #home .story-step, #home .limit-reveal, #story-title, #home .price-plot { visibility: visible !important; opacity: 1 !important; }`}</style>
        </noscript>
        {/* Apply the saved preference before first paint. */}
        <script dangerouslySetInnerHTML={{ __html: `try {
          if (JSON.parse(localStorage.getItem('na.ui'))?.state?.lightMode === true)
            document.documentElement.dataset.theme = 'light'
        } catch {}` }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
