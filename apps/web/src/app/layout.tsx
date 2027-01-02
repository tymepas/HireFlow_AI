import type { Metadata } from "next";
import { Instrument_Sans, Source_Serif_4 } from "next/font/google";
import type { ReactNode } from "react";
import { AuthProvider } from "@/features/auth";
import "./globals.css";

/** The product's voice. */
const instrumentSans = Instrument_Sans({ subsets: ["latin"], variable: "--font-instrument-sans" });
/** The voice of source documents: use font-serif for quoted evidence only. */
const sourceSerif = Source_Serif_4({ subsets: ["latin"], variable: "--font-source-serif" });

export const metadata: Metadata = {
  title: { default: "HireFlow AI", template: "%s | HireFlow AI" },
  description:
    "Map documented candidate evidence to job requirements and run more consistent interviews.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${instrumentSans.variable} ${sourceSerif.variable}`}>
      <body className="font-sans">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
