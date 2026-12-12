import { FluentWorkspace } from "@/components/fluent-workspace";
import Link from "next/link";
import { QuoteDemo } from "@/components/quote-demo";
export default function ExternalPage() {
  return (
    <FluentWorkspace><main className="external-page">
      <Link href="/" className="wordmark">
        SIAAS Personal /
      </Link>
      <QuoteDemo />
    </main></FluentWorkspace>
  );
}
