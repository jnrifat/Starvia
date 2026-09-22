import Link from "next/link";
import { Star } from "lucide-react";
import { STARVIA_CONFIG } from "@/lib/starvia-config";

export function BrandMark({ href = "/", compact = false }: { href?: string; compact?: boolean }) {
  return (
    <Link href={href} className="group inline-flex items-center gap-2.5" aria-label={`${STARVIA_CONFIG.siteName} home`}>
      <span className="brand-gem grid size-9 place-items-center rounded-xl text-white transition-transform group-hover:-rotate-6">
        <Star className="size-[17px] fill-current" />
      </span>
      {!compact && <span className="text-xl font-black tracking-[-0.05em]">{STARVIA_CONFIG.siteName}</span>}
    </Link>
  );
}
