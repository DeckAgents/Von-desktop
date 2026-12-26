import "@/lib/network/initOutboundProxy";
import "@/shared/services/bootstrap";
import { initConsoleLogCapture } from "@/lib/consoleLogBuffer";

initConsoleLogCapture();

export const metadata = {
  title: "9Router Headless Backend",
  description: "Von's headless AI provider routing engine.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
