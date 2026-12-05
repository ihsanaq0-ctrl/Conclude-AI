import type {Metadata} from 'next';
import {Plus_Jakarta_Sans, Inter, JetBrains_Mono} from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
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
    <html
      lang="en"
      className={`${plusJakarta.variable} ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        className="bg-[#F0F4F9] text-[#1F1F1F] font-sans antialiased selection:bg-[#D3E3FD] selection:text-[#041E49] min-h-screen"
      >
        {children}
      </body>
    </html>
  );
}
