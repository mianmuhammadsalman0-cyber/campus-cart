import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PwaRegister } from "@/components/pwa-register";
import { ToastProvider } from "@/components/toast";
import "./globals.css";
import "./features.css";

export const metadata: Metadata = {
  title: "CampusCart — Good finds, good people",
  description: "A student-to-student marketplace for the things campus life needs.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "CampusCart", statusBarStyle: "default" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased" data-scroll-behavior="smooth">
      <body className="min-h-full flex flex-col">
        <ToastProvider>
          <PwaRegister />
          {children}
        </ToastProvider>
      </body>
    </html>
  );
}
