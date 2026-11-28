import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Learning Platform",
  description: "AI-assisted course material, knowledge base and learning modules",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
