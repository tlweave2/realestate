import "./globals.css";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata = { title: "Wholesale CRM" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <b>Wholesale CRM</b>
          <Link href="/today">Today</Link>
          <Link href="/call">Call</Link>
          <Link href="/">Leads</Link>
          <Link href="/search">Search</Link>
          <Link href="/pipeline">Pipeline</Link>
          <Link href="/map">Map</Link>
          <Link href="/deals">Deals</Link>
          <Link href="/buyers">Buyers</Link>
          <Link href="/properties/new">Add</Link>
          <Link href="/import">Import</Link>
          <Link href="/data">Data</Link>
        </nav>
        <main>{children}</main>
      </body>
    </html>
  );
}
