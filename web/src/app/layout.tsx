import type { Metadata } from "next";
import { Caveat, Fredoka, Geist } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { BuddyProvider } from "@/components/buddy-provider";
import { Navbar } from "@/components/navbar";
import "./globals.css";

const body = Geist({ variable: "--font-body", subsets: ["latin"] });
const fredoka = Fredoka({ variable: "--font-fredoka", subsets: ["latin"] });
const caveat = Caveat({ variable: "--font-caveat", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Wiser: an AI buddy next to your cursor",
  description:
    "Circle anything on your screen and say \"save this\": Wiser keeps the part you circled, your words and your voice as a note on your Mac, and finds it again when you ask out loud. Ask and dictate in Hindi, Hinglish or English. Free for Mac, with a Windows beta.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${body.variable} ${fredoka.variable} ${caveat.variable} antialiased`}>
      <body className="min-h-dvh">
        <BuddyProvider>
          <Navbar />
          {children}
        </BuddyProvider>
        <Analytics />
      </body>
    </html>
  );
}
