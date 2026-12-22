// The office dashboard is a program of its own: its own sign-in, icon and
// window on the computer. It shares nothing on screen with the residents' app.
import "./office.css";

export const metadata = {
  title: "Office dashboard",
  description: "The daily to-do list for the office of Stephen Fleming Realty.",
  applicationName: "Fleming Office",
  manifest: "/office.webmanifest",
  icons: { icon: [{ url: "/office-icon-192.png", sizes: "192x192", type: "image/png" }], apple: [{ url: "/office-icon-192.png", sizes: "192x192", type: "image/png" }] },
  appleWebApp: { capable: true, title: "Fleming Office", statusBarStyle: "default" },
  robots: { index: false },
};
export const viewport = { themeColor: "#0D1B33", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function OfficeLayout({ children }) { return children; }
