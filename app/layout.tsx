import type {Metadata} from 'next';
import {Plus_Jakarta_Sans, JetBrains_Mono} from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Conclude AI — Multimodal Verifiable Meeting Intelligence',
  description:
    'Automated Multimodal Meeting Intelligence Platform with verifiable Minutes of the Meeting, slide extraction, click-to-verify timestamps, and decision contradiction alerts.',
  openGraph: {
    title: 'Conclude AI — Multimodal Verifiable Meeting Intelligence',
    description:
      'Automated Multimodal Meeting Intelligence Platform with verifiable Minutes of the Meeting, slide extraction, click-to-verify timestamps, and decision contradiction alerts.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Conclude AI — Multimodal Verifiable Meeting Intelligence',
    description:
      'Automated Multimodal Meeting Intelligence Platform with verifiable Minutes of the Meeting, slide extraction, click-to-verify timestamps, and decision contradiction alerts.',
  },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}>
      <body
        suppressHydrationWarning
        className="bg-slate-50 text-slate-900 font-sans antialiased selection:bg-blue-600/15 selection:text-blue-900 min-h-screen"
      >
        {children}
      </body>
    </html>
  );
}
