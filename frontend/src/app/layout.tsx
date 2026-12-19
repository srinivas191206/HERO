import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Noto_Sans_Telugu, Noto_Sans_Devanagari } from 'next/font/google';
import './globals.css';
import { AuthProvider } from '../context/AuthContext';
import { AppProvider } from '../context/AppContext';
import { I18nProvider } from '../context/I18nContext';
import { GlobalAccessibilityControls } from '../components/shared/GlobalAccessibilityControls';

const inter = Inter({
  variable: '--font-sans',
  subsets: ['latin'],
});

const jetbrainsMono = JetBrains_Mono({
  variable: '--font-mono',
  subsets: ['latin'],
});

const notoSansTelugu = Noto_Sans_Telugu({
  variable: '--font-telugu',
  subsets: ['telugu'],
  weight: ['400', '500', '600', '700'],
});

const notoSansDevanagari = Noto_Sans_Devanagari({
  variable: '--font-devanagari',
  subsets: ['devanagari'],
  weight: ['400', '500', '600', '700'],
});

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: 'ResilientLink • HERO – Hybrid Emergency Response & Operations',
  description: 'Offline Police & Disaster Communication System',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} ${notoSansTelugu.variable} ${notoSansDevanagari.variable} h-full antialiased`}
    >
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="ResilientLink" />
        <link rel="apple-touch-icon" href="/ap-police-logo.png" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="theme-color" content="#0284c7" />
      </head>
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900 font-sans overflow-x-hidden">
        <I18nProvider>
          <AuthProvider>
            <AppProvider>
              {children}
              <GlobalAccessibilityControls />
            </AppProvider>
          </AuthProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
