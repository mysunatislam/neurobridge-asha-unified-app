import type { Metadata } from "next";
import { LinkCatcher } from "@/features/session/LinkCatcher";
import { OfflineSupport } from "@/features/session/OfflineSupport";

export const metadata: Metadata = { title: "Asha dashboard", manifest: "/app.webmanifest" };

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <LinkCatcher />
      <OfflineSupport />
      {children}
    </>
  );
}
