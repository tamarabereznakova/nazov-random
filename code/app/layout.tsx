import type { Metadata } from "next";
import { Caveat, Fredoka, Nunito } from "next/font/google";
import "./globals.css";

// Help study type: Fredoka for headings, Nunito for text, Caveat for the
// hand-written touches (hints, the logo). latin-ext for Slovak diacritics.
const fredoka = Fredoka({ subsets: ["latin", "latin-ext"], variable: "--font-fredoka" });
const nunito = Nunito({ subsets: ["latin", "latin-ext"], variable: "--font-nunito" });
const caveat = Caveat({ subsets: ["latin", "latin-ext"], variable: "--font-caveat" });

export const metadata: Metadata = {
  title: "Help study",
  description: "A tutor that won't give you the answer — it helps you find it.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fredoka.variable} ${nunito.variable} ${caveat.variable}`}>
      <body>{children}</body>
    </html>
  );
}
