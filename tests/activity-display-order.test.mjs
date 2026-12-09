import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sortActivitiesForDisplay as sort} from '../frontend/js/activity-display-order.mjs';
const now=Date.parse('2026-12-09T08:00:00+08:00');
const status=a=>a.status;
const ids=rows=>sort(rows,status,now).map(a=>a.id);
test('registration open always precedes upcoming, feedback and closed; nearest date first',()=>{
 const rows=[{id:'old',status:'closed',date:'2026-01-01'},{id:'later',status:'open',date:'2026-12-23'},{id:'feedback',status:'feedback',date:'2026-12-08'},{id:'near',status:'open',date:'2026-12-12'},{id:'upcoming',status:'upcoming',date:'2026-12-10'}];
 assert.deepEqual(ids(rows),['near','later','upcoming','feedback','old']);
 assert.deepEqual(rows.map(a=>a.id),['old','later','feedback','near','upcoming']);
});
test('closed activities remain behind open ones even if their activity date is future',()=>{
 assert.deepEqual(ids([{id:'expired',status:'closed',date:'2026-12-10'},{id:'open',status:'open',date:'2026-12-20'}]),['open','expired']);
});
test('recent ended activities precede older ones',()=>{
 assert.deepEqual(ids([{id:'older',status:'closed',date:'2026-02-01'},{id:'recent',status:'closed',date:'2026-12-08'}]),['recent','older']);
});
test('same date uses actual activity start time, not planned time',()=>{
 assert.deepEqual(ids([{id:'afternoon',status:'open',date:'2026-12-12',activityTime:'14:00–16:00',plannedTime:'08:00'},{id:'morning',status:'open',date:'2026-12-12',activityTime:'09:00–12:00'}]),['morning','afternoon']);
});
test('missing and invalid dates stay at the end of their status group',()=>{
 assert.deepEqual(ids([{id:'invalid',status:'open',date:'2026-02-30'},{id:'blank',status:'open'},{id:'valid',status:'open',date:'2026-12-12'}]),['valid','invalid','blank']);
});
test('Taipei midnight determines today rather than UTC date',()=>{
 const rows=[{id:'yesterday',status:'open',date:'2026-12-08'},{id:'today',status:'open',date:'2026-12-09'}];
 assert.deepEqual(sort(rows,status,Date.parse('2026-12-08T16:30:00Z')).map(a=>a.id),['today','yesterday']);
});
test('actual display status moves expired and full registrations behind available activities',async()=>{
 const {readFileSync}=await import('node:fs');
 const {runInNewContext}=await import('node:vm');
 const source=readFileSync('frontend/js/frontend.js','utf8');
 const functions=source.slice(source.indexOf('function effectiveStatus'),source.indexOf('function renderActivities'))+source.slice(source.indexOf('function activityStatusText'),source.indexOf('function tagColorClass'));
 const actualStatus=runInNewContext(functions+';effectiveStatus',{Date:class extends Date{static now(){return now}}});
 const rows=[{id:'expired',status:'open',date:'2026-12-10',registerCloseAt:'2026-12-08T12:00:00+08:00'},{id:'full',status:'open',date:'2026-12-11',capacity:2,registeredCount:2},{id:'available',status:'open',date:'2026-12-12',capacity:10,registeredCount:3}];
 assert.deepEqual(sort(rows,actualStatus,now).map(a=>a.id),['available','expired','full']);
});
