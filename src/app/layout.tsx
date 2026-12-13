import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Ephemra: LEO Conjunction Screening & Δv Maneuver Optimizer",
  description:
    "Deterministic SGP4 conjunction screening, RK4 J2 Δv maneuver optimization, secondary debris verification, and AI Mission Go/No-Go Advisor for LEO spacecraft.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-[#070b12] text-[#f1f5f9] flex flex-col selection:bg-[#38bdf8]/25 selection:text-[#f1f5f9]">
        {children}
      </body>
    </html>
  );
}
