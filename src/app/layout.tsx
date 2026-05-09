import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Helmet Violation Detection",
  description: "YOLO-ready helmet violation detection dashboard for images, video, camera, and RTSP streams."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
