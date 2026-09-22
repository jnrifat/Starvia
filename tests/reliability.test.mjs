import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
async function moduleFile(path) {
 const source=await fs.readFile(new URL(`../${path}`,import.meta.url),'utf8');
 const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}
const {safeReturnPath}=await moduleFile('lib/safe-return-path.ts');
const {recordPage}=await moduleFile('lib/record-page.ts');
test('checkout return preserves quantity, currency, and verified-recipient input',()=>{
 const path='/buy?stars=2500&asset=gram&recipient=example_name&reorder=1';
 assert.equal(safeReturnPath(path),path);
 assert.equal(safeReturnPath('/admin/payouts?month=2026-09'),'/admin/payouts?month=2026-09');
});
test('authentication return rejects external hosts, backslashes and control characters',()=>{
 for(const path of ['//evil.example','/\\evil.example','https://evil.example','/\nevil','/login','/auth/callback',null,{}]) assert.equal(safeReturnPath(path),'/dashboard');
});
test('pagination rejects malformed offsets and preserves a valid later page',()=>{
 for(const page of ['NaN','-1','0','1.3','Infinity',null]) assert.equal(recordPage(page),1);
 assert.equal(recordPage('23'),23);
});
