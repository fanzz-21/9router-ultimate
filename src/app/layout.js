import { Inter } from "next/font/google";
import localFont from "next/font/local";
import { GoogleAnalytics } from "@next/third-parties/google";
import "./globals.css";
import { ThemeProvider } from "@/shared/components/ThemeProvider";
import "@/lib/network/initOutboundProxy"; // Auto-initialize outbound proxy env
import "@/shared/services/bootstrap"; // Auto-run initializeApp (watchdog, auto-resume tunnel)
import { initConsoleLogCapture } from "@/lib/consoleLogBuffer";
import { RuntimeI18nProvider } from "@/i18n/RuntimeI18nProvider";
import { COLOR_MODE_BOOT_SCRIPT } from "@/lib/theme/colorMode";
import { ACCENT_BOOT_SCRIPT } from "@/lib/theme/accent";
import { VISUAL_THEME_BOOT_SCRIPT } from "@/lib/theme/visualTheme";

// Hook console immediately at module load time (server-side only, runs once)
initConsoleLogCapture();

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

// Heading face of the Unicorn theme (Faculty Glyphic, SIL OFL 1.1, by Faculty Glyphic Project Authors).
// Next 14.2's next/font/google catalogue does not list it, so the woff2 ships in src/app/fonts and
// next/font/local serves it from our own origin. Either way the browser never contacts Google.
const facultyGlyphic = localFont({
  src: "./fonts/FacultyGlyphic-Regular.woff2",
  weight: "400",
  style: "normal",
  variable: "--font-faculty",
  display: "swap",
  fallback: ["Georgia", "serif"],
});

export const metadata = {
  title: "9Router - AI Infrastructure Management",
  description: "One endpoint for all your AI providers. Manage keys, monitor usage, and scale effortlessly.",
  icons: {
    icon: "/icon.png",
    apple: "/icon.png",
  },
};

export const viewport = {
  // Browser chrome colour on mobile. Follows the OS; the in-app light/dark choice is applied by
  // the boot script and cannot change this static metadata.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f1e4" },
    { media: "(prefers-color-scheme: dark)", color: "#191817" },
  ],
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Lock the neobrutalist palette and apply the saved light/dark choice before first paint,
            so a dark-mode user never sees a flash of the light theme. */}
        <script dangerouslySetInnerHTML={{ __html: COLOR_MODE_BOOT_SCRIPT }} />
        {/* Apply the saved accent colour before first paint, same reason as the mode above. */}
        <script dangerouslySetInnerHTML={{ __html: ACCENT_BOOT_SCRIPT }} />
        {/* Apply the saved visual theme last: a dark-only theme (Unicorn) forces dark over the mode above. */}
        <script dangerouslySetInnerHTML={{ __html: VISUAL_THEME_BOOT_SCRIPT }} />
        <script
          dangerouslySetInnerHTML={{
            /* Reveal icon glyphs once the icon font is usable. document.fonts.ready
               settles when font loading is idle, which is later and more reliable
               than a single load() callback (that one can resolve before the woff2
               is decoded). setTimeout is the backstop: icons must never stay at
               opacity 0 just because the font request was slow or failed. */
            __html: `var d=document,r=d.documentElement;r.classList.add('fonts-loading');var f=function(){r.classList.add('fonts-loaded');r.classList.remove('fonts-loading')};if(d.fonts&&d.fonts.ready){d.fonts.ready.then(f).catch(f);setTimeout(f,1500)}else{f()}`,
          }}
        />
      </head>
      <body className={`${inter.variable} ${facultyGlyphic.variable} font-sans antialiased`}>
        <ThemeProvider>
          <RuntimeI18nProvider>
            {children}
          </RuntimeI18nProvider>
        </ThemeProvider>
        <GoogleAnalytics gaId={"G-LC959F603F"} />
      </body>
    </html>
  );
}
