import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ThemeProvider } from "@/lib/theme-context";
import { UiModeProvider } from "@/lib/ui-mode-context";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { SponsorBar } from "@/components/layout/sponsor-bar";
import { BookmarksProvider } from "@/lib/bookmarks-context";
import { ToastProvider } from "@/lib/toast-context";
import StructuredDataLite from "@/components/SEO/StructuredDataLite";
import { AnalyticsScript } from "@/components/SEO/AnalyticsScript";
import { GoogleAnalytics } from "@/components/SEO/GoogleAnalytics";
import { AnalyticsTracker } from "@/components/SEO/AnalyticsTracker";
import { assetPath, SITE_URL, GOOGLE_SITE_VERIFICATION } from "@/lib/site-config";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { MotionConfig } from "framer-motion";
import { ServiceWorkerRegister } from "@/components/ui/service-worker-register";
import { SavedCopyNotice } from "@/components/ui/saved-copy-notice";

// Apply the saved/system theme before the first paint using a same-origin
// blocking asset. This keeps the static export compatible with a strict CSP.

export const metadata: Metadata = {
  title: {
    default: "FinTech Atlas — Understand the companies reshaping finance",
    template: "%s — FinTech Atlas",
  },
  description:
    "A clear, plain-language guide to the FinTech industry: what each company does, how they differ, how they make money, and what the available editorial evidence suggests.",
  metadataBase: new URL(SITE_URL),
  openGraph: {
    title: "FinTech Atlas — Understand the companies reshaping finance",
    description:
      "A plain-language guide to the FinTech industry, its leading companies, and the terms you need to understand it.",
    type: "website",
    url: SITE_URL,
    images: [
      {
        url: `${SITE_URL}/og-image.png`,
        width: 1200,
        height: 630,
        alt: "FinTech Atlas — Understand the companies reshaping finance",
      },
    ],
    siteName: "FinTech Atlas",
  },
  twitter: {
    // Intentionally only the card *format* + image. Per-page twitter:title and
    // twitter:description are omitted so X's crawler falls back to each page's
    // own og:title / og:description (set in the page-level openGraph block).
    // Defining twitter:title only at the root would lock every share to the
    // homepage's title even on per-company/category pages — the same
    // shallow-merge footgun that apply to openGraph.
    card: "summary_large_image",
    images: [`${SITE_URL}/og-image.png`],
  },
  icons: [
    {
      rel: "icon",
      url: assetPath("/globe.svg"),
    },
    {
      // iOS Safari requires a raster, square icon for home screens.
      rel: "apple-touch-icon",
      url: assetPath("/apple-touch-icon.png"),
    },
    // PWA raster icons (declared in the web manifest); referenced here so the
    // public-asset integrity test confirms none are orphaned.
    { rel: "icon", url: assetPath("/icon-192.png"), sizes: "192x192", type: "image/png" },
    { rel: "icon", url: assetPath("/icon-512.png"), sizes: "512x512", type: "image/png" },
    { rel: "icon", url: assetPath("/maskable-512.png"), sizes: "512x512", type: "image/png" },
  ],
  manifest: assetPath("/manifest.json"),
  // Google Search Console ownership verification. Omitted entirely when the
  // token is unconfigured so no empty meta tag ships.
  ...(GOOGLE_SITE_VERIFICATION
    ? { verification: { google: GOOGLE_SITE_VERIFICATION } }
    : {}),
  // robots is emitted as an explicit <meta> tag in the <head> of the layout
  // component body instead of via the `robots` export, because Next.js
  // deep-merges nested robots keys (e.g. the per-page `robots:` + root
  // `robots:`) into duplicate <meta name="robots"> tags. An explicit <meta>
  // in the <head> body is reliably replaced by per-page metadata exports.
};

// Browser/OS chrome follows the user's colour scheme instead of forcing dark.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfaf6" },
    { media: "(prefers-color-scheme: dark)", color: "#16140f" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <head>
        {/* Both pre-paint preference scripts are inlined rather than loaded as
            beforeInteractive <Script> tags. External scripts here block the
            parser on a network round-trip before first paint, and lhci's preset
            asserts `render-blocking-resources` is 0 — theme-init.js alone was
            failing that on every URL. Inlining removes the fetch entirely, so
            the attributes are set sooner, not later, and it is the pattern
            next-themes uses. `scripts/generate-security-headers.mjs` hashes
            every executable inline script per page, so each page's CSP meta
            tag is regenerated with the right hashes at build time. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(()=>{try{var s=localStorage.getItem("theme");var t=s==="light"||s==="dark"||s==="system"?s:"system";var r=t==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):t;document.documentElement.setAttribute("data-theme",r)}catch(e){}})();`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(()=>{try{var s=localStorage.getItem("ui-mode");document.documentElement.setAttribute("data-ui-mode",s==="boring"||s==="standard"?s:"standard")}catch(e){}})();`,
          }}
        />
        <AnalyticsScript />
        <GoogleAnalytics />
        {/* RSS autodiscovery (metadata `alternates.types` is not emitted by
            this Next build for static exports, so the link is literal). */}
        <link rel="alternate" type="application/rss+xml" title="FinTech Atlas — Articles &amp; Updates" href={assetPath("/feed.xml")} />
        {/* Explicit robots (see metadata comment above for why this is a <meta>
            tag in the body not an export — prevents deep-merged duplicates). */}
        <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
      </head>
      <body className="min-h-full flex flex-col bg-[var(--background)] text-[var(--foreground)] pb-14 lg:pb-0">
        <StructuredDataLite />
        <ServiceWorkerRegister />
        <AnalyticsTracker />
        <a
          href="#main-content"
          className="sr-only focus:fixed focus:w-auto focus:h-auto focus:[clip:auto] focus:m-0 focus:px-4 focus:py-2 focus:top-4 focus:left-4 focus:z-50 focus:rounded-sm focus:bg-[var(--accent)] focus:text-white focus:font-semibold focus:outline-none"
        >
          Skip to main content
        </a>
        <a
          href="#footer"
          className="sr-only focus:fixed focus:w-auto focus:h-auto focus:[clip:auto] focus:m-0 focus:px-4 focus:py-2 focus:top-4 focus:left-4 focus:z-50 focus:rounded-sm focus:bg-[var(--accent)] focus:text-white focus:font-semibold focus:outline-none"
        >
          Skip to footer
        </a>
        <ErrorBoundary>
          <MotionConfig reducedMotion="user">
          <ThemeProvider>
           <UiModeProvider>
            <ToastProvider>
              <SavedCopyNotice />
              <BookmarksProvider>
                <SiteHeader />
                <SponsorBar />
                <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">{children}</main>
                <SiteFooter />
              </BookmarksProvider>
            </ToastProvider>
           </UiModeProvider>
          </ThemeProvider>
          </MotionConfig>
        </ErrorBoundary>
      </body>
    </html>
  );
}
