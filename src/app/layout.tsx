import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AXAM",
  description: "AI 허용 서술형 시험",
};

// 글꼴은 시스템 글꼴(globals.css의 --font-sans)을 쓴다. 밝은 화면 하나.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
