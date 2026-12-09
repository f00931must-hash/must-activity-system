// Requires jsdom 26. All Firebase operations below are local mocks.
const {JSDOM}=require('jsdom');
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('frontend/index.html','utf8');
const frontend=fs.readFileSync('frontend/js/frontend.js','utf8').replace(/^import .*;\n/gm,'');
const presentation=fs.readFileSync('frontend/js/bookmark-navigation.js','utf8');
async function setup(){
 const dom=new JSDOM(html,{url:'https://example.test/frontend/',runScripts:'outside-only'}),w=dom.window;
 const reads=[];
 w.sortActivitiesForDisplay=(await import("../frontend/js/activity-display-order.mjs")).sortActivitiesForDisplay;
 const fixtures=[{id:'open',title:'活動甲',published:true,status:'open',academicYear:'115',semester:'1',date:'2026-12-16',capacity:10,registeredCount:3,attachments:[{url:'https://example.test/poster.jpg'},{url:'https://example.test/info.pdf'}]}, {id:'feedback',title:'活動乙',status:'feedback',academicYear:'115',semester:'1',date:'2026-12-01'}, {id:'closed',title:'活動丙',status:'closed',academicYear:'114',semester:'2',date:'2026-01-01'}, {id:'draft',title:'草稿',status:'draft'},{id:'private',title:'未發布',published:false,status:'open'}];
 w.db={};w.collection=w.query=w.orderBy=(...args)=>args;w.doc=(...args)=>args;
 w.getDocs=async q=>{reads.push(q);return {docs:fixtures.map(a=>({id:a.id,data:()=>JSON.parse(JSON.stringify(a))}))}};
 w.getDoc=async q=>{reads.push(q);return {exists:()=>q.includes('open'),data:()=>({availableSessions:['fixture']})}};
 w.fetch=()=>{throw Error('Presentation must not make network calls')};
 const context=dom.getInternalVMContext();vm.runInContext(frontend,context);vm.runInContext(`(()=>{${presentation}\n})()`,context);
 await new Promise(r=>setImmediate(r));
 return {dom,w,reads,$:id=>w.document.getElementById(id)};
}
test('initial rendering keeps publication rules and does not add reads',async()=>{
 const h=await setup();assert.equal(h.reads.length,1);assert.equal(h.$('activityList').querySelectorAll('.activity-card').length,3);assert.equal(h.$('activityList').textContent.includes('草稿'),false);assert.equal(h.$('activityList').textContent.includes('未發布'),false);await new Promise(r=>setImmediate(r));h.dom.window.close();
});
test('feedback bookmark reuses filter; returning restores status and semester',async()=>{
 const h=await setup();h.$('statusFilter').value='open';h.$('statusFilter').dispatchEvent(new h.w.Event('change'));h.$('semesterFilter').value='115-1';h.$('semesterFilter').dispatchEvent(new h.w.Event('change'));
 h.$('tab-feedback').click();assert.equal(h.$('activityList').querySelectorAll('.activity-card').length,1);assert.match(h.$('activityList').textContent,/活動乙/);assert.equal(h.$('statusFilter').disabled,true);assert.equal(h.$('activityPage').getAttribute('aria-labelledby'),'tab-feedback');
 h.$('tab-activities').click();assert.equal(h.$('statusFilter').value,'open');assert.equal(h.$('statusFilter').disabled,false);assert.equal(h.$('semesterFilter').value,'115-1');assert.match(h.$('activityList').textContent,/活動甲/);assert.equal(h.reads.length,1);await new Promise(r=>setImmediate(r));h.dom.window.close();
});
test('lookup retains original query and links',async()=>{
 const h=await setup();h.$('tab-lookup').click();assert.equal(h.$('lookupPage').classList.contains('hidden'),false);assert.equal(h.$('activityPage').classList.contains('hidden'),true);h.$('registrationLookupId').value='demo001';h.$('registrationLookupBtn').click();await new Promise(r=>setImmediate(r));assert.match(h.$('registrationLookupResult').textContent,/已報名 1/);assert.equal(h.$('registrationLookupResult').querySelector('a').getAttribute('href'),'activity.html?id=open');assert.equal(h.reads.length,4);await new Promise(r=>setImmediate(r));h.dom.window.close();
});
test('poster decoration preserves every attachment and registration/feedback link',async()=>{
 const h=await setup();const card=h.$('activityList').querySelector('.activity-card');assert.equal(card.querySelector('.bookmark-cover').src,'https://example.test/poster.jpg');assert.equal(card.querySelectorAll('.compact-attachments a').length,2);assert.equal(card.querySelector('.activity-actions .primary-btn').getAttribute('href'),'activity.html?id=open');assert.equal(card.querySelector('.activity-actions .ghost-btn').getAttribute('href'),'feedback.html?id=open');h.$('statusFilter').dispatchEvent(new h.w.Event('change'));await new Promise(r=>setImmediate(r));assert.equal(h.$('activityList').querySelectorAll('.bookmark-cover').length,1);await new Promise(r=>setImmediate(r));h.dom.window.close();
});
test('keyboard tab navigation follows selection and panel visibility',async()=>{
 const h=await setup();h.$('tab-activities').dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));assert.equal(h.$('tab-lookup').getAttribute('aria-selected'),'true');assert.equal(h.w.document.activeElement.id,'tab-lookup');h.$('tab-lookup').dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}));assert.equal(h.$('tab-activities').getAttribute('aria-selected'),'true');assert.equal(h.$('activityPage').classList.contains('hidden'),false);await new Promise(r=>setImmediate(r));h.dom.window.close();
});
