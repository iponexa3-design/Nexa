import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="text-2xl font-black text-zinc-900">Page not found</h1>
      <p className="mt-4">
        <Link href="/" className="font-semibold text-[#174a52] underline underline-offset-4">
          Back to IPO GMP
        </Link>
      </p>
    </div>
  );
}
