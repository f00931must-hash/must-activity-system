// Keep export values as text: image choices use their labels, never image URLs.
function answerText(value){
  if(Array.isArray(value))return value.map(answerText).filter(Boolean).join('、');
  if(value&&typeof value==='object')return String(value.label??'');
  return String(value??'');
}
function time(value){
  if(typeof value?.toMillis==='function')return value.toMillis();
  if(typeof value?.seconds==='number')return value.seconds*1000+(value.nanoseconds||0)/1e6;
  const n=typeof value==='number'?value:Date.parse(value);return Number.isFinite(n)?n:Number.MAX_SAFE_INTEGER;
}
export function registrationDetailsRows(activity,registrations){
  const fields=activity.registerFields||[];
  const rows=[...registrations].sort((a,b)=>time(a.createdAt)-time(b.createdAt)||String(a.docId||'').localeCompare(String(b.docId||'')));
  return [['姓名','餐點（是否用餐）',...fields.map(f=>String(f.label||''))],...rows.map(r=>[answerText(r.name),answerText(r.meal),...fields.map(f=>answerText(r.customAnswers?.[f.label]))])];
}
export function registrationDetailsCsv(activity,registrations){
  const cell=value=>{let text=String(value??'');if(/^[\s]*[=+@-]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'};
  return '\uFEFF'+registrationDetailsRows(activity,registrations).map(row=>row.map(cell).join(',')).join('\r\n');
}
