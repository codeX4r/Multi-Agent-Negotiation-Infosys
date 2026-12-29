import type { Metadata } from "next";
import "./globals.css";
import "./theme.css";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: "Negotiation Arena",
  description: "AI-driven multi-agent negotiation training and simulation platform"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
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
