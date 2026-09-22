import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const source=await fs.readFile(new URL('../supabase/functions/master-admin-manage-rewards/index.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source.replace('import { createClient } from "@supabase/supabase-js";',''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText.replace(/export \{\};?\s*$/,'');
const master='00000000-0000-4000-8000-000000000001',entry='00000000-0000-4000-8000-000000000002';
function service({role='MASTER_ADMIN',rpcError=null}={}){
 let handler;const calls=[];
 const client={auth:{getUser:async()=>({data:{user:{id:master,app_metadata:{role:'admin'}}},error:null})},from:table=>{
  const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:table==='profiles'?{role:'admin'}:{staff_role:role,status:'ACTIVE'},error:null})};return query;
 },rpc:async(name,args)=>{calls.push({name,args});return{data:rpcError?null:{id:'settlement'},error:rpcError};}};
 const context=vm.createContext({Request,Response,Headers,console,createClient:()=>client,Deno:{env:{get:name=>({SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture-public',SUPABASE_SERVICE_ROLE_KEY:'fixture-service'})[name]},serve:fn=>{handler=fn;}}});
 vm.runInContext(js,context);
 return{calls,send:body=>handler(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer fixture','Content-Type':'application/json'},body:JSON.stringify({action:'MARK_COMPENSATION_PAID',compensationEntryId:entry,...body})}))};
}
test('old one-click mark-paid requests are rejected before any financial write',async()=>{
 const s=service();const response=await s.send({});assert.equal(response.status,400);assert.match((await response.json()).error,/already sent/);assert.equal(s.calls.length,0);
});
test('an explicit external payment delegates exactly once to the atomic settlement service',async()=>{
 const s=service();const response=await s.send({payoutReference:'  fixture-transaction  '});assert.equal(response.status,200);assert.equal(s.calls.length,1);assert.equal(s.calls[0].name,'service_record_admin_compensation_payment');assert.equal(s.calls[0].args.p_actor_id,master);assert.equal(s.calls[0].args.p_entry_id,entry);assert.equal(s.calls[0].args.p_reference,'fixture-transaction');assert.match((await response.json()).message,/open request/);
});
test('regular admins cannot record compensation payments',async()=>{
 const s=service({role:'ADMIN'});assert.equal((await s.send({payoutReference:'fixture-ref'})).status,403);assert.equal(s.calls.length,0);
});
test('an active transfer returns a useful error without falling back to a paid flag',async()=>{
 const s=service({rpcError:{message:'PAYOUT_TRANSFER_ALREADY_ACTIVE'}});const response=await s.send({payoutReference:'fixture-ref'});assert.equal(response.status,409);assert.match((await response.json()).error,/already in progress/);assert.equal(s.calls.length,1);
});
test('tip controls separate adding balance from recording a completed external payment',async()=>{
 const {createServer}=await import('vite');const React=await import('react');const {renderToStaticMarkup}=await import('react-dom/server');const {fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('..',import.meta.url));process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture-key';
 const vite=await createServer({appType:'custom',configFile:false,root,resolve:{alias:{'@':root}},server:{middlewareMode:true,hmr:false}});
 try{
  const {MasterRewardsActions}=await vite.ssrLoadModule('/components/admin/master-rewards-actions.tsx');
  const {AppRouterContext}=await import('next/dist/shared/lib/app-router-context.shared-runtime.js');
  const html=renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:{refresh(){}}},React.createElement(MasterRewardsActions,{selectedMonth:'2026-09',staff:[{adminId:entry,displayName:'Fixture Admin',status:'ACTIVE'}],performance:[],grants:[],pools:[],entries:[{id:entry,admin_id:entry,entry_type:'DIRECT_TIP',amount_usd:1,payout_asset:'USDT',payout_amount:1,payout_status:'PENDING',created_at:'2026-09-20T00:00:00Z',performance_weight:0}]})));
  assert.match(html,/Add tip to payout balance/);assert.match(html,/Open payouts/);assert.match(html,/Record external payment/);assert.doesNotMatch(html,/>Mark paid<\/button>/);assert.match(html,/step="0.000001"/);
 }finally{await vite.close();}
});
