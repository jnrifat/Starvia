import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
const source=await fs.readFile(new URL('../lib/admin-requests.ts',import.meta.url),'utf8');
const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {payoutRequestBlock,equivalentAmount,adminRequestError}=await import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);

test('request eligibility includes exactly 5 and rejects values below it without rounding',()=>{
 assert.match(payoutRequestBlock(4.999999,false,false),/5 USDT/);
 assert.equal(payoutRequestBlock(5,false,false),null);
 assert.equal(payoutRequestBlock(5.000001,false,false),null);
 assert.match(payoutRequestBlock(-2,false,false),/5 USDT/);
 assert.equal(equivalentAmount(4.999999),'4.999999');
 assert.equal(equivalentAmount(5),'5.00');
});
test('pending requests, active transfers and unavailable balances block new requests',()=>{
 assert.match(payoutRequestBlock(20,true,false),/open payout request/);
 assert.match(payoutRequestBlock(20,false,true),/in progress/);
 assert.match(payoutRequestBlock(null,false,false),/could not be verified/);
 assert.match(payoutRequestBlock(Number.NaN,false,false),/could not be verified/);
});
test('submission errors distinguish balance changes, conflicts and lost responses',()=>{
 assert.match(adminRequestError({message:'PAYOUT_REQUEST_MINIMUM_5'},'fallback'),/current balance/);
 assert.match(adminRequestError({message:'REQUEST_KEY_CONFLICT'},'fallback'),/already saved/);
 assert.match(adminRequestError({message:'PAYOUT_TRANSFER_IN_PROGRESS'},'fallback'),/in progress/);
 assert.equal(adminRequestError({message:'sensitive database query'},'Please retry.'),'Please retry.');
});
test('staff messaging and request controls render for both roles without wallet or auth browser globals',async()=>{
 const {createServer}=await import('vite');
 const React=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('..',import.meta.url));
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.example.invalid';
 process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture-key';
 const vite=await createServer({appType:'custom',configFile:false,root,resolve:{alias:{'@':root}},server:{middlewareMode:true,hmr:false}});
 try {
  const {StaffMessages}=await vite.ssrLoadModule('/components/admin/staff-messages.tsx');
  const master=renderToStaticMarkup(React.createElement(StaffMessages,{userId:'master',isMaster:true}));
  assert.match(master,/Choose an administrator/);assert.match(master,/Staff conversations/);
  const admin=renderToStaticMarkup(React.createElement(StaffMessages,{userId:'admin',isMaster:false,initialThread:{admin_id:'admin',display_name:'Fixture Admin',status:'ACTIVE'}}));
  assert.match(admin,/Message Master Admin/);assert.match(admin,/Send message/);assert.doesNotMatch(admin,/Choose an administrator/);
  const {PayoutRequests}=await vite.ssrLoadModule('/components/admin/payout-requests.tsx');
  const own=renderToStaticMarkup(React.createElement(PayoutRequests,{userId:'admin'}));
  assert.match(own,/5 USDT equivalent/);assert.match(own,/Request payout/);assert.match(own,/No payout requests yet|Loading requests/);
  assert.match(own,/<button[^>]*disabled=""[^>]*>[\s\S]*?Request payout/);
  const queue=renderToStaticMarkup(React.createElement(PayoutRequests,{userId:'master',isMaster:true}));
  assert.match(queue,/manual payouts and tips remain available/);assert.doesNotMatch(queue,/Request payout<\/button>/);
 } finally {await vite.close();}
});
