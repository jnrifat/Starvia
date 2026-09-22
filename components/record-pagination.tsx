import Link from "next/link";
import { Button } from "@/components/ui/button";
export function RecordPagination({page,total,href,size=25}:{page:number;total:number;href:string;size?:number}) {
 const pages=Math.max(1,Math.ceil(total/size)); const link=(p:number)=>`${href}${href.includes("?")?"&":"?"}page=${p}`;
 return <nav aria-label="Record pages" className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-4"><p className="text-sm text-muted-foreground">Page {page} of {pages} · {total.toLocaleString()} records</p><div className="flex gap-2">{page>1 ? <Button asChild variant="outline"><Link href={link(page-1)}>Previous</Link></Button>:<Button variant="outline" disabled>Previous</Button>}{page<pages ? <Button asChild variant="outline"><Link href={link(page+1)}>Next</Link></Button>:<Button variant="outline" disabled>Next</Button>}</div></nav>;
}
