import {test} from 'node:test';import assert from 'node:assert/strict';
import {registrationDetailsRows,registrationDetailsCsv} from '../admin/js/registration-details-export.mjs';
import {readFile} from 'node:fs/promises';import vm from 'node:vm';
const activity={title:'活動',registerFields:[{label:'款式',type:'imageRadio'},{label:'時段',type:'checkbox'},{label:'備註',type:'text'}]};
test('names, meal choices and label-only answers with multiselect and missing values',()=>{
 const regs=[{docId:'b',name:'乙',meal:'不用餐',createdAt:{seconds:2},customAnswers:{款式:{label:'藍色',imageUrl:'secret-image'},時段:['上午','下午'],備註:'文字'}},{docId:'a',name:'甲',meal:'素',createdAt:{seconds:1},phone:'private',nationalId:'private-id'}];
 const before=JSON.stringify(regs),rows=registrationDetailsRows(activity,regs);
 assert.deepEqual(rows,[['姓名','餐點（是否用餐）','款式','時段','備註'],['甲','素','','',''],['乙','不用餐','藍色','上午、下午','文字']]);assert.equal(JSON.stringify(regs),before);
 const csv=registrationDetailsCsv(activity,regs);assert.ok(csv.startsWith('\uFEFF'));assert.doesNotMatch(csv,/private|secret-image/);
 assert.deepEqual(registrationDetailsRows({registerFields:[]},[{name:'無',meal:''}]),[['姓名','餐點（是否用餐）'],['無','']]);
});
test('CSV quotes, newlines, formula-like values and duplicate names remain safe text',()=>{
 const csv=registrationDetailsCsv(activity,[{name:'=1+1',meal:'葷',customAnswers:{款式:'a,"b',備註:'兩行\n文字'}},{name:'=1+1',meal:'不用餐'}]);
 assert.match(csv,/"'=1\+1"/);assert.match(csv,/"a,""b"/);assert.match(csv,/"兩行\n文字"/);assert.equal((csv.match(/'=1\+1/g)||[]).length,2);
});
test('real export handler reads registrations only and triggers a CSV download without writes',async()=>{
 const source=await readFile(new URL('../admin/js/admin.js',import.meta.url),'utf8');let reads=0,output;
 const handler=vm.runInNewContext(source.slice(source.indexOf('async function exportRegistrationDetails('),source.indexOf('async function exportInsuranceList('))+';exportRegistrationDetails',{activities:[{id:'A',...activity}],db:{},collection:(_db,...parts)=>{assert.deepEqual(parts,['activities','A','registrations']);return parts},getDocs:async()=>{reads++;return {docs:[{id:'R',data:()=>({name:'甲',meal:'葷'})}]}},registrationDetailsCsv,downloadFile:(...args)=>{output=args},alert:message=>assert.fail(message),console});
 await handler('A');assert.equal(reads,1);assert.equal(output[0],'活動_餐點與報名資訊.csv');assert.match(output[1],/甲/);assert.equal(output[2],'text/csv;charset=utf-8');
 assert.match(source,/下載簽到表<\/button><button[^>]+data-export-registration-details/);assert.match(source,/exportRegistrationDetails\(details.dataset.exportRegistrationDetails\)/);
});
