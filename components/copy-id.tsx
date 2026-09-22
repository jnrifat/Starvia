"use client";
import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
export function CopyId({value}:{value:string}) {const [status,setStatus]=useState("");return <span className="inline-flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" aria-label="Copy customer ID" onClick={async()=>{try{await navigator.clipboard.writeText(value);setStatus("Copied");}catch{setStatus("Select and copy the ID manually.");}}}>{status==="Copied"?<Check/>:<Copy/>}Copy ID</Button><span role="status" className="text-sm">{status}</span></span>;}
