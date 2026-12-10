import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { Theme } from "@/components/theme";

export const metadata: Metadata = {
  title: "Open Compose",
  description: "A self-hosted workspace for agent integrations.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning><body><Theme>{children}</Theme></body></html>;
}
