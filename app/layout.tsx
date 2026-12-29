import type { Metadata } from "next";
import { Geist, Geist_Mono, Roboto } from "next/font/google";
import "./globals.css";
import { SeasonalEventProvider } from "../components/events/SeasonalEventProvider";
import "driver.js/dist/driver.css";

const roboto = Roboto({
  variable: "--font-roboto",
  weight: ["400", "500", "700"],
  subsets: ["latin", "vietnamese"],
  display: "swap",
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.sahotask.site").replace(/\/+$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Saho Task System - Hệ thống quản lý task & báo cáo",
    template: "%s",
  },
  description: "Saho Task (sahotask.site) — Hệ thống quản lý công việc, milestones, tiến độ và thưởng phạt nội bộ đội ngũ Saho / GMM.",
  applicationName: "Saho Task",
  keywords: [
    "Saho Task",
    "sahotask",
    "sahotask.site",
    "Saho Task System",
    "GMM Task",
    "Quản lý công việc Saho",
  ],
  alternates: {
    canonical: SITE_URL,
  },
  openGraph: {
    title: "Saho Task System - Hệ thống quản lý task & báo cáo",
    description: "Saho Task (sahotask.site) — Hệ thống quản lý công việc, milestones và báo cáo tiến độ đội ngũ Saho / GMM.",
    url: SITE_URL,
    siteName: "Saho Task",
    locale: "vi_VN",
    type: "website",
    images: [
      {
        url: "/logo.png",
        width: 512,
        height: 512,
        alt: "Saho Task System",
      },
    ],
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: [
      { url: "/favicon-48.png", sizes: "48x48", type: "image/png" },
      { url: "/favicon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon.ico",
    apple: "/favicon-192.png",
  },
  manifest: "/manifest.json",
};

const sahoBrandJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: "Saho Task",
      url: SITE_URL,
      logo: {
        "@type": "ImageObject",
        url: `${SITE_URL}/favicon-192.png`,
        width: 192,
        height: 192,
      },
    },
    {
      "@type": "WebSite",
      name: "Saho Task",
      alternateName: ["Saho Task System", "sahotask"],
      url: SITE_URL,
    },
    {
      "@type": "SoftwareApplication",
      name: "Saho Task System",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: SITE_URL,
      image: `${SITE_URL}/favicon-192.png`,
      description:
        "Hệ thống quản lý task, milestones, lịch sử công việc và báo cáo tiến độ đội ngũ Saho / GMM.",
    },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="vi"
      suppressHydrationWarning
      className={`${roboto.variable} ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body suppressHydrationWarning className="min-h-full flex flex-col font-sans">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(sahoBrandJsonLd) }}
        />
        <SeasonalEventProvider>
          {children}
        </SeasonalEventProvider>
      </body>
    </html>
  );
}
