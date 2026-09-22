// Separate local-only integration check; PGLITE_MODULE points to a scratch installation.
import fs from 'node:fs/promises';
if(!process.env.PGLITE_MODULE)throw new Error('Set PGLITE_MODULE to the local PGlite module path. No production connection is used.');
const {PGlite}=await import(process.env.PGLITE_MODULE);
const db=new PGlite();
try{
 await db.exec(await fs.readFile(new URL('./sql/communication-local-fixture.sql',import.meta.url),'utf8'));
 const migrations=await fs.readdir(new URL('../supabase/migrations/',import.meta.url));
 const migration=migrations.find(name=>name.endsWith('_order_communication_and_announcements.sql'));
 await db.exec(await fs.readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
 const result=await db.exec(await fs.readFile(new URL('./sql/order-communication-regression.sql',import.meta.url),'utf8'));
 console.log(result.at(-1).rows);
}finally{await db.close();}
