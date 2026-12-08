import type { Metadata, Viewport } from "next";

import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "CiteLens — Grounded PDF AI",
  description:
    "Ask questions across your PDF library and get answers with citations that link straight to the source passage.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#11151c" },
    { media: "(prefers-color-scheme: light)", color: "#f6f7f9" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Newsreader:opsz,wght@6..72,500;6..72,600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
        <script
          // Apply the stored theme before first paint so there is no flash of
          // the wrong colour scheme on reload.
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var s = localStorage.getItem('rag-pdf-chat');
                var t = s ? JSON.parse(s).state.theme : 'dark';
                document.documentElement.classList.toggle('dark', t !== 'light');
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body className="antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
