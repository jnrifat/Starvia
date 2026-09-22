import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
async function sourceUrl(path, imports = {}) {
 const source = await fs.readFile(new URL('../' + path, import.meta.url), 'utf8');
 let output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
 for (const [name,url] of Object.entries(imports)) output = output.replaceAll(name,url);
 return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
}
const attachments = await sourceUrl('lib/chat-attachments.ts');
const {screenshotError,MAX_SCREENSHOT_BYTES}=await import(attachments);
const {sendOrderMessage}=await import(await sourceUrl('lib/send-order-message.ts',{'@/lib/chat-attachments':attachments}));
const {removeCustomerScreenshots}=await import(await sourceUrl('supabase/functions/master-admin-manage-customers/helpers.ts'));
function fakeDb({uploadError=null, existing=null, insertError=null, receipt=null}={}) {
 const calls=[];
 const db={storage:{from:bucket=>({upload:async(path,file,options)=>{calls.push(['upload',bucket,path,options]);return{error:uploadError};},download:async path=>{calls.push(['download',path]);return existing?{data:existing,error:null}:{data:null,error:{message:'missing'}};}})},from:table=>({insert:async values=>{calls.push(['insert',table,values]);return{error:insertError};},select:()=>({eq:()=>({maybeSingle:async()=>({data:receipt,error:null})})})})};
 return {db,calls};
}
const base={id:'message',orderId:'order',senderId:'sender',body:'A message',file:null};
test('screenshots reject invalid types and empty or oversized files',()=>{
 assert.match(screenshotError({type:'image/svg+xml',size:1}),/PNG/);
 assert.match(screenshotError({type:'image/png',size:0}),/5 MB/);
 assert.match(screenshotError({type:'image/png',size:MAX_SCREENSHOT_BYTES+1}),/5 MB/);
 assert.equal(screenshotError({type:'image/webp',size:MAX_SCREENSHOT_BYTES}),null);
});
test('text-only chat sends without an upload and preserves the request identity',async()=>{
 const {db,calls}=fakeDb();await sendOrderMessage(db,{...base,body:'  Hello  '});
 assert.deepEqual(calls,[['insert','order_messages',{id:'message',order_id:'order',sender_id:'sender',body:'Hello',attachment_path:null}]]);
});
test('failed screenshot upload does not publish an incomplete message',async()=>{
 const {db,calls}=fakeDb({uploadError:{message:'offline'}});
 await assert.rejects(sendOrderMessage(db,{...base,file:new File(['image'],'screen.png',{type:'image/png'})}),/not uploaded/);
 assert.equal(calls.filter(c=>c[0]==='insert').length,0);
});
test('an upload with a lost response is verified and safely reused',async()=>{
 const file=new File(['image'],'screen.png',{type:'image/png'});
 const {db,calls}=fakeDb({uploadError:{message:'Already exists'},existing:file});
 await sendOrderMessage(db,{...base,body:'',file});
 assert.equal(calls.at(-1)[2].attachment_path,'sender/order_message.png');
 assert.equal(calls[0][3].upsert,false);
 assert.equal(calls.filter(c=>c[0]==='insert').length,1);
});
test('a conflicting file cannot be silently substituted on retry',async()=>{
 const {db,calls}=fakeDb({uploadError:{message:'Already exists'},existing:new Blob(['other'])});
 await assert.rejects(sendOrderMessage(db,{...base,file:new File(['image'],'screen.png',{type:'image/png'})}),/could not be confirmed/);
 assert.equal(calls.filter(c=>c[0]==='insert').length,0);
});
test('a lost message response is accepted only with the exact saved receipt',async()=>{
 const receipt={id:'message',order_id:'order',sender_id:'sender',body:'A message',attachment_path:null};
 const confirmed=fakeDb({insertError:{code:'23505'},receipt});
 await sendOrderMessage(confirmed.db,base);
 const conflict=fakeDb({insertError:{code:'23505'},receipt:{...receipt,sender_id:'someone-else'}});
 await assert.rejects(sendOrderMessage(conflict.db,base),/not sent/);
});
test('account screenshot cleanup removes every page and keeps random paths for retries',async()=>{
 const pending=Array.from({length:101},(_,i)=>({name:`pending-${i}.png`}));
 const pages=[Array.from({length:100},(_,i)=>({id:`m${i}`,attachment_path:`staff/screen-${i}.png`})),[{id:'m100',attachment_path:'staff/screen-100.png'}],[]];
 const removed=[]; const cursors=[];
 const db={storage:{from:()=>({list:async()=>({data:pending.slice(0,100),error:null}),remove:async paths=>{removed.push(...paths);pending.splice(0,paths.filter(p=>p.startsWith('customer/')).length);return{error:null};}})},from:()=>{
  const query={select:()=>query,eq:()=>query,not:()=>query,order:()=>query,limit:()=>query,gt:(_,value)=>{cursors.push(value);return query;},then:resolve=>Promise.resolve(resolve({data:pages.shift(),error:null}))};return query;
 }};
 await removeCustomerScreenshots(db,'customer');
 assert.equal(removed.length,202);assert.equal(new Set(removed).size,202);assert.deepEqual(cursors,['m99','m100']);
});
test('storage cleanup failure is propagated so deletion can remain retryable',async()=>{
 const error=new Error('storage unavailable');
 const db={storage:{from:()=>({list:async()=>({data:null,error})})}};
 await assert.rejects(removeCustomerScreenshots(db,'customer'),/storage unavailable/);
});
test('inbox and screenshot composer render their controls without a browser session',async()=>{
 const {createServer}=await import('vite');
 const React=await import('react');
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('..',import.meta.url));
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.example.invalid';
 process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture-key';
 const vite=await createServer({appType:'custom',configFile:false,root,resolve:{alias:{'@':root}},server:{middlewareMode:true,hmr:false}});
 try {
  const {CommunicationInbox}=await vite.ssrLoadModule('/components/admin/communication-inbox.tsx');
  const html=renderToStaticMarkup(React.createElement(CommunicationInbox));
  assert.match(html,/Filter inbox/);assert.match(html,/Search customer, email or order/);assert.match(html,/Select a conversation/);
  const {OrderConversation}=await vite.ssrLoadModule('/components/order-conversation.tsx');
  const customer=renderToStaticMarkup(React.createElement(OrderConversation,{orderId:'order',customerId:'customer'}));
  const admin=renderToStaticMarkup(React.createElement(OrderConversation,{orderId:'order',customerId:'customer',isAdmin:true}));
  assert.match(customer,/Attach screenshot/);assert.doesNotMatch(customer,/Quick replies/);assert.match(admin,/Quick replies/);
 } finally {await vite.close();}
});
test('editing after an uncertain send reports the already-sent message instead of silently sending twice',async()=>{
 const receipt={id:'message',order_id:'order',sender_id:'sender',body:'Original message',attachment_path:null};
 const {db}=fakeDb({insertError:{code:'23505'},receipt});
 await assert.rejects(sendOrderMessage(db,{...base,body:'Edited draft'}),/earlier message was already sent/);
});
