import {registrationDetailsCsv} from "./registration-details-export.mjs?v=1";
import {buildStudentAnnouncement} from "./student-announcement.js?v=1.0.2";

import { db, auth } from "../../shared/js/firebase-app.js";
import { builtInAdmins, siteConfig } from "../../shared/js/firebase-config.js";
import { GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, getDocs, query, orderBy, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const provider = new GoogleAuthProvider();

let activities = [];
let announcementActivitiesReady=false;
let adminEmails = [];
let adminUsers = [];
let systemTags = [];
let certificationTags = [];
let certificationRosterData = {};
let certificationExclusions = [];
let latestCertificationRows = [];
let currentUser = null;
let regFields = [];
let fbQuestions = [];
let feedbackTextQuestions = [];
let attachments = [];
let mealOptions = ["葷","素","不用餐"];
let sessions = [];
let adminSearchText = "";
let dashboardMineOnly = false;
let latestStatsRows = [];
let latestFileRows = [];
let unsubscribe = null;

const defaultFb = [];

const likertOptions = ["非常滿意","滿意","普通","不滿意","非常不滿意"];
const MULTI_SESSION_LOCATION_TEXT = "請依報名場次查看活動地點";
let singleLocationBackup = "";

function val(id){ return $(id)?.value ?? ""; }
function checked(id){ return !!$(id)?.checked; }
function setVal(id, value){ const el=$(id); if(el) el.value=value ?? ""; }
function setChecked(id, value){ const el=$(id); if(el) el.checked=!!value; }
function setText(id, value){ const el=$(id); if(el) el.textContent=value ?? ""; }
function setHtml(id, value){ const el=$(id); if(el) el.innerHTML=value ?? ""; }

function cleanUndefined(obj){
  if(Array.isArray(obj)) return obj.map(cleanUndefined);
  if(obj && typeof obj === "object"){
    const out = {};
    Object.entries(obj).forEach(([k,v]) => {
      if(v !== undefined) out[k] = cleanUndefined(v);
    });
    return out;
  }
  return obj;
}

function isAdmin(email){ return adminEmails.some(value => String(value || "").trim().toLowerCase() === String(email || "").trim().toLowerCase()); }

async function loadAdmins(){
  const ref = doc(db, "settings", "admins");
  const snap = await getDoc(ref);
  const data = snap.exists() ? snap.data() : {};
  adminEmails = data.emails || [];
  adminUsers = Array.isArray(data.users) ? data.users : [];
  for(const email of builtInAdmins){
    if(!adminEmails.includes(email)) adminEmails.push(email);
  }
  renderAdmins();
}

function renderAdmins(){ /* 權限由 Portal 統一管理 */
}

function showView(view){
  if(view === "announcement") renderStudentAnnouncement();
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  $("view-" + view)?.classList.remove("hidden");
  if(view === "files") setTimeout(refreshFiles, 50);
  if(view === "history") setTimeout(loadAuditHistory, 50);
  if(view === "certification") setTimeout(()=>{ renderCertificationSelectors(); }, 50);
  setText("pageTitle", {dashboard:"儀表板",activities:"活動管理",announcement:"學生公告",students:"學生查詢",stats:"統計分析",files:"檔案管理",history:"歷史紀錄",tags:"標籤管理",certification:"認證時數",settings:"系統設定"}[view] || "管理平台");
}

function closeModal(){
  $("modal")?.classList.add("hidden");
}

function listenActivities(){
  if(unsubscribe) return;
  unsubscribe = onSnapshot(query(collection(db, "activities"), orderBy("date", "desc")), snap => {
    activities = snap.docs.map(d => ({id:d.id, ...d.data()}));
    announcementActivitiesReady=true;
    if(!$("view-announcement")?.classList.contains("hidden")&&!val("studentAnnouncementText"))renderStudentAnnouncement();
    syncCertificationTermControls();
    updateStats();
    buildDashboardFilters();
    renderLists();
    renderCalendarSyncPanel();
  }, err => console.error(err));
}

function updateStats(){
  setText("statActivities", activities.length);
  setText("statRegs", activities.reduce((s,a)=>s+Number(a.registeredCount||0),0));
  setText("statFeedbacks", activities.reduce((s,a)=>s+Number(a.feedbackCount||0),0));
  setText("statOpenActivities", activities.filter(a=>effectiveActivityStatus(a)==="open").length);
}

const activityEmail=value=>String(value||"").trim().toLowerCase();
function activityAdmin(email){return adminUsers.find(u=>activityEmail(u.email)===email);}
function responsibleTeacher(email){
  const user=activityAdmin(email);
  if(user?.role!=="assistant")return email;
  const owner=activityEmail(user.ownerEmail);
  return owner&&owner!==email&&activityAdmin(owner)?.role!=="assistant"?owner:"";
}
function ownerEmailOf(a){return responsibleTeacher(activityEmail(a.ownerTeacherEmail||a.createdByEmail));}
function syncedTeacherName(email){
  const key=String(email||"").trim().toLowerCase();
  const row=adminUsers.find(u=>String(u?.email||"").trim().toLowerCase()===key);
  return String(row?.name||row?.displayName||"").trim();
}
function ownerNameOf(a){
  const email=ownerEmailOf(a);
  const stored=activityEmail(a.ownerTeacherEmail||a.createdByEmail);
  return syncedTeacherName(email) || (email&&email===stored?String(a.ownerTeacherName||a.createdByName||"").trim():"") || (email?email.split("@")[0]:"未標記老師");
}

function teacherNameMap(){
  const map=new Map();
  adminUsers.forEach(u=>{
    if(u.role==="assistant")return;
    const email=String(u?.email||"").trim().toLowerCase();
    const name=String(u?.name||u?.displayName||"").trim();
    if(email&&name)map.set(email,name);
  });
  activities.forEach(a=>{
    const email=ownerEmailOf(a);
    if(email&&!map.has(email))map.set(email,ownerNameOf(a));
  });
  if(currentUser?.email){
    const email=String(currentUser.email).trim().toLowerCase();
    const name=syncedTeacherName(email)||String(currentUser.displayName||"").trim()||email.split("@")[0];
    if(activityAdmin(email)?.role!=="assistant")map.set(email,name);
  }
  adminEmails.forEach(raw=>{
    const email=String(raw||"").trim().toLowerCase();
    if(email&&activityAdmin(email)?.role!=="assistant"&&!map.has(email))map.set(email,email.split("@")[0]);
  });
  return map;
}

function buildDashboardFilters(){
  const termEl=$("dashboardTermFilter"),teacherEl=$("dashboardTeacherFilter");
  if(termEl){
    const selected=termEl.value;
    const terms=[...new Set(activities.map(a=>a.academicYear&&a.semester?`${a.academicYear}-${a.semester}`:"").filter(Boolean))].sort().reverse();
    termEl.innerHTML='<option value="">全部學期</option>'+terms.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join("");
    if(terms.includes(selected))termEl.value=selected;
  }
  if(teacherEl){
    const selected=teacherEl.value;
    const map=new Map();
    activities.forEach(a=>{
      const email=ownerEmailOf(a);
      if(email)map.set(email,ownerNameOf(a));
    });
    const rows=[...map.entries()].sort((a,b)=>a[1].localeCompare(b[1],"zh-Hant"));
    teacherEl.innerHTML='<option value="">全部老師</option>'+rows.map(([email,name])=>`<option value="${esc(email)}">${esc(name)}</option>`).join("")+
      (activities.some(a=>!ownerEmailOf(a))?'<option value="__unassigned__">未標記老師</option>':'');
    if([...map.keys(),"__unassigned__"].includes(selected))teacherEl.value=selected;
  }
}

function dashboardFilteredActivities(){
  const keyword=String($("dashboardSearch")?.value||"").trim().toLowerCase();
  const term=$("dashboardTermFilter")?.value||"";
  const teacher=$("dashboardTeacherFilter")?.value||"";
  const status=$("dashboardStatusFilter")?.value||"";
  const myEmail=String(currentUser?.email||"").toLowerCase();
  return activities.filter(a=>{
    const email=ownerEmailOf(a);
    if(dashboardMineOnly&&email!==myEmail)return false;
    if(keyword&&!String(a.title||"").toLowerCase().includes(keyword))return false;
    if(term&&`${a.academicYear||""}-${a.semester||""}`!==term)return false;
    if(teacher==="__unassigned__"&&email)return false;
    if(teacher&&teacher!=="__unassigned__"&&email!==teacher)return false;
    if(status&&effectiveActivityStatus(a)!==status)return false;
    return true;
  });
}

function renderDashboardList(){
  const data=dashboardFilteredActivities();
  setText("dashboardVisibleCount",data.length);
  const host=$("activityList");
  if(host)host.innerHTML=data.length?data.map(dashboardCard).join(""):'<div class="empty">目前沒有符合條件的活動。</div>';
}

function renderLists(){
  renderDashboardList();
}

function dashboardCard(a){
  const cap=Number(a.capacity||0);
  const reg=Number(a.registeredCount||0);
  const capText=cap>0?`${reg}/${cap}`:`${reg}/不限`;
  const sem=a.academicYear&&a.semester?`${a.academicYear}-${a.semester}`:"—";
  const regUrl = siteConfig.baseUrl + "frontend/activity.html?id=" + a.id;
  const fbUrl = siteConfig.baseUrl + "frontend/feedback.html?id=" + a.id;
  return `<article class="dashboard-activity-card">
    <div class="dashboard-activity-main">
      <div class="dashboard-activity-title"><h3>${esc(a.title||"未命名活動")}</h3><span class="badge">${esc(statusText(effectiveActivityStatus(a)))}</span></div>
      <div class="dashboard-activity-meta">
        <span><small>學期</small><strong>${esc(sem)}</strong></span>
        <span><small>日期</small><strong>${esc(activityDateText(a)||"—")}</strong></span>
        <span><small>負責老師</small><strong>${esc(ownerNameOf(a))}</strong></span>
        <span><small>報名</small><strong>${esc(capText)}</strong></span>
        <span><small>回饋</small><strong>${Number(a.feedbackCount||0)} 份</strong></span>
      </div>
    </div>
    <div class="dashboard-activity-actions">
      <button class="ghost-btn" data-open-links="${a.id}">報名與回饋連結</button>
      <button class="ghost-btn" data-view-regs="${a.id}">查看報名名單</button>
      <button class="ghost-btn" data-view-fbs="${a.id}">查看回饋資料</button>
      <button class="ghost-btn" data-export-word="${a.id}">下載成果Word</button>
      <button class="ghost-btn" data-copy-activity="${a.id}">複製活動</button>
      <button class="primary-btn" data-edit="${a.id}">修改</button>
      <button class="ghost-btn danger-btn" data-delete="${a.id}">刪除</button>
    </div>
  </article>`;
}

function card(a){
  const regUrl = siteConfig.baseUrl + "frontend/activity.html?id=" + a.id;
  const fbUrl = siteConfig.baseUrl + "frontend/feedback.html?id=" + a.id;
  const capText = Number(a.capacity || 0) > 0 ? `${a.registeredCount||0}/${a.capacity}` : `${a.registeredCount||0}/不限`;
  const sem = a.academicYear && a.semester ? `${a.academicYear}學年度第${a.semester}學期` : "—";
  return `<article class="activity-admin-card">
    <div class="activity-card-main">
      <div class="activity-title-row"><h3>${esc(a.title)}</h3><div class="status-tags"><span class="badge">${statusText(effectiveActivityStatus(a))}</span>${tagHtml([...activityCertificationTags(a), ...(a.tags || [])].filter(Boolean))}</div></div>
      <div class="activity-info-grid">
        <div><strong>學期</strong><span>${esc(sem)}</span></div>
        <div><strong>日期</strong><span>📅 ${esc(activityDateText(a))}</span></div>
        <div><strong>活動時間</strong><span>${esc(displayActivityTime(a))}</span></div>
        <div><strong>地點</strong><span>📍 ${esc(a.location||"")}</span></div>
        <div><strong>報名</strong><span>${capText}</span></div>
        <div><strong>回饋</strong><span>${a.feedbackCount||0} 份</span></div>
        <div><strong>負責老師</strong><span>${esc(ownerNameOf(a))}</span></div>
      </div>
      ${a.description ? `<p class="activity-desc">${esc(a.description)}</p>` : ""}
    </div>
    <div class="activity-actions">
      <button class="ghost-btn" data-copy="${regUrl}">複製報名連結</button>
      <button class="ghost-btn" data-qrprint="${regUrl}" data-title="${esc(a.title)} 報名 QR">下載報名QR A4</button>
      <button class="ghost-btn" data-copy="${fbUrl}">複製回饋連結</button>
      <button class="ghost-btn" data-qrprint="${fbUrl}" data-title="${esc(a.title)} 回饋 QR">下載回饋QR A4</button>
      <button class="ghost-btn" data-view-regs="${a.id}">查看報名名單</button>
      ${(a.fixedFields?.birthDate || a.fixedFields?.nationalId) ? `<button class="ghost-btn" data-export-insurance="${a.id}">保險名單</button>` : ""}
      <button class="ghost-btn" data-view-fbs="${a.id}">查看回饋資料</button>
      <button class="ghost-btn" data-export-word="${a.id}">下載成果Word</button>
      <button class="ghost-btn" data-copy-activity="${a.id}">複製活動</button>
      <button class="ghost-btn" data-edit="${a.id}">修改</button>
      <button class="ghost-btn danger-btn" data-delete="${a.id}">刪除</button>
    </div>
  </article>`;
}

function resetForm(){
  setVal("editId", "");
  setText("formTitle", "新增活動");
  setVal("academicYear", "");
  setVal("semester", "");
  setVal("title", "");
  const dateEl = $("date");
  if(dateEl) dateEl.valueAsDate = new Date();
  setChecked("dateModeSingle", true);
  setChecked("dateModeMulti", false);
  setVal("endDate", "");
  toggleDateMode();
  setVal("plannedStartTime", "");
  setVal("plannedEndTime", "");
  setChecked("activityTimeSame", true);
  setVal("activityStartTime", "");
  setVal("activityEndTime", "");
  toggleActivityTimeSame();
  setVal("location", "");
  singleLocationBackup = "";
  setChecked("multiSessionEnabled", false); sessions=[]; renderSessions();
  setVal("description", "");
  setVal("capacity", 0);
  setVal("status", "open");
  setChecked("published", true);
  setChecked("showStudentId", true);
  setChecked("showDepartment", true);
  setChecked("showPhone", true);
  setChecked("showBiologicalSex", true);
  setChecked("showBirthDate", false);
  setChecked("showNationalId", false);
  setChecked("enableMeal", true);
  mealOptions = ["葷","素","不用餐"];
  renderMealOptions();
  setVal("registerOpenAt", "");
  setVal("registerCloseAt", "");
  setVal("feedbackOpenAt", "");
  setVal("feedbackCloseAt", "");
  setVal("feedbackMinWords", 30);
  setChecked("feedbackEssayDefault", true);
  setChecked("feedbackEssayCustom", false);
  setVal("feedbackEssayQuestion", "參與活動後，我的心得與感想");
  toggleFeedbackEssayQuestion();
  regFields = [];
  fbQuestions = [...defaultFb];
  feedbackTextQuestions = [];
  attachments = [];
  renderAttachments();
  renderTagSelect([], "");
  renderRegFields();
  renderFbQuestions();
  renderFeedbackTextQuestions();
}

function editActivity(id){
  const a = activities.find(x => x.id === id);
  if(!a) return;
  showView("activities");
  setVal("editId", id);
  setText("formTitle", "修改活動");
  setVal("academicYear", a.academicYear || "");
  setVal("semester", a.semester || "");
  setVal("title", a.title || "");
  setVal("date", a.date || "");
  const isMultiDay = a.dateMode === "multi" && !!a.endDate;
  setChecked("dateModeSingle", !isMultiDay);
  setChecked("dateModeMulti", isMultiDay);
  setVal("endDate", isMultiDay ? a.endDate : "");
  toggleDateMode();
  const planned = splitTimeRange(a.plannedTime || a.time || "");
  const actual = splitTimeRange(a.activityTime || a.plannedTime || a.time || "");
  setVal("plannedStartTime", planned[0]); setVal("plannedEndTime", planned[1]);
  setChecked("activityTimeSame", a.activityTimeSame !== false && (!a.activityTime || a.activityTime === a.plannedTime || a.activityTime === a.time));
  setVal("activityStartTime", actual[0]); setVal("activityEndTime", actual[1]); toggleActivityTimeSame();
  setVal("location", a.location || "");
  singleLocationBackup = (a.location && a.location !== MULTI_SESSION_LOCATION_TEXT) ? a.location : "";
  setChecked("multiSessionEnabled", !!a.multiSessionEnabled); sessions=JSON.parse(JSON.stringify(a.sessions||[])); renderSessions();
  setVal("description", a.description || "");
  setVal("capacity", a.capacity || 0);
  setVal("status", a.status || "open");
  setChecked("published", a.published !== false);
  const fixed = a.fixedFields || {};
  setChecked("showStudentId", fixed.studentId !== false);
  setChecked("showDepartment", fixed.department !== false);
  setChecked("showPhone", fixed.phone !== false);
  setChecked("showBiologicalSex", fixed.biologicalSex !== false);
  setChecked("showBirthDate", fixed.birthDate === true);
  setChecked("showNationalId", fixed.nationalId === true);
  setChecked("enableMeal", a.enableMeal !== false);
  mealOptions = a.mealOptions || ["葷","素","不用餐"];
  renderMealOptions();
  setVal("registerOpenAt", a.registerOpenAt || "");
  setVal("registerCloseAt", a.registerCloseAt || "");
  setVal("feedbackOpenAt", a.feedbackOpenAt || "");
  setVal("feedbackCloseAt", a.feedbackCloseAt || "");
  setVal("feedbackMinWords", a.feedbackMinWords || 30);
  const essayMode = a.feedbackEssayMode === "custom" ? "custom" : "default";
  setChecked("feedbackEssayDefault", essayMode === "default");
  setChecked("feedbackEssayCustom", essayMode === "custom");
  setVal("feedbackEssayQuestion", a.feedbackEssayQuestion || "參與活動後，我的心得與感想");
  toggleFeedbackEssayQuestion();
  regFields = a.registerFields || [];
  fbQuestions = a.feedbackQuestions || [...defaultFb];
  feedbackTextQuestions = a.feedbackTextQuestions || [];
  attachments = a.attachments || [];
  renderAttachments();
  renderTagSelect(a.tags || [], activityCertificationTags(a));
  renderRegFields();
  renderFbQuestions();
  renderFeedbackTextQuestions();
}

function copyActivity(id){
  const a = activities.find(x => x.id === id);
  if(!a) return;
  showView("activities");
  setVal("editId", "");
  setText("formTitle", "複製活動（請確認日期後儲存）");
  setVal("academicYear", a.academicYear || "");
  setVal("semester", a.semester || "");
  setVal("title", (a.title || "") + "（複製）");
  setVal("date", a.date || "");
  const isMultiDay = a.dateMode === "multi" && !!a.endDate;
  setChecked("dateModeSingle", !isMultiDay);
  setChecked("dateModeMulti", isMultiDay);
  setVal("endDate", isMultiDay ? a.endDate : "");
  toggleDateMode();
  const planned = splitTimeRange(a.plannedTime || a.time || "");
  const actual = splitTimeRange(a.activityTime || a.plannedTime || a.time || "");
  setVal("plannedStartTime", planned[0]); setVal("plannedEndTime", planned[1]);
  setChecked("activityTimeSame", a.activityTimeSame !== false && (!a.activityTime || a.activityTime === a.plannedTime || a.activityTime === a.time));
  setVal("activityStartTime", actual[0]); setVal("activityEndTime", actual[1]); toggleActivityTimeSame();
  setVal("location", a.location || "");
  singleLocationBackup = (a.location && a.location !== MULTI_SESSION_LOCATION_TEXT) ? a.location : "";
  setChecked("multiSessionEnabled", !!a.multiSessionEnabled); sessions=JSON.parse(JSON.stringify(a.sessions||[])); renderSessions();
  setVal("description", a.description || "");
  setVal("capacity", a.capacity || 0);
  setVal("status", "draft");
  setChecked("published", false);
  const copyFixed = a.fixedFields || {};
  setChecked("showStudentId", copyFixed.studentId !== false);
  setChecked("showDepartment", copyFixed.department !== false);
  setChecked("showPhone", copyFixed.phone !== false);
  setChecked("showBiologicalSex", copyFixed.biologicalSex !== false);
  setChecked("showBirthDate", copyFixed.birthDate === true);
  setChecked("showNationalId", copyFixed.nationalId === true);
  setChecked("enableMeal", a.enableMeal !== false);
  mealOptions = a.mealOptions || ["葷","素","不用餐"];
  renderMealOptions();
  setVal("registerOpenAt", a.registerOpenAt || "");
  setVal("registerCloseAt", a.registerCloseAt || "");
  setVal("feedbackOpenAt", a.feedbackOpenAt || "");
  setVal("feedbackCloseAt", a.feedbackCloseAt || "");
  setVal("feedbackMinWords", a.feedbackMinWords || 30);
  const essayMode = a.feedbackEssayMode === "custom" ? "custom" : "default";
  setChecked("feedbackEssayDefault", essayMode === "default");
  setChecked("feedbackEssayCustom", essayMode === "custom");
  setVal("feedbackEssayQuestion", a.feedbackEssayQuestion || "參與活動後，我的心得與感想");
  toggleFeedbackEssayQuestion();
  regFields = JSON.parse(JSON.stringify(a.registerFields || []));
  fbQuestions = [...(a.feedbackQuestions || [])];
  feedbackTextQuestions = [...(a.feedbackTextQuestions || [])];
  attachments = JSON.parse(JSON.stringify(a.attachments || []));
  renderAttachments(); renderTagSelect(a.tags || [], activityCertificationTags(a)); renderRegFields(); renderFbQuestions(); renderFeedbackTextQuestions();
}


function renderSessions(){
  const box=$("sessionsBox"); if(!box)return;
  box.innerHTML=sessions.length?sessions.map((x,i)=>`<div class="field-item session-editor-row"><input class="field session-date" data-i="${i}" type="date" value="${esc(x.date||"")}" aria-label="場次日期"><input class="field session-start" data-i="${i}" type="time" value="${esc(x.startTime||"")}" aria-label="開始時間"><span>至</span><input class="field session-end" data-i="${i}" type="time" value="${esc(x.endTime||"")}" aria-label="結束時間"><input class="field session-location" data-i="${i}" value="${esc(x.location||"")}" placeholder="本場次地點" aria-label="場次地點"><button type="button" class="ghost-btn danger-btn session-remove" data-i="${i}">移除此場次</button></div>`).join(""):'<div class="empty">尚未新增場次。</div>';
  document.querySelectorAll(".session-date").forEach(el=>el.oninput=()=>sessions[+el.dataset.i].date=el.value);
  document.querySelectorAll(".session-start").forEach(el=>el.oninput=()=>sessions[+el.dataset.i].startTime=el.value);
  document.querySelectorAll(".session-end").forEach(el=>el.oninput=()=>sessions[+el.dataset.i].endTime=el.value);
  document.querySelectorAll(".session-location").forEach(el=>el.oninput=()=>sessions[+el.dataset.i].location=el.value);
  document.querySelectorAll(".session-remove").forEach(el=>el.onclick=()=>{sessions.splice(+el.dataset.i,1);renderSessions()});
}

function renderMealOptions(){
  const box = $("mealOptionsBox");
  if(!box) return;
  box.innerHTML = mealOptions.length ? mealOptions.map((m,i)=>`
    <div class="field-row meal-option-row">
      <input class="field meal-option-input" data-i="${i}" value="${esc(m)}" placeholder="例如：雞腿、素食、不用餐">
      <button type="button" class="ghost-btn danger-btn meal-option-remove" data-i="${i}">移除</button>
    </div>`).join("") : '<div class="empty">目前沒有餐點選項。</div>';
  bindFieldEvents();
}

function renderAttachments(){
  const html = attachments.length ? attachments.map((f,i)=>`
    <div class="field-item attachment-item">
      <div class="attach-row">
        <input class="field att-name" data-i="${i}" value="${esc(f.name || "")}" placeholder="附件名稱，例如 行程表">
        <input class="field att-url" data-i="${i}" value="${esc(f.url || "")}" placeholder="附件網址">
        <a class="ghost-btn" href="${esc(f.url || "#")}" target="_blank" rel="noopener">開啟</a>
        <button type="button" class="ghost-btn att-remove" data-i="${i}">移除</button>
      </div>
      ${f.type && f.type.startsWith("image/") ? `<img class="attachment-preview" src="${esc(f.url)}" alt="${esc(f.name || "附件圖片")}">` : ""}
    </div>`).join("") : '<div class="empty">目前沒有附件。</div>';
  setHtml("attachmentsBox", html);
  bindFieldEvents();
}
const UPLOAD_SERVICE_URL = (siteConfig.uploadServiceUrl || "https://must-free-upload-service.f00931-must.workers.dev").replace(/\/$/, "");

async function uploadServiceRequest(path, options={}){
  if(!currentUser) throw new Error("尚未登入，請重新登入後再試。");
  const idToken = await currentUser.getIdToken(true);
  const res = await fetch(`${UPLOAD_SERVICE_URL}${path}`, {
    ...options,
    headers: {
      "Authorization": `Bearer ${idToken}`,
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(()=>({}));
  if(!res.ok || data.ok === false) throw new Error(data.error || `上傳服務錯誤（${res.status}）`);
  return data;
}

async function uploadFileToGithub(file, folder="activity-attachments"){
  const category = file.type.startsWith("image/") ? "images" : "attachments";
  const form = new FormData();
  form.append("file", file);
  form.append("system", "activity");
  form.append("category", category);
  form.append("referenceId", val("editId") || "unassigned");
  form.append("subfolder", folder);
  const data = await uploadServiceRequest("/upload", {method:"POST", body:form});
  return data.file;
}

function githubPathFromUrl(urlOrPath){
  if(!urlOrPath) return "";
  if(!/^https?:\/\//.test(urlOrPath)) return String(urlOrPath).replace(/^\/+/, "");
  try{
    const u = new URL(urlOrPath);
    const uploadIndex = u.pathname.split("/").filter(Boolean).indexOf("uploads");
    const parts = u.pathname.split("/").filter(Boolean);
    if(uploadIndex !== -1) return parts.slice(uploadIndex).join("/");
  }catch(e){}
  return "";
}

async function githubGetFileInfo(path){
  const cleanPath = githubPathFromUrl(path);
  if(!cleanPath) throw new Error("找不到檔案路徑");
  const data = await uploadServiceRequest(`/file-info?path=${encodeURIComponent(cleanPath)}`);
  return data.file;
}

async function githubDeleteFile(path, name="file"){
  const cleanPath = githubPathFromUrl(path);
  if(!cleanPath) throw new Error("找不到檔案路徑");
  await uploadServiceRequest("/delete", {
    method:"POST",
    headers:{"content-type":"application/json"},
    body:JSON.stringify({path:cleanPath, name})
  });
  return true;
}

async function uploadAttachment({silent=false}={}){
  const fileInput = $("attachmentFile");
  const file = fileInput?.files?.[0];
  if(!file){
    if(!silent) alert("請先選擇圖片或 PDF 檔案。");
    return false;
  }

  const allowed = file.type.startsWith("image/") || file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".doc") || file.name.toLowerCase().endsWith(".docx") ||
    file.name.toLowerCase().endsWith(".ppt") || file.name.toLowerCase().endsWith(".pptx");
  if(!allowed){
    throw new Error("目前僅支援圖片、PDF、Word 或 PPT 檔。");
  }

  if(file.size > 20 * 1024 * 1024){
    throw new Error("檔案太大，請使用 20MB 以下的檔案。");
  }

  try{
    const uploaded = await uploadFileToGithub(file, "activity-attachments");
    attachments.push(uploaded);
    fileInput.value = "";
    renderAttachments();
    if(!silent) alert("附件已上傳，儲存活動後才會正式綁定到這場活動。");
    return true;
  }catch(err){
    console.error(err);
    if(silent) throw err;
    alert("附件上傳失敗：" + err.message);
    return false;
  }
}



function renderRegFields(){
  const html = regFields.length ? regFields.map((f,i)=>`
    <div class="field-item">
      <div class="field-row">
        <input class="field reg-label" data-i="${i}" value="${esc(f.label)}">
        <select class="field reg-type" data-i="${i}">
          <option value="text" ${f.type==="text"?"selected":""}>簡答</option>
          <option value="textarea" ${f.type==="textarea"?"selected":""}>段落</option>
          <option value="radio" ${f.type==="radio"?"selected":""}>單選</option>
          <option value="checkbox" ${f.type==="checkbox"?"selected":""}>複選</option>
          <option value="imageRadio" ${f.type==="imageRadio"?"selected":""}>圖片單選</option>
        </select>
        <button type="button" class="ghost-btn reg-remove" data-i="${i}">移除</button>
      </div>
      <label><input type="checkbox" class="reg-required" data-i="${i}" ${f.required?"checked":""}> 必填</label>
      ${f.type === "imageRadio" ? imageOptionEditor(f,i) : `<input class="field reg-options" data-i="${i}" value="${esc((f.options||[]).join(','))}" placeholder="單選選項，用逗號分隔">`}
    </div>`).join("") : '<div class="empty">目前沒有自訂題目；系統已內建姓名、系級、學號、電話、餐點。</div>';
  setHtml("registerFieldsBox", html);
  bindFieldEvents();
}

function imageOptionEditor(field, fieldIndex){
  const opts = field.imageOptions || [];
  return `<div class="image-option-box">
    <p class="hint">每個選項填名稱，圖片可用「選擇圖片」或點選貼上區後 Ctrl+V 貼上（支援 Win+Shift+S 截圖）。學生端會看到圖片，報名資料只記錄選項名稱。</p>
    <div class="image-option-grid">
      ${opts.map((o,j)=>`
        <div class="image-option-card">
          <input class="field image-opt-label" data-i="${fieldIndex}" data-j="${j}" value="${esc(o.label || "")}" placeholder="選項名稱，例如：兔子">
          <div class="image-paste-zone" tabindex="0" data-i="${fieldIndex}" data-j="${j}">
            ${o.imageUrl ? `<img class="image-option-preview" src="${esc(o.imageUrl)}" alt="${esc(o.label || "圖片選項")}">` : `<span>點這裡後 Ctrl+V<br>或選擇圖片</span>`}
          </div>
          <input type="file" class="image-opt-file hidden-file" data-i="${fieldIndex}" data-j="${j}" accept="image/*">
          <div class="image-option-actions">
            <button type="button" class="ghost-btn image-opt-upload" data-i="${fieldIndex}" data-j="${j}">選擇圖片</button>
            <button type="button" class="ghost-btn danger-btn image-opt-clear" data-i="${fieldIndex}" data-j="${j}">清除圖片</button>
            <button type="button" class="ghost-btn danger-btn image-opt-remove" data-i="${fieldIndex}" data-j="${j}">刪除選項</button>
          </div>
        </div>`).join("")}
    </div>
    <button type="button" class="ghost-btn image-opt-add" data-i="${fieldIndex}">＋新增圖片選項</button>
  </div>`;
}

function renderFbQuestions(){
  const html = fbQuestions.length ? fbQuestions.map((q,i)=>`
    <div class="field-item">
      <div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:start">
        <textarea class="field fb-question" data-i="${i}" rows="3" aria-label="滿意度題目 ${i+1}" style="width:100%;min-width:0;box-sizing:border-box;resize:vertical" placeholder="請輸入滿意度題目">${esc(q)}</textarea>
        <button type="button" class="ghost-btn fb-remove" data-i="${i}">移除</button>
      </div>
    </div>`).join("") : '<div class="empty">目前沒有滿意度題目，請按「新增滿意度題目」。</div>';
  setHtml("feedbackQuestionsBox", html);
  bindFieldEvents();
}


function renderFeedbackTextQuestions(){
  const html = feedbackTextQuestions.length ? feedbackTextQuestions.map((q,i)=>`
    <div class="field-item">
      <div class="field-row">
        <input class="field fb-text-question" data-i="${i}" value="${esc(q.label || "")}" placeholder="例如：你對本次活動最大的收穫是什麼？">
        <select class="field fb-text-type" data-i="${i}">
          <option value="textarea" ${q.type==="textarea"?"selected":""}>段落</option>
          <option value="text" ${q.type==="text"?"selected":""}>簡答</option>
        </select>
        <button type="button" class="ghost-btn fb-text-remove" data-i="${i}">移除</button>
      </div>
      <label><input type="checkbox" class="fb-text-required" data-i="${i}" ${q.required ? "checked" : ""}> 必填</label>
    </div>`).join("") : '<div class="empty">目前沒有回饋簡答題目。</div>';
  setHtml("feedbackTextQuestionsBox", html);
  bindFieldEvents();
}


async function uploadImageOptionFile(fieldIndex, optionIndex, file){
  if(!file) return;
  if(!file.type.startsWith("image/")){
    alert("圖片選項只能上傳圖片檔。");
    return;
  }
  if(file.size > 10 * 1024 * 1024){
    alert("圖片太大，建議 10MB 以下。");
    return;
  }
  try{
    const uploaded = await uploadFileToGithub(file, "image-options");
    const f = regFields[fieldIndex];
    f.imageOptions = f.imageOptions || [];
    f.imageOptions[optionIndex] = f.imageOptions[optionIndex] || {label:"", imageUrl:""};
    f.imageOptions[optionIndex].imageUrl = uploaded.url;
    f.imageOptions[optionIndex].imageName = uploaded.name;
    f.imageOptions[optionIndex].imagePath = uploaded.path;
    f.imageOptions[optionIndex].imageSize = uploaded.size || file.size || 0;
    renderRegFields();
  }catch(err){
    console.error(err);
    alert("圖片上傳失敗：" + err.message);
  }
}

async function handleImageOptionPaste(event){
  const zone = event.target.closest(".image-paste-zone");
  if(!zone) return;
  const items = event.clipboardData?.items || [];
  const item = Array.from(items).find(x => x.type && x.type.startsWith("image/"));
  if(!item) return;
  event.preventDefault();
  const file = item.getAsFile();
  if(file){
    const namedFile = new File([file], `clipboard_${Date.now()}.png`, {type:file.type || "image/png"});
    await uploadImageOptionFile(Number(zone.dataset.i), Number(zone.dataset.j), namedFile);
  }
}

function bindFieldEvents(){
  document.querySelectorAll(".meal-option-input").forEach(el => el.oninput = () => mealOptions[Number(el.dataset.i)] = el.value);
  document.querySelectorAll(".meal-option-remove").forEach(el => el.onclick = () => { mealOptions.splice(Number(el.dataset.i),1); renderMealOptions(); });
  document.querySelectorAll(".reg-label").forEach(el => el.oninput = () => regFields[Number(el.dataset.i)].label = el.value);
  document.querySelectorAll(".reg-type").forEach(el => el.onchange = () => {
    const i = Number(el.dataset.i);
    regFields[i].type = el.value;
    if(el.value === "imageRadio" && !regFields[i].imageOptions) regFields[i].imageOptions = [];
    renderRegFields();
  });
  document.querySelectorAll(".reg-required").forEach(el => el.onchange = () => regFields[Number(el.dataset.i)].required = el.checked);
  document.querySelectorAll(".reg-options").forEach(el => el.oninput = () => regFields[Number(el.dataset.i)].options = el.value.split(",").map(x=>x.trim()).filter(Boolean));
  document.querySelectorAll(".image-opt-label").forEach(el => el.oninput = () => {
    const f = regFields[Number(el.dataset.i)];
    f.imageOptions = f.imageOptions || [];
    f.imageOptions[Number(el.dataset.j)].label = el.value;
  });
  document.querySelectorAll(".image-opt-upload").forEach(el => el.onclick = () => {
    document.querySelector(`.image-opt-file[data-i="${el.dataset.i}"][data-j="${el.dataset.j}"]`)?.click();
  });
  document.querySelectorAll(".image-opt-file").forEach(el => el.onchange = () => {
    const file = el.files?.[0];
    if(file) uploadImageOptionFile(Number(el.dataset.i), Number(el.dataset.j), file);
  });
  document.querySelectorAll(".image-paste-zone").forEach(el => {
    el.onpaste = handleImageOptionPaste;
    el.ondragover = e => { e.preventDefault(); el.classList.add("drag-over"); };
    el.ondragleave = () => el.classList.remove("drag-over");
    el.ondrop = e => {
      e.preventDefault();
      el.classList.remove("drag-over");
      const file = e.dataTransfer?.files?.[0];
      if(file) uploadImageOptionFile(Number(el.dataset.i), Number(el.dataset.j), file);
    };
  });
  document.querySelectorAll(".image-opt-clear").forEach(el => el.onclick = () => {
    const f = regFields[Number(el.dataset.i)];
    f.imageOptions = f.imageOptions || [];
    f.imageOptions[Number(el.dataset.j)].imageUrl = "";
    f.imageOptions[Number(el.dataset.j)].imageName = "";
    f.imageOptions[Number(el.dataset.j)].imagePath = "";
    renderRegFields();
  });
  document.querySelectorAll(".image-opt-add").forEach(el => el.onclick = () => {
    const f = regFields[Number(el.dataset.i)];
    f.imageOptions = f.imageOptions || [];
    f.imageOptions.push({label:"", imageUrl:""});
    renderRegFields();
  });
  document.querySelectorAll(".image-opt-remove").forEach(el => el.onclick = () => {
    const f = regFields[Number(el.dataset.i)];
    f.imageOptions = f.imageOptions || [];
    f.imageOptions.splice(Number(el.dataset.j),1);
    renderRegFields();
  });
  document.querySelectorAll(".reg-remove").forEach(el => el.onclick = () => { regFields.splice(Number(el.dataset.i),1); renderRegFields(); });
  document.querySelectorAll(".fb-question").forEach(el => el.oninput = () => fbQuestions[Number(el.dataset.i)] = el.value);
  document.querySelectorAll(".fb-remove").forEach(el => el.onclick = () => { fbQuestions.splice(Number(el.dataset.i),1); renderFbQuestions(); });
  document.querySelectorAll(".att-name").forEach(el => el.oninput = () => attachments[Number(el.dataset.i)].name = el.value);
  document.querySelectorAll(".att-url").forEach(el => el.oninput = () => attachments[Number(el.dataset.i)].url = el.value);
  document.querySelectorAll(".att-remove").forEach(el => el.onclick = () => { attachments.splice(Number(el.dataset.i),1); renderAttachments(); });
  document.querySelectorAll(".fb-text-question").forEach(el => el.oninput = () => feedbackTextQuestions[Number(el.dataset.i)].label = el.value);
  document.querySelectorAll(".fb-text-type").forEach(el => el.onchange = () => feedbackTextQuestions[Number(el.dataset.i)].type = el.value);
  document.querySelectorAll(".fb-text-required").forEach(el => el.onchange = () => feedbackTextQuestions[Number(el.dataset.i)].required = el.checked);
  document.querySelectorAll(".fb-text-remove").forEach(el => el.onclick = () => { feedbackTextQuestions.splice(Number(el.dataset.i),1); renderFeedbackTextQuestions(); });
}

function toggleFeedbackEssayQuestion(){
  const custom = checked("feedbackEssayCustom");
  const input = $("feedbackEssayQuestion");
  if(input){
    input.disabled = !custom;
    if(!custom) input.value = "參與活動後，我的心得與感想";
  }
}

function actorDisplayName(){
  return currentUser?.displayName || currentUser?.email || "未知使用者";
}

async function writeAudit(action, targetType, targetName, details=""){
  if(!currentUser) return;
  try{
    await addDoc(collection(db, "auditLogs"), cleanUndefined({
      action, targetType, targetName, details,
      actorName: actorDisplayName(), actorEmail: currentUser.email || "",
      createdAt: serverTimestamp()
    }));
  }catch(err){ console.warn("歷史紀錄寫入失敗", err); }
}

function formatAuditTime(value){
  try{
    const d = value?.toDate ? value.toDate() : new Date(value);
    if(Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("zh-TW", {hour12:false});
  }catch(e){ return "—"; }
}

async function loadAuditHistory(){
  const box = $("auditHistoryList");
  if(!box) return;
  box.innerHTML = '<div class="empty">讀取中…</div>';
  try{
    const snap = await getDocs(query(collection(db, "auditLogs"), orderBy("createdAt", "desc")));
    const rows = snap.docs.map(d=>d.data());
    box.innerHTML = rows.length ? `<table class="data-table"><thead><tr><th>時間</th><th>操作者</th><th>動作</th><th>項目</th><th>內容</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(formatAuditTime(r.createdAt))}</td><td>${esc(r.actorName||r.actorEmail||"")}</td><td>${esc(r.action||"")}</td><td>${esc(r.targetName||r.targetType||"")}</td><td>${esc(r.details||"")}</td></tr>`).join("")}</tbody></table>` : '<div class="empty">目前沒有歷史紀錄。</div>';
  }catch(err){
    console.error(err);
    box.innerHTML = `<div class="error">歷史紀錄讀取失敗：${esc(err.message)}</div>`;
  }
}

async function saveActivity(event){
  event.preventDefault();
  event.stopPropagation();

  const saveBtn = event.submitter || document.querySelector('#activityForm button[type="submit"]');
  const originalText = saveBtn?.textContent;
  if(saveBtn){
    saveBtn.disabled = true;
    saveBtn.textContent = "儲存中…";
  }

  try{
    // 老師只要選擇檔案後直接按「儲存」，系統也會先自動上傳，
    // 避免漏按「上傳附件」而出現活動已儲存、附件卻沒有寫入的情況。
    if($("attachmentFile")?.files?.[0]){
      if(saveBtn) saveBtn.textContent = "附件上傳中…";
      await uploadAttachment({silent:true});
      if(saveBtn) saveBtn.textContent = "儲存中…";
    }

  const data = cleanUndefined({
    academicYear: val("academicYear").trim(),
    semester: val("semester"),
    title: val("title").trim(),
    dateMode: checked("dateModeMulti") ? "multi" : "single",
    date: val("date"),
    endDate: checked("dateModeMulti") ? val("endDate") : "",
    plannedTime: joinTimeRange(val("plannedStartTime"), val("plannedEndTime")),
    activityTimeSame: checked("activityTimeSame"),
    activityTime: checked("activityTimeSame") ? joinTimeRange(val("plannedStartTime"), val("plannedEndTime")) : joinTimeRange(val("activityStartTime"), val("activityEndTime")),
    time: joinTimeRange(val("plannedStartTime"), val("plannedEndTime")),
    location: checked("multiSessionEnabled") ? MULTI_SESSION_LOCATION_TEXT : val("location").trim(),
    multiSessionEnabled: checked("multiSessionEnabled"),
    sessions: checked("multiSessionEnabled") ? sessions.filter(x=>x.date).map((x,i)=>({...x,location:String(x.location||"").trim(),id:x.id||`session_${Date.now()}_${i}`})) : [],
    certificationTag: getSelectedCertificationTags()[0] || "",
    certificationTags: getSelectedCertificationTags(),
    tags: [...new Set(getSelectedTags())],
    description: val("description").trim(),
    capacity: Number(val("capacity") || 0),
    status: val("status") || "open",
    published: checked("published"),
    fixedFields: {
      studentId: checked("showStudentId"),
      department: checked("showDepartment"),
      phone: checked("showPhone"),
      biologicalSex: checked("showBiologicalSex"),
      birthDate: checked("showBirthDate"),
      nationalId: checked("showNationalId")
    },
    enableMeal: checked("enableMeal"),
    mealOptions: mealOptions.filter(Boolean),
    registerOpenAt: val("registerOpenAt"),
    registerCloseAt: val("registerCloseAt"),
    feedbackOpenAt: val("feedbackOpenAt"),
    feedbackCloseAt: val("feedbackCloseAt"),
    attachments: attachments.filter(a => (a.name || a.url)),
    registerFields: regFields,
    feedbackQuestions: fbQuestions.filter(Boolean),
    feedbackTextQuestions: feedbackTextQuestions.filter(q => q.label),
    feedbackMinWords: Number(val("feedbackMinWords") || 30),
    feedbackEssayMode: checked("feedbackEssayCustom") ? "custom" : "default",
    feedbackEssayQuestion: checked("feedbackEssayCustom") ? (val("feedbackEssayQuestion").trim() || "參與活動後，我的心得與感想") : "參與活動後，我的心得與感想",
    updatedAt: serverTimestamp()
  });

  if(!data.title || !data.date){
    alert("活動名稱和日期必填");
    return;
  }
  if(data.dateMode === "multi" && !data.endDate){
    alert("多日活動請填寫結束日期。");
    return;
  }
  if(data.dateMode === "multi" && data.endDate < data.date){
    alert("結束日期不可早於開始日期。");
    return;
  }
  if(data.multiSessionEnabled){
    if(!data.sessions.length){
      alert("已啟用多場次報名，請至少新增一個場次。若是不小心按到，請按「刪除多場次設定」。");
      return;
    }
    if(data.sessions.some(x=>!x.location)){
      alert("請填寫每一個報名場次的地點。");
      return;
    }
  }

    const id = val("editId");
    let calendarActivityId=id;
    if(id){
      await updateDoc(doc(db, "activities", id), data);
      await writeAudit("修改", "活動", data.title, "更新活動內容或設定");
    }else{
      data.registeredCount = 0;
      data.feedbackCount = 0;
      data.createdAt = serverTimestamp();
      const creatorEmail=activityEmail(currentUser?.email);
      const teacherEmail=responsibleTeacher(creatorEmail);
      if(!teacherEmail)throw new Error("協助同學尚未設定所屬老師，請在 Portal 設定並同步活動權限。");
      data.createdByEmail=creatorEmail;
      data.createdByName=syncedTeacherName(creatorEmail)||String(currentUser?.displayName||"").trim()||creatorEmail.split("@")[0];
      data.ownerTeacherEmail=teacherEmail;
      data.ownerTeacherName=syncedTeacherName(teacherEmail)||(teacherEmail===creatorEmail?data.createdByName:teacherEmail.split("@")[0]);
      const created = await addDoc(collection(db, "activities"), data);
      calendarActivityId=created.id;
      await writeAudit("新增", "活動", data.title, `活動 ID：${created.id}`);
    }
    const calendarOk=await syncActivityCalendar(calendarActivityId,"sync");
    alert(calendarOk?"活動與附件已儲存，日曆已同步":"活動與附件已儲存；日曆待同步，可按「重試待同步」。");
    resetForm();
    showView("activities");
  }catch(err){
    console.error(err);
    alert("儲存失敗：" + err.message);
  }finally{
    if(saveBtn){
      saveBtn.disabled = false;
      saveBtn.textContent = originalText || "儲存活動";
    }
  }
}

function openActivityLinks(id){
  const a=activities.find(x=>x.id===id);
  if(!a)return;
  const regUrl=siteConfig.baseUrl+"frontend/activity.html?id="+a.id;
  const fbUrl=siteConfig.baseUrl+"frontend/feedback.html?id="+a.id;
  setHtml("modalContent", `
    <button class="modal-close" data-modal-close type="button">×</button>
    <h2>${esc(a.title)}｜報名與回饋連結</h2>
    <div class="link-tool-grid">
      <section class="link-tool-card">
        <h3>報名</h3>
        <p class="hint">提供給學生填寫活動報名。</p>
        <div class="modal-actions">
          <button class="ghost-btn" data-copy="${esc(regUrl)}">複製報名連結</button>
          <button class="primary-btn" data-qrprint="${esc(regUrl)}" data-title="${esc(a.title)} 報名 QR">下載報名 QR A4</button>
        </div>
      </section>
      <section class="link-tool-card">
        <h3>回饋</h3>
        <p class="hint">活動結束後提供學生填寫回饋。</p>
        <div class="modal-actions">
          <button class="ghost-btn" data-copy="${esc(fbUrl)}">複製回饋連結</button>
          <button class="primary-btn" data-qrprint="${esc(fbUrl)}" data-title="${esc(a.title)} 回饋 QR">下載回饋 QR A4</button>
        </div>
      </section>
    </div>
  `);
  $("modal")?.classList.remove("hidden");
}

async function deleteActivity(id){
  if(!confirm("確定刪除此活動？")) return;
  const a = activities.find(x=>x.id===id);
  await deleteDoc(doc(db, "activities", id));
  const calendarOk=await syncActivityCalendar(id,"delete");
  if(!calendarOk)alert("活動已刪除；日曆移除待同步，可按「重試待同步」。");
  await writeAudit("刪除", "活動", a?.title || id, "刪除活動");
}

async function copyLink(url){
  await navigator.clipboard.writeText(url);
  alert("已複製連結");
}

function downloadQr(url, name){
  const qr = "https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=" + encodeURIComponent(url);
  window.open(qr, "_blank");
}
function downloadQrA4(url, title){
  const qr = "https://api.qrserver.com/v1/create-qr-code/?size=600x600&data=" + encodeURIComponent(url);
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:18mm}body{font-family:'Microsoft JhengHei',sans-serif;text-align:center}h1{font-size:28pt;margin-top:20mm}.qr{width:130mm;height:130mm;margin:20mm auto 8mm}.url{font-size:12pt;word-break:break-all}.hint{font-size:18pt;margin-top:8mm}</style></head><body><h1>${esc(title)}</h1><img class="qr" src="${qr}"><div class="hint">請掃描 QR Code</div><div class="url">${esc(url)}</div><script>window.onload=()=>window.print()</script></body></html>`;
  const w = window.open("", "_blank"); w.document.write(html); w.document.close();
}

function sessionLabel(a,id){const x=typeof id==="object"?id:(a.sessions||[]).find(s=>s.id===id);return x?`${x.date||""} ${x.startTime||""}${x.endTime?`～${x.endTime}`:""}${x.location?`｜${x.location}`:""}`.trim():String(id||"")}

function maskNationalId(value){
  const v=String(value||"").trim();
  if(!v) return "";
  if(v.length <= 5) return v[0] + "*".repeat(Math.max(0,v.length-1));
  return v.slice(0,3) + "*".repeat(Math.max(3,v.length-6)) + v.slice(-3);
}

async function viewRegistrations(id){
  const a = activities.find(x=>x.id===id);
  const snap = await getDocs(collection(db, "activities", id, "registrations"));
  const insuranceSnap = (a.fixedFields?.birthDate || a.fixedFields?.nationalId) ? await getDocs(collection(db, "activities", id, "insurance")) : null;
  const insuranceMap = new Map((insuranceSnap?.docs || []).map(d=>[d.id,d.data()]));
  const registrationTime = value => {
    if(typeof value?.toMillis === "function") return value.toMillis();
    if(typeof value?.seconds === "number") return value.seconds*1000+(value.nanoseconds||0)/1000000;
    const parsed=typeof value==="number"?value:Date.parse(value);
    return Number.isFinite(parsed)?parsed:Number.MAX_SAFE_INTEGER;
  };
  const rows = [...snap.docs].sort((a,b)=>registrationTime(a.data().createdAt)-registrationTime(b.data().createdAt)||a.id.localeCompare(b.id))
    .map(d=>({docId:d.id,...d.data(),...(insuranceMap.get(d.id)||{})}));
  const custom = a.registerFields || [];
  const table = rows.length ? `<table class="data-table">
    <thead><tr><th>#</th><th>姓名</th><th>單位／班級</th><th>學號／職員編號</th><th>聯絡電話</th><th>生理性別</th>${a.fixedFields?.birthDate?"<th>出生年月日</th>":""}${a.fixedFields?.nationalId?"<th>身分證字號</th>":""}<th>餐點</th>${a.multiSessionEnabled?"<th>可參加場次</th><th>老師安排場次</th>":""}${custom.map(f=>`<th>${esc(f.label)}</th>`).join("")}<th>操作</th></tr></thead>
    <tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td>${esc(r.name)}</td><td>${esc(r.department)}</td><td>${esc(r.studentId)}</td><td>${esc(r.phone)}</td><td>${esc(r.biologicalSex||"")}</td>${a.fixedFields?.birthDate?`<td>${esc(r.birthDate||"")}</td>`:""}${a.fixedFields?.nationalId?`<td>${esc(maskNationalId(r.nationalId||""))}</td>`:""}<td>${esc(r.meal)}</td>${a.multiSessionEnabled?`<td>${esc((r.availableSessions||[]).map(x=>sessionLabel(a,x)).join("、"))}</td><td><select class="field assigned-session-select" data-activity="${id}" data-reg="${esc(r.docId)}"><option value="">未安排</option>${(a.sessions||[]).map(x=>`<option value="${esc(x.id)}" ${r.assignedSession===x.id?"selected":""}>${esc(sessionLabel(a,x.id))}</option>`).join("")}</select></td>`:""}${custom.map(f=>`<td>${esc(Array.isArray(r.customAnswers?.[f.label])?r.customAnswers[f.label].join("、"):(r.customAnswers?.[f.label]||""))}</td>`).join("")}<td><button class="ghost-btn" data-edit-reg="${id}" data-student="${esc(r.docId)}">修改</button><button class="ghost-btn danger-btn" data-delete-reg="${id}" data-student="${esc(r.docId)}">刪除</button></td></tr>`).join("")}</tbody>
  </table>` : '<div class="empty">目前沒有人報名</div>';
  setHtml("modalContent", `<button class="modal-close" data-modal-close type="button">×</button><h2 data-registration-list>${esc(a.title)}｜報名名單 <span class="quick-count">${rows.length} 人</span></h2>${table}<div class="registration-download-actions"><button class="primary-btn" data-export-regs="${id}">下載簽到表</button><button type="button" class="ghost-btn" data-export-registration-details="${esc(id)}">下載餐點與報名資訊</button>${(a.fixedFields?.birthDate || a.fixedFields?.nationalId) ? `<button class="ghost-btn" data-export-insurance="${id}">下載保險名單</button>` : ""}<button type="button" class="ghost-btn" data-registration-notes="${esc(id)}">備註名單</button></div>`);
  $("modal")?.classList.remove("hidden");
  document.querySelectorAll(".assigned-session-select").forEach(el=>el.onchange=async()=>{await updateDoc(doc(db,"activities",el.dataset.activity,"registrations",el.dataset.reg),{assignedSession:el.value,updatedAt:serverTimestamp()});});
}

async function lookupStudentActivities(){
  const input = val("studentLookupInput").trim().toUpperCase();
  if(!input){
    setHtml("studentLookupResult", '<div class="empty">請先輸入學號。</div>');
    return;
  }

  setHtml("studentLookupResult", '<div class="empty">查詢中...</div>');
  const rows = [];

  for(const a of activities){
    try{
      let regData = null;
      let regId = input;

      const directSnap = await getDoc(doc(db, "activities", a.id, "registrations", input));
      if(directSnap.exists()){
        regData = directSnap.data();
        regId = directSnap.id;
      }else{
        const regsSnap = await getDocs(collection(db, "activities", a.id, "registrations"));
        const found = regsSnap.docs.find(d => String(d.data().studentId || d.id || "").trim().toUpperCase() === input);
        if(found){
          regData = found.data();
          regId = found.id;
        }
      }

      if(regData){
        let hasFeedback = false;
        const fbDirect = await getDoc(doc(db, "activities", a.id, "feedbacks", regId));
        if(fbDirect.exists()){
          hasFeedback = true;
        }else{
          const fbsSnap = await getDocs(collection(db, "activities", a.id, "feedbacks"));
          hasFeedback = fbsSnap.docs.some(d => String(d.data().studentId || d.id || "").trim().toUpperCase() === input);
        }
        rows.push({ activity:a, reg:regData, hasFeedback });
      }
    }catch(err){
      console.warn("lookup skipped", a.id, err);
    }
  }

  if(!rows.length){
    setHtml("studentLookupResult", `<div class="empty">查無 ${esc(input)} 的活動報名紀錄。</div>`);
    return;
  }

  setHtml("studentLookupResult", `<table class="data-table">
    <thead><tr><th>#</th><th>活動</th><th>日期</th><th>地點</th><th>餐點</th><th>回饋</th><th>標籤</th></tr></thead>
    <tbody>${rows.map((row,i)=>`<tr>
      <td>${i+1}</td>
      <td>${esc(row.activity.title)}</td>
      <td>${esc(row.activity.date || "")}</td>
      <td>${esc(row.activity.location || "")}</td>
      <td>${esc(row.reg.meal || "")}</td>
      <td>${row.hasFeedback ? "已填" : "未填"}</td>
      <td>${tagHtml(row.activity.tags || [])}</td>
    </tr>`).join("")}</tbody>
  </table>`);
}

async function exportRegistrations(id){
  const a=activities.find(x=>x.id===id);
  if(!a)return alert("找不到活動資料。");
  try{
    const snap=await getDocs(collection(db,"activities",id,"registrations"));
    const rows=snap.docs.map(d=>d.data());
    const planTime=displayPlannedTime(a),rocActivityDate=activityRocDateWithWeekday(a);
    const timeText=planTime?`${rocActivityDate} ${planTime}`:rocActivityDate;
    const buffer=await buildSignInDocx(a,rows,timeText);
    downloadFile(String(a.title||"活動").replace(/[\\\\/:*?"<>|]/g,"_")+"_簽到表.docx",buffer,"application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  }catch(err){
    console.error("Sign-in Word export failed",err);
    alert("簽到表下載失敗："+(err?.message||err));
  }
}

async function exportRegistrationDetails(id){
  const activity=activities.find(a=>a.id===id);if(!activity)return alert("找不到活動資料。");
  try{
    const snap=await getDocs(collection(db,"activities",id,"registrations"));
    const rows=snap.docs.map(d=>({...d.data(),docId:d.id}));
    if(!rows.length)return alert("目前沒有報名資料可匯出。");
    const filename=String(activity.title||"活動").replace(/[\\/:*?"<>|]/g,"_")+"_餐點與報名資訊.csv";
    downloadFile(filename,registrationDetailsCsv(activity,rows),"text/csv;charset=utf-8");
  }catch(error){console.error("Registration details export failed",error);alert("報名資訊下載失敗："+(error?.message||error));}
}

async function exportInsuranceList(id){
  const a = activities.find(x=>x.id===id);
  if(!a) return alert("找不到活動資料。");
  if(!(a.fixedFields?.birthDate && a.fixedFields?.nationalId)){
    return alert("保險名單需要同時開啟「出生年月日」與「身分證字號」固定欄位。請先修改活動設定。");
  }
  const regSnap = await getDocs(collection(db, "activities", id, "registrations"));
  const insuranceSnap = await getDocs(collection(db, "activities", id, "insurance"));
  const insuranceMap = new Map(insuranceSnap.docs.map(d=>[d.id,d.data()]));
  const rows = regSnap.docs.map(d=>({docId:d.id,...d.data(),...(insuranceMap.get(d.id)||{})}));
  if(!rows.length) return alert("目前沒有報名資料可匯出。");
  const missing = rows.filter(r=>!String(r.birthDate||"").trim() || !String(r.nationalId||"").trim());
  if(missing.length && !confirm(`有 ${missing.length} 筆報名資料缺少出生年月日或身分證字號，仍要下載保險名單嗎？`)) return;
  const roc = rocDateText(a.date).replace(/\s+/g, "").replace(/年/g,"/").replace(/月/g,"/").replace(/日/g,"");
  const week = weekdayText(a.date).replace("星期","");
  const plan = displayPlannedTime(a).replace(/-/g,"~");
  const title = `${roc}${week ? `（${week}）` : ""}${plan ? ` ${plan}` : ""}`;
  try{
    const buffer=await buildInsuranceXlsx(title,rows);
    downloadFile(`${String(a.title||"活動").replace(/[\\\\/:*?"<>|]/g,"_")}_保險名單.xlsx`,buffer,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  }catch(err){
    console.error("Insurance Excel export failed",err);
    alert("保險名單下載失敗："+(err?.message||err));
  }
}

async function viewFeedbacks(id){
  const a = activities.find(x=>x.id===id);
  const snap = await getDocs(collection(db, "activities", id, "feedbacks"));
  const rows = snap.docs.map(d=>({docId:d.id,...d.data()}));
  const qs = a.feedbackQuestions || [];
  const textQs = a.feedbackTextQuestions || [];
  const table = rows.length ? `<div class="data-table-scroll"><table class="data-table feedback-data-table"><thead><tr><th>#</th><th>姓名</th><th>學號</th>${qs.map(q=>`<th>${esc(q)}</th>`).join("")}${textQs.map(q=>`<th>${esc(q.label)}</th>`).join("")}<th class="long-text-cell">心得</th><th class="sticky-action">操作</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td>${esc(r.name)}</td><td>${esc(r.studentId)}</td>${qs.map(q=>`<td>${esc(r.ratings?.[q]||"")}</td>`).join("")}${textQs.map(q=>`<td class="long-text-cell">${esc(r.textAnswers?.[q.label]||"")}</td>`).join("")}<td class="long-text-cell">${esc(r.comment||"")}</td><td class="sticky-action"><button class="ghost-btn" data-edit-fb="${id}" data-student="${esc(r.docId)}">修改</button><button class="ghost-btn danger-btn" data-delete-fb="${id}" data-student="${esc(r.docId)}">刪除</button></td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">目前沒有人填寫回饋</div>';
  setHtml("modalContent", `<button class="modal-close" data-modal-close type="button">×</button><h2>${esc(a.title)}｜回饋資料 <span class="quick-count">${rows.length} 份</span></h2>${table}<p><button class="primary-btn" data-export-fbs="${id}">下載回饋資料</button></p>`);
  $("modal")?.classList.remove("hidden");
}

async function editRegistration(activityId, studentId){
  const a = activities.find(x=>x.id===activityId);
  if(!a) return alert("找不到活動資料。");
  const snap = await getDoc(doc(db, "activities", activityId, "registrations", studentId));
  if(!snap.exists()) return alert("找不到這筆報名資料。");
  let r = snap.data();
  if(a.fixedFields?.birthDate || a.fixedFields?.nationalId){
    const insuranceSnap = await getDoc(doc(db, "activities", activityId, "insurance", studentId));
    if(insuranceSnap.exists()) r = {...r, ...insuranceSnap.data()};
  }
  const custom = a.registerFields || [];

  const customRows = custom.map(f => {
    const v = r.customAnswers?.[f.label] || "";
    if(f.type === "textarea"){
      return `<label>${esc(f.label)}</label><textarea class="field edit-reg-custom" data-label="${esc(f.label)}">${esc(v)}</textarea>`;
    }
    if(f.type === "radio" || f.type === "imageRadio"){
      const opts = f.type === "imageRadio" ? (f.imageOptions || []).map(o=>o.label).filter(Boolean) : (f.options || []);
      return `<label>${esc(f.label)}</label><select class="field edit-reg-custom" data-label="${esc(f.label)}">
        <option value=""></option>
        ${opts.map(o=>`<option value="${esc(o)}" ${v===o?"selected":""}>${esc(o)}</option>`).join("")}
      </select>`;
    }
    return `<label>${esc(f.label)}</label><input class="field edit-reg-custom" data-label="${esc(f.label)}" value="${esc(v)}">`;
  }).join("");

  const mealOptions = (a.mealOptions || []).map(o => typeof o === "string" ? o : (o.label || "")).filter(Boolean);
  const mealInput = mealOptions.length
    ? `<select class="field" name="meal"><option value=""></option>${mealOptions.map(o=>`<option value="${esc(o)}" ${(r.meal||"")===o?"selected":""}>${esc(o)}</option>`).join("")}</select>`
    : `<input class="field" name="meal" value="${esc(r.meal || "")}">`;

  setHtml("modalContent", `
    <button class="modal-close" data-modal-close type="button">×</button>
    <h2>修改報名資料</h2>
    <form id="editRegForm" class="edit-data-form">
      <label>姓名</label><input class="field" name="name" value="${esc(r.name || "")}">
      <label>單位／班級</label><input class="field" name="department" value="${esc(r.department || "")}">
      <label>學號／職員編號</label><input class="field" name="studentId" value="${esc(r.studentId || "")}">
      <label>聯絡電話</label><input class="field" name="phone" value="${esc(r.phone || "")}">
      <label>生理性別</label>
      <select class="field" name="biologicalSex">
        <option value=""></option>
        <option value="男" ${r.biologicalSex==="男"?"selected":""}>男</option>
        <option value="女" ${r.biologicalSex==="女"?"selected":""}>女</option>
      </select>
      ${a.fixedFields?.birthDate ? `<label>出生年月日（民國年）</label><input class="field" name="birthDate" value="${esc(r.birthDate || "")}">` : ""}
      ${a.fixedFields?.nationalId ? `<label>身分證字號</label><input class="field" name="nationalId" value="${esc(r.nationalId || "")}" autocomplete="off">` : ""}
      <label>餐點</label>${mealInput}
      ${customRows}
      <div class="modal-actions">
        <button class="primary-btn" type="submit">儲存修改</button>
        <button class="ghost-btn" type="button" data-view-regs="${activityId}">返回名單</button>
      </div>
    </form>
  `);
  $("modal")?.classList.remove("hidden");

  $("editRegForm").addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const customAnswers = {...(r.customAnswers || {})};
    document.querySelectorAll(".edit-reg-custom").forEach(el => customAnswers[el.dataset.label] = el.value);
    await updateDoc(doc(db, "activities", activityId, "registrations", studentId), {
      name: fd.get("name") || "",
      department: fd.get("department") || "",
      studentId: fd.get("studentId") || "",
      phone: fd.get("phone") || "",
      biologicalSex: fd.get("biologicalSex") || "",
      meal: fd.get("meal") || "",
      customAnswers,
      updatedAt: serverTimestamp()
    });
    if(a.fixedFields?.birthDate || a.fixedFields?.nationalId){
      await setDoc(doc(db, "activities", activityId, "insurance", studentId), {
        name: fd.get("name") || "",
        birthDate: a.fixedFields?.birthDate ? (fd.get("birthDate") || "") : (r.birthDate || ""),
        nationalId: a.fixedFields?.nationalId ? String(fd.get("nationalId") || "").trim().toUpperCase() : (r.nationalId || ""),
        updatedAt: serverTimestamp()
      }, {merge:true});
    }
    await writeAudit("修改", "報名資料", `${activities.find(x=>x.id===activityId)?.title || activityId}／${fd.get("name") || studentId}`, "修改報名者資料");
    alert("報名資料已修改。");
    viewRegistrations(activityId);
  });
}

async function editFeedback(activityId, studentId){
  const a = activities.find(x=>x.id===activityId);
  if(!a) return alert("找不到活動資料。");
  const snap = await getDoc(doc(db, "activities", activityId, "feedbacks", studentId));
  if(!snap.exists()) return alert("找不到這筆回饋資料。");
  const r = snap.data();
  const qs = a.feedbackQuestions || [];
  const textQs = a.feedbackTextQuestions || [];
  const likert = ["非常滿意","滿意","普通","不滿意","非常不滿意"];

  const ratingRows = qs.map(q => {
    const v = r.ratings?.[q] || "";
    return `<label>${esc(q)}</label>
      <select class="field edit-fb-rating" data-label="${esc(q)}">
        <option value=""></option>
        ${likert.map(o => `<option value="${o}" ${v===o?"selected":""}>${o}</option>`).join("")}
      </select>`;
  }).join("");

  const textRows = textQs.map(q => {
    const v = r.textAnswers?.[q.label] || "";
    return `<label>${esc(q.label)}</label><textarea class="field edit-fb-text" data-label="${esc(q.label)}">${esc(v)}</textarea>`;
  }).join("");

  setHtml("modalContent", `
    <button class="modal-close" data-modal-close type="button">×</button>
    <h2>修改回饋資料</h2>
    <form id="editFbForm" class="edit-data-form">
      <label>姓名</label><input class="field" name="name" value="${esc(r.name || "")}">
      <label>學號／職員編號</label><input class="field" name="studentId" value="${esc(r.studentId || "")}">
      ${ratingRows}
      ${textRows}
      <label>心得</label><textarea class="field" name="comment">${esc(r.comment || "")}</textarea>
      <div class="modal-actions">
        <button class="primary-btn" type="submit">儲存修改</button>
        <button class="ghost-btn" type="button" data-view-fbs="${activityId}">返回回饋資料</button>
      </div>
    </form>
  `);
  $("modal")?.classList.remove("hidden");

  $("editFbForm").addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const ratings = {...(r.ratings || {})};
    document.querySelectorAll(".edit-fb-rating").forEach(el => ratings[el.dataset.label] = el.value);
    const textAnswers = {...(r.textAnswers || {})};
    document.querySelectorAll(".edit-fb-text").forEach(el => textAnswers[el.dataset.label] = el.value);
    await updateDoc(doc(db, "activities", activityId, "feedbacks", studentId), {
      name: fd.get("name") || "",
      studentId: fd.get("studentId") || "",
      ratings,
      textAnswers,
      comment: fd.get("comment") || "",
      updatedAt: serverTimestamp()
    });
    await writeAudit("修改", "回饋資料", `${activities.find(x=>x.id===activityId)?.title || activityId}／${fd.get("name") || studentId}`, "修改回饋內容");
    alert("回饋資料已修改。");
    viewFeedbacks(activityId);
  });
}

async function syncActivitySubcollectionCount(activityId, subcollectionName, countField){
  const snap = await getDocs(collection(db, "activities", activityId, subcollectionName));
  const count = snap.size;
  await updateDoc(doc(db, "activities", activityId), {
    [countField]: count,
    updatedAt: serverTimestamp()
  });
  return count;
}

async function deleteRegistration(activityId, studentId){
  if(!confirm("確定刪除此報名資料？")) return;
  await deleteDoc(doc(db, "activities", activityId, "registrations", studentId));
  try{ await deleteDoc(doc(db, "activities", activityId, "insurance", studentId)); }catch(e){ console.warn("刪除保險資料時略過：", e); }
  const remainingCount = await syncActivitySubcollectionCount(activityId, "registrations", "registeredCount");
  await writeAudit("刪除", "報名資料", `${activities.find(x=>x.id===activityId)?.title || activityId}／${studentId}`, `刪除報名資料，剩餘 ${remainingCount} 人`);
  await viewRegistrations(activityId);
}
async function deleteFeedback(activityId, studentId){
  if(!confirm("確定刪除此回饋資料？")) return;
  await deleteDoc(doc(db, "activities", activityId, "feedbacks", studentId));
  const remainingCount = await syncActivitySubcollectionCount(activityId, "feedbacks", "feedbackCount");
  await writeAudit("刪除", "回饋資料", `${activities.find(x=>x.id===activityId)?.title || activityId}／${studentId}`, `刪除回饋資料，剩餘 ${remainingCount} 份`);
  await viewFeedbacks(activityId);
}

async function exportFeedbacks(id){
  const a = activities.find(x=>x.id===id);
  const snap = await getDocs(collection(db, "activities", id, "feedbacks"));
  const rows = snap.docs.map(d=>d.data());
  const textQs = a.feedbackTextQuestions || [];
  const essayQuestion = a.feedbackEssayQuestion || "參與活動後，我的心得與感想";
  const headers = ["姓名","學號",...(a.feedbackQuestions||[]),...textQs.map(q=>q.label),essayQuestion];
  const data = rows.map(r => [r.name,r.studentId,...(a.feedbackQuestions||[]).map(q=>r.ratings?.[q]||""),...textQs.map(q=>r.textAnswers?.[q.label]||""),r.comment]);
  downloadCsv(a.title+"_回饋資料.csv", [headers,...data]);
}

async function exportFeedbackWord(id){
  const a = activities.find(x=>x.id===id);
  const snap = await getDocs(collection(db, "activities", id, "feedbacks"));
  const rows = snap.docs.map(d=>d.data());
  const qs = a.feedbackQuestions || [];
  const textQs = a.feedbackTextQuestions || [];
  const total = rows.length || 1;
  const dateLine = `實施日期：${esc(activityDateWithWeekday(a))} ${esc(displayPlannedTime(a))}`;
  const headerLine = `${esc(a.academicYear || "")}學年度第 ${esc(a.semester || "")} 學期明新科技大學　學務處健康與諮商中心資源教室`;
  const scoreMap={"非常滿意":5,"滿意":4,"普通":3,"不滿意":2,"非常不滿意":1};
  const questionAverages=qs.map(q=>{const vals=rows.map(r=>scoreMap[r.ratings?.[q]]).filter(Number.isFinite);return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null});
  const overallVals=questionAverages.filter(Number.isFinite); const overallAverage=overallVals.length?overallVals.reduce((a,b)=>a+b,0)/overallVals.length:null;
  const tableRows = qs.map((q,i)=>{
    const cells = likertOptions.map(o=>{
      const count = rows.filter(r=>r.ratings?.[q]===o).length;
      return `<td>${round(count/total*100)}%</td>`;
    }).join("");
    const avg = questionAverages[i]===null ? "無資料" : questionAverages[i].toFixed(2);
    return `<tr><td class="item">${i+1}. ${esc(q)}</td>${cells}<td class="average-cell">${avg}</td></tr>`;
  }).join("");
  const overallRow = `<tr class="overall-row"><th class="item">整體平均</th><td colspan="${likertOptions.length}"></td><th class="average-cell">${overallAverage===null?"無資料":overallAverage.toFixed(2)}</th></tr>`;
  const textBlocks = textQs.map((q, qi)=>{
    const answers = rows.map((r,i)=>r.textAnswers?.[q.label] ? `<p>(${i+1}) ${esc(r.textAnswers[q.label])}</p>` : "").join("");
    return `<h2>${qs.length + qi + 1}. ${esc(q.label)}</h2>${answers || "<p>無填答資料</p>"}`;
  }).join("");
  const comments = rows.map((r,i)=>r.comment ? `<p>(${i+1}) ${esc(r.comment||"")}</p>` : "").join("");
  const html = `<!doctype html><html><head><meta charset="utf-8">
  <style>
    @page WordSection1{size:595.3pt 841.9pt;margin:36pt 36pt 36pt 36pt;mso-header-margin:0pt;mso-footer-margin:0pt}
    div.WordSection1{page:WordSection1}
    body{font-family:'DFKai-SB','標楷體','BiauKai',serif;font-size:12pt;line-height:1.35;margin:0}
    h1{font-size:24pt;text-align:center;margin:6pt 0 8pt;font-family:'DFKai-SB','標楷體','BiauKai',serif}
    h2{font-size:12pt;margin:10pt 0 5pt;font-family:'DFKai-SB','標楷體','BiauKai',serif}
    .top{font-size:16pt;text-align:center;font-weight:bold;line-height:1.2;white-space:nowrap}
    .meta{font-size:12pt;margin:4pt 0}
    table{border-collapse:collapse;width:19cm;font-size:12pt;table-layout:fixed;margin-left:auto;margin-right:auto;mso-table-layout-alt:fixed}
    td,th{border:1px solid #333;padding:4pt;vertical-align:middle;text-align:center;font-size:12pt;word-wrap:break-word}
    th{font-weight:bold;text-align:center}
    .item,.item-head{width:4cm;text-align:center}
    .score-cell,.average-cell{width:2.5cm;text-align:center}
    .average-cell{font-weight:bold}
    .overall-row th,.overall-row td{background:#f2f2f2;font-weight:bold}
    p{margin:5pt 0}
  </style></head><body><div class="WordSection1">
  <div class="top">${headerLine}</div>
  <h1>「${esc(a.title)}」回饋表</h1>
  <p class="meta">${dateLine}</p>
  <p class="meta">主　　題：${esc(a.title)}</p>
  <p class="meta">活動地點：${esc(a.location||"")}</p>
  <h2>一、活動滿意度</h2>
  <table width="718" style="width:19cm;table-layout:fixed"><colgroup><col width="151" style="width:4cm">${likertOptions.map(()=>`<col width="94" style="width:2.5cm">`).join("")}<col width="94" style="width:2.5cm"></colgroup><tr><th class="item-head">項　目</th>${likertOptions.map(o=>`<th class="score-cell">${o}</th>`).join("")}<th class="average-cell">李克特量表平均</th></tr>${tableRows}${overallRow}</table>
  ${textBlocks}
  <h2>${qs.length + textQs.length + 1}. ${esc(a.feedbackEssayQuestion || "參與活動後，我的心得與感想")}</h2>${comments || "<p>無填答資料</p>"}
  </div></body></html>`;
  downloadFile(a.title+"_活動回饋表.doc", html, "application/msword");
}

function downloadCsv(filename, rows){
  const csv = rows.map(r => r.map(v => `"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\n");
  downloadFile(filename, "\ufeff"+csv, "text/csv;charset=utf-8");
}

function downloadFile(filename, content, type){
  const blob = new Blob([content], {type});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function rocDateText(dateStr){
  if(!dateStr) return "";
  const d = new Date(dateStr);
  if(Number.isNaN(d.getTime())) return esc(dateStr);
  return `${d.getFullYear()-1911} 年 ${d.getMonth()+1} 月 ${d.getDate()} 日`;
}

function weekdayText(dateStr){
  if(!dateStr) return "";
  const d = new Date(dateStr);
  if(Number.isNaN(d.getTime())) return "";
  return ["星期日","星期一","星期二","星期三","星期四","星期五","星期六"][d.getDay()];
}


function splitTimeRange(text){
  const parts=String(text||"").split(/\s*[-~至]\s*/).map(x=>x.trim());
  return [parts[0]||"",parts[1]||""];
}
function joinTimeRange(start,end){
  if(!start && !end) return "";
  return [start,end].filter(Boolean).join("-");
}
function displayActivityTime(a){ return a.activityTime || a.plannedTime || a.time || ""; }
function displayPlannedTime(a){ return a.plannedTime || a.time || ""; }
function toggleActivityTimeSame(){
  const same=checked("activityTimeSame");
  ["activityStartTime","activityEndTime"].forEach(id=>{const el=$(id); if(el){el.disabled=same; if(same) el.value=id.includes("Start")?val("plannedStartTime"):val("plannedEndTime");}});
}
function getSelectedTags(){ return Array.from(document.querySelectorAll("#tagSelectBox .tag-check:checked")).map(el=>el.value); }
function activityCertificationTags(a){
  return [...new Set((Array.isArray(a.certificationTags)?a.certificationTags:[a.certificationTag]).filter(t=>typeof t==="string"&&t))];
}
function getSelectedCertificationTags(){return [...document.querySelectorAll('#certificationTagSelectBox input[name="certificationTag"]:checked')].map(x=>x.value).filter(Boolean);}
function renderTagSelect(selected=[], selectedCertification=""){
  const selectedTags=Array.isArray(selected)?selected:[];
  const box=$("tagSelectBox");
  if(box) box.innerHTML=systemTags.length?systemTags.map(t=>`<label class="tag-check-label"><input type="checkbox" class="tag-check" value="${esc(t)}" ${selectedTags.includes(t)?"checked":""}><span class="tag ${tagColorClass(t)}">${esc(t)}</span></label>`).join(""):'<div class="empty">尚未建立一般標籤。</div>';
  const certBox=$("certificationTagSelectBox");
  const selectedCerts=Array.isArray(selectedCertification)?selectedCertification:(selectedCertification?[selectedCertification]:[]);
  if(certBox){
    const available=[...new Set([...certificationTags,...selectedCerts])];
    certBox.innerHTML=available.length?`<label class="tag-check-label"><input type="checkbox" data-certification-none ${!selectedCerts.length?"checked":""}><span class="tag">不設定</span></label>`+available.map(t=>`<label class="tag-check-label"><input type="checkbox" name="certificationTag" value="${esc(t)}" ${selectedCerts.includes(t)?"checked":""}><span class="tag ${tagColorClass(t)}">${esc(t)}</span></label>`).join(""):'<div class="empty">尚未建立可認證類別。</div>';
    certBox.onchange=e=>{
      if(e.target.matches("[data-certification-none]")&&e.target.checked)certBox.querySelectorAll('[name="certificationTag"]').forEach(x=>x.checked=false);
      const none=certBox.querySelector("[data-certification-none]");
      if(none)none.checked=getSelectedCertificationTags().length===0;
    };
  }
}
function renderTagManager(){
  const box=$("tagManageBox"); if(box) box.innerHTML=systemTags.length?systemTags.map(t=>`<span class="tag-manage-item"><span class="tag ${tagColorClass(t)}">${esc(t)}</span><button type="button" class="ghost-btn danger-btn" data-remove-tag="${esc(t)}">刪除</button></span>`).join(""):'<div class="empty">目前尚未建立一般標籤。</div>';
  const cbox=$("certificationTagManageBox"); if(cbox) cbox.innerHTML=certificationTags.length?certificationTags.map(t=>`<span class="tag-manage-item"><span class="tag ${tagColorClass(t)}">${esc(t)}</span><button type="button" class="ghost-btn danger-btn" data-remove-certification-tag="${esc(t)}">刪除</button></span>`).join(""):'<div class="empty">目前尚未建立可認證類別。</div>';
  renderCertificationSelectors();
}
async function loadTags(){
  const snap=await getDoc(doc(db,"settings","activityTags"));
  const data=snap.exists()?snap.data():{};
  systemTags=Array.isArray(data.multiTags)?data.multiTags:(data.tags||[]);
  certificationTags=Array.isArray(data.singleTags)?data.singleTags:[];
  renderTagManager(); renderTagSelect([],"");
}
async function saveTags(){
  await setDoc(doc(db,"settings","activityTags"),{tags:systemTags,multiTags:systemTags,singleTags:certificationTags,updatedAt:serverTimestamp()},{merge:true});
  renderTagManager(); renderTagSelect(getSelectedTags(),getSelectedCertificationTags());
}
function certificationTermSortValue(term){
  const m=String(term||"").trim().match(/^(\d+)\s*[-－]\s*([12])$/);
  return m?Number(m[1])*10+Number(m[2]):-1;
}
function knownCertificationTerms(){
  const set=new Set(Object.keys(certificationRosterData||{}).filter(Boolean));
  activities.forEach(a=>{
    if(a.academicYear&&a.semester)set.add(`${a.academicYear}-${a.semester}`);
  });
  return [...set].sort((a,b)=>{
    const av=certificationTermSortValue(a),bv=certificationTermSortValue(b);
    if(av!==bv)return bv-av;
    return String(b).localeCompare(String(a),"zh-Hant");
  });
}
function currentMaintenanceTerm(){
  const selected=val("certificationTerm").trim();
  if(selected==="__new__")return val("certificationNewTerm").trim();
  return selected;
}
function syncCertificationTermControls(preferred=""){
  const terms=knownCertificationTerms();
  const maintenance=$("certificationTerm"),queryTerm=$("certificationQueryTerm");
  if(maintenance){
    const current=preferred||maintenance.value;
    maintenance.innerHTML='<option value="">請選擇學期</option>'+terms.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join("")+'<option value="__new__">＋ 建立新學期</option>';
    if(terms.includes(current)||current==="__new__")maintenance.value=current;
  }
  if(queryTerm){
    const current=preferred||queryTerm.value;
    queryTerm.innerHTML='<option value="">請選擇學期</option>'+terms.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join("");
    if(terms.includes(current))queryTerm.value=current;
  }
  $("certificationNewTermWrap")?.classList.toggle("hidden",maintenance?.value!=="__new__");
}
function renderCertificationSelectors(){
  const q=$("certificationQuerySelect");
  if(q){
    const current=q.value;
    q.innerHTML='<option value="">請選擇可認證類別</option>'+certificationTags.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join("");
    q.value=certificationTags.includes(current)?current:"";
  }
  syncCertificationTermControls();
}
function normalizeRosterLine(line){
  const parts=String(line||"").split(/[,，\t]/).map(x=>x.trim()).filter(Boolean);
  return {name:parts[0]||"",studentId:parts[1]||""};
}
function rosterKey(person){ return `${String(person.name||"").trim()}|${String(person.studentId||"").trim().toUpperCase()}`; }
async function loadCertificationSettings(){
  const [rosterSnap, exclusionSnap]=await Promise.all([
    getDoc(doc(db,"settings","certificationRoster")),
    getDoc(doc(db,"settings","certificationAttendance"))
  ]);
  certificationRosterData=rosterSnap.exists()?(rosterSnap.data().terms||{}):{};
  certificationExclusions=exclusionSnap.exists()?(exclusionSnap.data().exclusions||[]):[];
  syncCertificationTermControls();
}
function renderCertificationRoster(term){
  const out=$("certificationRosterList"); if(!out)return;
  const rows=Array.isArray(certificationRosterData[term])?certificationRosterData[term]:[];
  out.innerHTML=rows.length?rows.map((p,i)=>`<div class="roster-item"><span><strong>${esc(p.name)}</strong>${p.studentId?`<small>${esc(p.studentId)}</small>`:""}</span><button type="button" class="ghost-btn danger-btn" data-remove-roster="${i}" data-term="${esc(term)}">刪除</button></div>`).join(""):'<div class="empty">此學期尚未建立名單。</div>';
}
async function saveCertificationRoster(){
  const term=currentMaintenanceTerm();
  if(!term){alert("請先選擇學期，或建立新學期。");return;}
  const input=val("certificationRosterInput");
  const existing=Array.isArray(certificationRosterData[term])?certificationRosterData[term]:[];
  const added=input.split(/\r?\n/).map(normalizeRosterLine).filter(p=>p.name);
  const map=new Map(existing.map(p=>[rosterKey(p),p]));
  added.forEach(p=>map.set(rosterKey(p),p));
  certificationRosterData[term]=[...map.values()];
  await setDoc(doc(db,"settings","certificationRoster"),{terms:certificationRosterData,updatedAt:serverTimestamp()},{merge:true});
  setVal("certificationRosterInput","");
  setVal("certificationNewTerm","");
  syncCertificationTermControls(term);
  setVal("certificationTerm",term);
  setVal("certificationQueryTerm",term);
  $("certificationNewTermWrap")?.classList.add("hidden");
  renderCertificationRoster(term);
  await writeAudit("更新","認證名單",term,`名單共 ${certificationRosterData[term].length} 人`);
}
function loadCertificationRoster(){
  const term=currentMaintenanceTerm();
  if(!term){alert("請先選擇學期");return;}
  if(val("certificationTerm")==="__new__"){
    alert("這是尚未建立的新學期，請先儲存名單。");
    return;
  }
  setVal("certificationQueryTerm",term);
  renderCertificationRoster(term);
}
function previousCertificationTerm(target){
  const tv=certificationTermSortValue(target);
  const existing=Object.keys(certificationRosterData||{}).filter(t=>Array.isArray(certificationRosterData[t])&&certificationRosterData[t].length);
  const sorted=existing.sort((a,b)=>certificationTermSortValue(b)-certificationTermSortValue(a));
  if(tv>=0){
    const older=sorted.filter(t=>certificationTermSortValue(t)<tv);
    return older[0]||"";
  }
  return sorted[0]||"";
}
async function copyPreviousCertificationRoster(){
  const target=currentMaintenanceTerm();
  if(!target){alert("請先選擇要建立或編輯的學期。");return;}
  const source=previousCertificationTerm(target);
  if(!source){alert("目前沒有可複製的上一學期名單。");return;}
  const sourceRows=Array.isArray(certificationRosterData[source])?certificationRosterData[source]:[];
  if(!sourceRows.length){alert("上一學期名單是空的。");return;}
  const targetRows=Array.isArray(certificationRosterData[target])?certificationRosterData[target]:[];
  if(targetRows.length&&!confirm(`${target} 已經有 ${targetRows.length} 位學生。\n要把 ${source} 的名單合併進來嗎？\n現有學生不會被刪除。`))return;
  if(!targetRows.length&&!confirm(`要把 ${source} 的 ${sourceRows.length} 位學生複製到 ${target} 嗎？\n上一學期資料不會被修改。`))return;
  const map=new Map(targetRows.map(p=>[rosterKey(p),p]));
  sourceRows.forEach(p=>map.set(rosterKey(p),{...p}));
  certificationRosterData[target]=[...map.values()];
  await setDoc(doc(db,"settings","certificationRoster"),{terms:certificationRosterData,updatedAt:serverTimestamp()},{merge:true});
  setVal("certificationNewTerm","");
  syncCertificationTermControls(target);
  setVal("certificationTerm",target);
  setVal("certificationQueryTerm",target);
  $("certificationNewTermWrap")?.classList.add("hidden");
  renderCertificationRoster(target);
  await writeAudit("複製名單","認證時數",target,`從 ${source} 複製，共 ${certificationRosterData[target].length} 人`);
}
async function deleteCertificationTerm(){
  const term=val("certificationTerm").trim();
  if(!term||term==="__new__"){alert("請先選擇要刪除的既有學期。");return;}
  const rows=Array.isArray(certificationRosterData[term])?certificationRosterData[term]:[];
  if(!Object.prototype.hasOwnProperty.call(certificationRosterData,term)){
    alert("這個學期沒有認證名單資料。");return;
  }
  const ok=confirm(`確定刪除「${term}」的認證學生名單嗎？\n\n目前共有 ${rows.length} 位學生。\n此操作只刪除認證名單，不會刪除活動、報名、回饋或原始活動資料。`);
  if(!ok)return;
  delete certificationRosterData[term];
  await setDoc(doc(db,"settings","certificationRoster"),{terms:certificationRosterData,updatedAt:serverTimestamp()},{merge:true});
  if(val("certificationQueryTerm")===term)setVal("certificationQueryTerm","");
  setVal("certificationTerm","");
  setVal("certificationNewTerm","");
  latestCertificationRows=[];
  syncCertificationTermControls();
  $("certificationRosterList").innerHTML='<div class="empty">請選擇學期。</div>';
  $("certificationQueryResult").innerHTML='<div class="empty">請先選擇類別與學期。</div>';
  await writeAudit("刪除學期","認證時數",term,`刪除認證名單，共 ${rows.length} 人；未刪除任何活動或報名資料`);
}
function isExcluded(term,category,person,activityId){
  const key=rosterKey(person);
  return certificationExclusions.some(x=>x.term===term&&x.category===category&&x.personKey===key&&x.activityId===activityId);
}
async function runCertificationQuery(){
  const selected=val("certificationQuerySelect"); const term=val("certificationQueryTerm").trim(); const out=$("certificationQueryResult");
  if(!selected||!term){if(out)out.innerHTML='<div class="empty">請先選擇類別與學期。</div>';return;}
  const roster=Array.isArray(certificationRosterData[term])?certificationRosterData[term]:[];
  if(!roster.length){if(out)out.innerHTML='<div class="empty">這個學期尚未建立認證學生名單。</div>';return;}
  if(out)out.innerHTML='<div class="empty">查詢中…</div>';
  const chosen=activities.filter(a=>activityCertificationTags(a).includes(selected) && `${a.academicYear||""}-${a.semester||""}`===term);
  const results=[];
  for(const person of roster){
    const attended=[];
    for(const a of chosen){
      const snap=await getDocs(collection(db,"activities",a.id,"registrations"));
      const match=snap.docs.find(d=>{const r=d.data(); const sid=String(r.studentId||"").trim().toUpperCase(); const name=String(r.name||"").trim(); return person.studentId?sid===String(person.studentId).trim().toUpperCase():name===String(person.name).trim();});
      if(match && !isExcluded(term,selected,person,a.id)) attended.push({activityId:a.id,title:a.title||"未命名活動",date:activityDateText(a),registrationId:match.id});
    }
    results.push({...person,activities:attended});
  }
  latestCertificationRows=results.map(r=>({term,category:selected,...r}));
  if(out)out.innerHTML=results.map((r,i)=>`<details class="cert-person" ${i===0?"open":""}><summary><strong>${esc(r.name)}－${esc(term)}參加場次共 ${r.activities.length} 場</strong>${r.studentId?`<span>${esc(r.studentId)}</span>`:""}</summary><div class="cert-activities">${r.activities.length?r.activities.map(a=>`<div class="cert-activity-row"><span>${esc(a.date)}　${esc(a.title)}</span><button type="button" class="ghost-btn danger-btn" data-exclude-cert-activity="1" data-term="${esc(term)}" data-category="${esc(selected)}" data-name="${esc(r.name)}" data-student-id="${esc(r.studentId||"")}" data-activity-id="${esc(a.activityId)}" data-activity-title="${esc(a.title)}">刪除此場次</button></div>`).join(""):'<div class="empty">目前沒有認證場次。</div>'}</div></details>`).join("");
}
async function excludeCertificationActivity(btn){
  const person={name:btn.dataset.name||"",studentId:btn.dataset.studentId||""};
  const item={term:btn.dataset.term,category:btn.dataset.category,personKey:rosterKey(person),personName:person.name,studentId:person.studentId,activityId:btn.dataset.activityId,activityTitle:btn.dataset.activityTitle,removedBy:actorDisplayName(),removedAt:new Date().toISOString()};
  if(!confirm(`確定將「${item.activityTitle}」從 ${person.name} 的認證場次中移除？\n原始報名資料仍會保留。`))return;
  if(!certificationExclusions.some(x=>x.term===item.term&&x.category===item.category&&x.personKey===item.personKey&&x.activityId===item.activityId)) certificationExclusions.push(item);
  await setDoc(doc(db,"settings","certificationAttendance"),{exclusions:certificationExclusions,updatedAt:serverTimestamp()},{merge:true});
  await writeAudit("排除場次","認證時數",person.name,`${item.term}／${item.category}／${item.activityTitle}`);
  await runCertificationQuery();
}
function downloadCertificationExcel(){
  if(!latestCertificationRows.length){alert("請先執行查詢。");return;}
  const rows=[];
  latestCertificationRows.forEach(r=>{
    if(r.activities.length) r.activities.forEach(a=>rows.push(`<tr><td>${esc(r.name)}</td><td>${esc(r.studentId||"")}</td><td>${esc(r.term)}</td><td>${esc(r.category)}</td><td>${r.activities.length}</td><td>${esc(a.date)}</td><td>${esc(a.title)}</td></tr>`));
    else rows.push(`<tr><td>${esc(r.name)}</td><td>${esc(r.studentId||"")}</td><td>${esc(r.term)}</td><td>${esc(r.category)}</td><td>0</td><td></td><td></td></tr>`);
  });
  const html=`<html><head><meta charset="utf-8"></head><body><table border="1"><tr><th>姓名</th><th>學號／職員編號</th><th>學期</th><th>認證類別</th><th>參加總場次</th><th>活動日期</th><th>活動名稱</th></tr>${rows.join("")}</table></body></html>`;
  downloadFile(`認證時數_${latestCertificationRows[0].term}_${latestCertificationRows[0].category}.xls`,html,"application/vnd.ms-excel;charset=utf-8");
}

function activityDateText(a){
  const start=String(a?.date||"");
  return a?.dateMode==="multi"&&a?.endDate?`${start}～${a.endDate}`:start;
}
function activityDateWithWeekday(a){
  const start=String(a?.date||"");
  const startWeek=weekdayText(start);
  const startText=`${start}${startWeek?`（${startWeek}）`:""}`;
  if(a?.dateMode!=="multi"||!a?.endDate)return startText;
  const endWeek=weekdayText(a.endDate);
  return `${startText}～${a.endDate}${endWeek?`（${endWeek}）`:""}`;
}
function activityRocDateWithWeekday(a){
  const start=String(a?.date||"");
  const startWeek=weekdayText(start);
  const startText=`${rocDateText(start)}${startWeek?`（${startWeek}）`:""}`;
  if(a?.dateMode!=="multi"||!a?.endDate)return startText;
  const endWeek=weekdayText(a.endDate);
  return `${startText}～${rocDateText(a.endDate)}${endWeek?`（${endWeek}）`:""}`;
}
function toggleDateMode(){
  const multi=checked("dateModeMulti");
  $("endDateWrap")?.classList.toggle("hidden",!multi);
  setText("startDateLabel",multi?"開始日期":"活動日期");
  const end=$("endDate");
  if(end)end.required=multi;
}
function formatDateTime(v){ return String(v || "").replace("T"," "); }
function round(n){ return Math.round(n*10)/10; }
function effectiveActivityStatus(a, now=Date.now()){
  const status=a.status||"open";
  if(status!=="open")return status;
  const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||""))&&Number.isFinite(Date.parse(d+"T00:00:00+08:00"));
  const endTime=String(a.activityTime||a.plannedTime||a.time||"").match(/(\d{1,2}:\d{2})\s*$/)?.[1];
  const rows=a.multiSessionEnabled&&Array.isArray(a.sessions)&&a.sessions.some(s=>validDate(s.date))
    ? a.sessions.filter(s=>validDate(s.date)).map(s=>({date:s.date,time:s.endTime}))
    : [{date:a.dateMode==="multi"&&validDate(a.endDate)&&a.endDate>=a.date?a.endDate:a.date,time:endTime}];
  const ends=rows.filter(r=>validDate(r.date)).map(r=>{
    const time=/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(r.time||""))?r.time.padStart(5,"0")+":00":"23:59:59.999";
    return Date.parse(r.date+"T"+time+"+08:00");
  });
  return ends.length&&now>Math.max(...ends)?"closed":status;
}

function statusText(s){ return {open:"報名中",feedback:"回饋中",closed:"已結束",draft:"草稿"}[s] || "活動"; }
function tagColorClass(tag){
  const classes = ["tag-blue","tag-green","tag-yellow","tag-purple","tag-rose","tag-orange"];
  let sum = 0;
  String(tag || "").split("").forEach(ch => sum += ch.charCodeAt(0));
  return classes[sum % classes.length];
}

function tagHtml(tags){
  const uniqueTags = [...new Set((tags || []).filter(Boolean))];
  if(!uniqueTags.length) return "";
  return `<div class="tag-row">${uniqueTags.map(t => `<span class="tag ${tagColorClass(t)}">${esc(t)}</span>`).join("")}</div>`;
}

function esc(str){ return String(str || "").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m])); }


function selectedStatItems(){
  return [...document.querySelectorAll(".stat-item:checked")].map(el => el.value);
}

function activityInStatRange(a, mode, year, start, end){
  if(mode === "year"){
    return String(a.academicYear || "") === String(year || "").trim();
  }
  const d = String(a.date || "");
  if(start && d < start) return false;
  if(end && d > end) return false;
  return true;
}

async function collectActivityDetails(activityList){
  const details = [];
  for(const a of activityList){
    const regsSnap = await getDocs(collection(db, "activities", a.id, "registrations"));
    const fbsSnap = await getDocs(collection(db, "activities", a.id, "feedbacks"));
    details.push({
      activity: a,
      registrations: regsSnap.docs.map(d => ({docId:d.id, ...d.data()})),
      feedbacks: fbsSnap.docs.map(d => ({docId:d.id, ...d.data()}))
    });
  }
  return details;
}

function countBy(rows, getter){
  const out = {};
  rows.forEach(r => {
    const key = getter(r) || "未填";
    out[key] = (out[key] || 0) + 1;
  });
  return out;
}

function statTable(title, obj){
  const entries = Object.entries(obj).sort((a,b)=>b[1]-a[1]);
  if(!entries.length) return `<section class="stat-section"><h3>${esc(title)}</h3><div class="empty">沒有資料</div></section>`;
  const total = entries.reduce((s,[,v])=>s+v,0) || 1;
  return `<section class="stat-section"><h3>${esc(title)}</h3><table class="data-table"><thead><tr><th>項目</th><th>數量</th><th>比例</th></tr></thead><tbody>
    ${entries.map(([k,v])=>`<tr><td>${esc(k)}</td><td>${v}</td><td>${Math.round(v/total*1000)/10}%</td></tr>`).join("")}
  </tbody></table></section>`;
}

async function runStatistics(){
  const mode = val("statMode");
  const year = val("statYear");
  const start = val("statStart");
  const end = val("statEnd");
  const items = selectedStatItems();
  const includeDraft = checked("includeDraftStats");
  const includeClosed = checked("includeClosedStats");
  const includeEmpty = checked("includeEmptyStats");

  if(mode === "year" && !year){
    alert("請輸入學年度，例如：115");
    return;
  }
  if(mode === "range" && !start && !end){
    alert("請至少選擇開始日期或結束日期。");
    return;
  }

  setHtml("statsResult", '<div class="empty">統計中...</div>');

  let picked = activities.filter(a => activityInStatRange(a, mode, year, start, end));
  if(!includeDraft) picked = picked.filter(a => a.published !== false);
  if(!includeClosed) picked = picked.filter(a => effectiveActivityStatus(a) !== "closed");
  if(!includeEmpty) picked = picked.filter(a => Number(a.registeredCount || 0) > 0);

  const details = await collectActivityDetails(picked);
  const allRegs = details.flatMap(d => d.registrations.map(r => ({...r, activity:d.activity})));
  const allFbs = details.flatMap(d => d.feedbacks.map(r => ({...r, activity:d.activity})));

  const totalActivities = details.length;
  const totalRegs = allRegs.length;
  const uniquePeople = new Set(allRegs.map(r => r.studentId || r.docId || r.name).filter(Boolean)).size;
  const totalFeedbacks = allFbs.length;

  latestStatsRows = [
    ["統計範圍", mode === "year" ? `學年度 ${year}` : `${start || "不限"} 至 ${end || "不限"}`],
    ["活動數", totalActivities],
    ["報名人次", totalRegs],
    ["不重複人數", uniquePeople],
    ["回饋份數", totalFeedbacks]
  ];

  let html = `<div class="stats summary-cards">
    <div class="stat-card"><span>活動數</span><strong>${totalActivities}</strong></div>
    <div class="stat-card"><span>報名人次</span><strong>${totalRegs}</strong></div>
    <div class="stat-card"><span>不重複人數</span><strong>${uniquePeople}</strong></div>
    <div class="stat-card"><span>回饋份數</span><strong>${totalFeedbacks}</strong></div>
  </div>`;

  if(items.includes("activityList")){
    html += `<section class="stat-section"><h3>活動清單</h3><table class="data-table"><thead><tr><th>學年度</th><th>學期</th><th>日期</th><th>活動</th><th>標籤</th><th>報名</th><th>回饋</th></tr></thead><tbody>
      ${details.map(d => `<tr><td>${esc(d.activity.academicYear || "")}</td><td>${esc(d.activity.semester || "")}</td><td>${esc(d.activity.date || "")}</td><td>${esc(d.activity.title || "")}</td><td>${esc((d.activity.tags || []).join("、"))}</td><td>${d.registrations.length}</td><td>${d.feedbacks.length}</td></tr>`).join("")}
    </tbody></table></section>`;
    latestStatsRows.push(["活動清單"]);
    details.forEach(d => latestStatsRows.push([d.activity.academicYear||"", d.activity.semester||"", d.activity.date||"", d.activity.title||"", (d.activity.tags||[]).join("、"), d.registrations.length, d.feedbacks.length]));
  }

  if(items.includes("sex")){
    const data = countBy(allRegs, r => r.biologicalSex);
    html += statTable("生理性別統計", data);
    latestStatsRows.push(["生理性別統計"], ...Object.entries(data));
  }

  if(items.includes("unit")){
    const data = countBy(allRegs, r => r.department);
    html += statTable("單位／班級統計", data);
    latestStatsRows.push(["單位／班級統計"], ...Object.entries(data));
  }

  if(items.includes("tags")){
    const tagRows = [];
    details.forEach(d => (d.activity.tags || ["未標籤"]).forEach(t => tagRows.push(t || "未標籤")));
    const data = countBy(tagRows, x => x);
    html += statTable("活動標籤統計", data);
    latestStatsRows.push(["活動標籤統計"], ...Object.entries(data));
  }

  if(items.includes("meal")){
    const data = countBy(allRegs, r => r.meal);
    html += statTable("餐點統計", data);
    latestStatsRows.push(["餐點統計"], ...Object.entries(data));
  }

  if(items.includes("custom")){
    const customCounts = {};
    allRegs.forEach(r => {
      Object.entries(r.customAnswers || {}).forEach(([q,a]) => {
        if(!customCounts[q]) customCounts[q] = {};
        const key = a || "未填";
        customCounts[q][key] = (customCounts[q][key] || 0) + 1;
      });
    });
    Object.entries(customCounts).forEach(([q,obj]) => {
      html += statTable(`自訂題：${q}`, obj);
      latestStatsRows.push([`自訂題：${q}`], ...Object.entries(obj));
    });
  }

  if(items.includes("feedback")){
    const scoreMap = {"非常滿意":5,"滿意":4,"普通":3,"不滿意":2,"非常不滿意":1};
    const ratingAgg = {};
    allFbs.forEach(r => {
      Object.entries(r.ratings || {}).forEach(([q,a]) => {
        if(!ratingAgg[q]) ratingAgg[q] = {sum:0,count:0,dist:{}};
        ratingAgg[q].sum += scoreMap[a] || 0;
        ratingAgg[q].count += scoreMap[a] ? 1 : 0;
        ratingAgg[q].dist[a || "未填"] = (ratingAgg[q].dist[a || "未填"] || 0) + 1;
      });
    });
    Object.entries(ratingAgg).forEach(([q,info]) => {
      const avg = info.count ? Math.round(info.sum/info.count*100)/100 : 0;
      html += `<section class="stat-section"><h3>回饋滿意度：${esc(q)} <span class="quick-count">平均 ${avg}</span></h3></section>`;
      html += statTable(q, info.dist);
      latestStatsRows.push([`回饋滿意度：${q}`, `平均 ${avg}`], ...Object.entries(info.dist));
    });
  }

  if(items.includes("overview") && totalActivities === 0){
    html += '<div class="empty">此範圍內沒有活動。</div>';
  }

  setHtml("statsResult", html);
}

function downloadStatsCsv(){
  if(!latestStatsRows.length){
    alert("請先產生統計。");
    return;
  }
  downloadCsv("活動統計.csv", latestStatsRows);
}



async function githubGetRepoUsage(){
  const data = await uploadServiceRequest("/stats");
  return data.usage;
}

function collectFilesFromActivities(){
  const rows = [];
  activities.forEach(a => {
    (a.attachments || []).forEach((f,i) => rows.push({
      activityId:a.id, activityTitle:a.title, source:"attachments", index:i,
      name:f.name || `附件${i+1}`, url:f.url || "", path:f.path || githubPathFromUrl(f.url || ""), type:f.type || "", size:f.size || 0
    }));
    (a.registerFields || []).forEach((field,fi) => {
      (field.imageOptions || []).forEach((o,oi) => {
        if(o.imageUrl) rows.push({
          activityId:a.id, activityTitle:a.title, source:"registerImage", fieldIndex:fi, optionIndex:oi,
          name:`${field.label || "圖片選項"}-${o.label || oi+1}`, url:o.imageUrl, path:o.imagePath || githubPathFromUrl(o.imageUrl), type:"image", size:o.imageSize || 0
        });
      });
    });
    (a.mealOptions || []).forEach((o,i) => {
      const item = typeof o === "string" ? {label:o} : o;
      if(item.imageUrl) rows.push({
        activityId:a.id, activityTitle:a.title, source:"mealImage", index:i,
        name:`餐點-${item.label || i+1}`, url:item.imageUrl, path:item.imagePath || githubPathFromUrl(item.imageUrl), type:"image", size:item.imageSize || 0
      });
    });
  });
  return rows;
}


async function refreshFiles(){
  latestFileRows = collectFilesFromActivities();
  setText("fileCount", latestFileRows.length);
  setText("fileSize", "估算中...");
  setHtml("fileList", '<div class="empty">整理檔案中...</div>');

  try{
    const usage = await githubGetRepoUsage();
    setText("fileSize", `${formatBytes(usage.usedBytes)} / 1GB（剩餘約 ${formatBytes(usage.remainingBytes)}，${usage.percent}%）`);
  }catch(err){
    console.warn("GitHub repo usage failed", err);
    setText("fileSize", `無法讀取 GitHub 容量：${err.message || "請確認 Token"}`);
  }

  for(const f of latestFileRows){
    f.path = f.path || githubPathFromUrl(f.url || "");
    if(f.size) continue;
    if(f.path){
      try{
        const info = await githubGetFileInfo(f.path);
        f.size = info.size || 0;
        f.sha = info.sha || "";
      }catch(err){
        console.warn("檔案大小讀取失敗", f.path, err);
        f.error = err.message || "無法讀取";
      }
    }else{
      f.error = "缺少檔案路徑";
    }
  }

  renderFileList();
}


function renderFileList(){
  const html = latestFileRows.length ? `<table class="data-table"><thead><tr><th>活動</th><th>來源</th><th>檔名</th><th>容量</th><th>路徑</th><th>連結</th><th>操作</th></tr></thead><tbody>
    ${latestFileRows.map((f,i)=>`<tr>
      <td>${esc(f.activityTitle)}</td>
      <td>${esc(fileSourceName(f.source))}</td>
      <td>${esc(f.name)}</td>
      <td>${f.size ? esc(formatBytes(f.size)) : esc(f.error || "—")}</td>
      <td class="small-path">${esc(f.path || "無路徑")}</td>
      <td>${f.url ? `<a href="${esc(f.url)}" target="_blank">開啟</a>` : "—"}</td>
      <td><button class="ghost-btn danger-btn" data-delete-file="${i}">刪除</button></td>
    </tr>`).join("")}
  </tbody></table>` : '<div class="empty">目前沒有附件或圖片。</div>';
  setHtml("fileList", html);
}


function fileSourceName(source){
  return {attachments:"活動附件",registerImage:"報名圖片選項",mealImage:"餐點圖片"}[source] || source;
}

function formatBytes(bytes){
  if(!bytes) return "0 B";
  const units = ["B","KB","MB","GB"];
  let n = bytes, u = 0;
  while(n >= 1024 && u < units.length-1){ n/=1024; u++; }
  return `${Math.round(n*10)/10} ${units[u]}`;
}

async function deleteManagedFile(index){
  const f = latestFileRows[index];
  if(!f) return;
  const a = activities.find(x => x.id === f.activityId);
  if(!a) return alert("找不到活動資料。");

  const path = f.path || githubPathFromUrl(f.url || "");
  const deleteGithub = !!path;
  const msg = deleteGithub
    ? `確定刪除「${f.name}」？\n會移除系統連結，並透過共用服務刪除實體檔案。`
    : `確定刪除「${f.name}」？\n目前缺少檔案路徑，只會移除系統連結。`;
  if(!confirm(msg)) return;

  let githubDeleted = false;
  let githubError = "";
  if(deleteGithub){
    try{
      await githubDeleteFile(path, f.name);
      githubDeleted = true;
    }catch(err){
      console.error(err);
      githubError = err.message || "GitHub 刪除失敗";
      const goOn = confirm(`GitHub 實體檔案刪除失敗：${githubError}\n\n是否仍要移除系統中的檔案連結？`);
      if(!goOn) return;
    }
  }

  if(f.source === "attachments"){
    const arr = [...(a.attachments || [])];
    arr.splice(f.index,1);
    await updateDoc(doc(db,"activities",a.id), {attachments: arr});
  }else if(f.source === "registerImage"){
    const fields = [...(a.registerFields || [])];
    const opts = [...(fields[f.fieldIndex].imageOptions || [])];
    opts[f.optionIndex] = {...opts[f.optionIndex], imageUrl:"", imageName:"", imagePath:"", imageSize:0};
    fields[f.fieldIndex] = {...fields[f.fieldIndex], imageOptions: opts};
    await updateDoc(doc(db,"activities",a.id), {registerFields: fields});
  }else if(f.source === "mealImage"){
    const meals = [...(a.mealOptions || [])].map(o => typeof o === "string" ? {label:o, imageUrl:""} : {...o});
    meals[f.index] = {...meals[f.index], imageUrl:"", imageName:"", imagePath:"", imageSize:0};
    await updateDoc(doc(db,"activities",a.id), {mealOptions: meals});
  }

  alert(githubDeleted ? "已刪除 GitHub 實體檔案，並移除系統連結。" : "已移除系統連結。");
  setTimeout(refreshFiles, 500);
}


function bindClick(id, handler){
  const el = $(id);
  if(el) el.addEventListener("click", handler);
}

function loginStatus(message){ setText("loginStatus",message); }
function showLogin(){
  $("loginView")?.classList.remove("hidden");
  $("appView")?.classList.add("hidden");
}
function withLoginTimeout(operation){
  let timer;
  return Promise.race([operation,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Object.assign(new Error("登入檢查逾時，請按登入重新檢查。"),{code:"login/timeout"})),20000);
  })]).finally(()=>clearTimeout(timer));
}
let loginAttempt=0;
async function openAdmin(user){
  const attempt=++loginAttempt;
  showLogin();
  if(unsubscribe){unsubscribe();unsubscribe=null;}
  activities=[];
  if(!user){currentUser=null;loginStatus("請使用授權 Google 帳號登入後台。");return;}
  currentUser=user;
  let stage="讀取活動後台授權";
  const isCurrent=()=>attempt===loginAttempt && auth.currentUser?.uid===user.uid;
  loginStatus("正在檢查活動後台權限…");
  try{
    await withLoginTimeout(loadAdmins());
    if(!isCurrent())return;
    if(!isAdmin(user.email)){
      loginStatus("此帳號尚未取得活動後台權限。請管理員在行政平台確認帳號已啟用、勾選活動系統，再按「同步活動權限」。完成後按登入重新檢查；也可切換帳號。");
      return;
    }
    stage="讀取活動標籤";
    await withLoginTimeout(loadTags());
    if(!isCurrent())return;
    stage="讀取認證設定";
    await withLoginTimeout(loadCertificationSettings());
    if(!isCurrent())return;
    $("loginView")?.classList.add("hidden");
    $("appView")?.classList.remove("hidden");
    setText("userInfo",user.email);
    resetForm();listenActivities();
  }catch(err){
    if(!isCurrent())return;
    console.error("Activity admin login failed",stage,err);
    showLogin();
    const code=String(err.code||"unknown");
    loginStatus(`${stage}失敗（${code}）。${code.includes("permission-denied")?"請管理員重新同步活動權限；若已同步仍失敗，請提供此訊息以檢查活動系統規則。":"請按登入重試，或切換帳號。"}`);
  }
}
bindClick("loginBtn", async (e) => {
  e.preventDefault();
  // Already signed in does not mean the backend has finished loading. Always retry it.
  if(auth.currentUser){await openAdmin(auth.currentUser);return;}
  loginStatus("正在開啟 Google 登入視窗…");
  try { await signInWithPopup(auth, provider); }
  catch(err){ console.error(err); loginStatus("Google 登入失敗（"+String(err.code||"unknown")+"）。請允許登入彈出視窗後重試，或切換帳號。"); }
});
bindClick("switchAccountBtn", async () => {
  try{await signOut(auth);provider.setCustomParameters({prompt:"select_account"});loginStatus("已登出，請按登入選擇正確帳號。");}
  catch(err){loginStatus("登出失敗（"+String(err.code||"unknown")+"），請重新整理後再試。");}
});

bindClick("logoutBtn", () => signOut(auth));
bindClick("addTagBtn", async e=>{e.preventDefault(); const tag=val("tagInput").trim(); if(!tag) return; if(!systemTags.includes(tag)) systemTags.push(tag); setVal("tagInput",""); await saveTags();});
bindClick("addCertificationTagBtn", async e=>{e.preventDefault(); const tag=val("certificationTagInput").trim(); if(!tag)return; if(!certificationTags.includes(tag))certificationTags.push(tag); setVal("certificationTagInput",""); await saveTags();});
bindClick("runCertificationQueryBtn", async e=>{e.preventDefault(); await runCertificationQuery();});
bindClick("saveCertificationRosterBtn", async e=>{e.preventDefault(); await saveCertificationRoster();});
bindClick("loadCertificationRosterBtn", e=>{e.preventDefault(); loadCertificationRoster();});
bindClick("copyPreviousCertificationRosterBtn", async e=>{e.preventDefault(); await copyPreviousCertificationRoster();});
bindClick("deleteCertificationTermBtn", async e=>{e.preventDefault(); await deleteCertificationTerm();});
bindClick("downloadCertificationExcelBtn", e=>{e.preventDefault(); downloadCertificationExcel();});
$("certificationTerm")?.addEventListener("change",()=>{
  const value=val("certificationTerm");
  $("certificationNewTermWrap")?.classList.toggle("hidden",value!=="__new__");
  if(value&&value!=="__new__"){
    setVal("certificationQueryTerm",value);
    renderCertificationRoster(value);
  }else if(value==="__new__"){
    $("certificationRosterList").innerHTML='<div class="empty">輸入新學期後，可新增學生或複製上一學期名單。</div>';
    $("certificationNewTerm")?.focus();
  }
});
$("certificationQueryTerm")?.addEventListener("change",()=>{latestCertificationRows=[];});
$("certificationNewTerm")?.addEventListener("input",()=>{
  const t=val("certificationNewTerm").trim();
  if(t)$("certificationRosterList").innerHTML=`<div class="empty">新學期 ${esc(t)} 尚未儲存名單。</div>`;
});
bindClick("studentLookupBtn", e=>{e.preventDefault(); lookupStudentActivities();});
bindClick("runStatsBtn", e=>{e.preventDefault(); runStatistics();});
bindClick("downloadStatsCsvBtn", e=>{e.preventDefault(); downloadStatsCsv();});
bindClick("refreshFilesBtn", e=>{e.preventDefault(); refreshFiles();});
bindClick("newActivityBtn", (e) => { e.preventDefault(); showView("activities"); resetForm(); });
bindClick("resetBtn", (e) => { e.preventDefault(); resetForm(); });
bindClick("addMealOptionBtn", e => { e.preventDefault(); mealOptions.push(""); renderMealOptions(); });
bindClick("addRegisterFieldBtn", (e) => { e.preventDefault(); regFields.push({label:"新題目", type:"text", required:false, options:[]}); renderRegFields(); });
bindClick("addFeedbackQuestionBtn", (e) => { e.preventDefault(); fbQuestions.push(""); renderFbQuestions(); });
$("dateModeSingle")?.addEventListener("change", toggleDateMode);
$("dateModeMulti")?.addEventListener("change", toggleDateMode);
$("feedbackEssayDefault")?.addEventListener("change", toggleFeedbackEssayQuestion);
$("feedbackEssayCustom")?.addEventListener("change", toggleFeedbackEssayQuestion);
bindClick("addSessionBtn", e=>{
  e.preventDefault();
  if(!checked("multiSessionEnabled")){
    setChecked("multiSessionEnabled",true);
    singleLocationBackup=val("location").trim();
  }
  setVal("location",MULTI_SESSION_LOCATION_TEXT);
  sessions.push({id:`session_${Date.now()}_${sessions.length}`,date:val("date"),startTime:"",endTime:"",location:""});
  renderSessions();
});
$("multiSessionEnabled")?.addEventListener("change",()=>{
  if(checked("multiSessionEnabled")){
    const current=val("location").trim();
    if(current&&current!==MULTI_SESSION_LOCATION_TEXT)singleLocationBackup=current;
    setVal("location",MULTI_SESSION_LOCATION_TEXT);
  }else if(val("location").trim()===MULTI_SESSION_LOCATION_TEXT){
    setVal("location",singleLocationBackup);
  }
});
bindClick("deleteSessionsBtn",e=>{
  e.preventDefault();
  if(sessions.length&&!confirm("確定刪除全部多場次設定？"))return;
  sessions=[];
  setChecked("multiSessionEnabled",false);
  if(val("location").trim()===MULTI_SESSION_LOCATION_TEXT)setVal("location",singleLocationBackup);
  renderSessions();
});
bindClick("addFeedbackTextQuestionBtn", (e) => { e.preventDefault(); feedbackTextQuestions.push({label:"", type:"textarea", required:false}); renderFeedbackTextQuestions(); });
bindClick("uploadAttachmentBtn", e => { e.preventDefault(); uploadAttachment(); });
bindClick("addAttachmentBtn", (e) => { e.preventDefault(); attachments.push({name:"附件", url:""}); renderAttachments(); });

const activityForm = $("activityForm");
if(activityForm) activityForm.addEventListener("submit", saveActivity);

document.addEventListener("click", async (e) => {
  if(e.target.closest("[data-modal-close]") || (e.target.id === "modal" && !$("modalContent")?.querySelector("[data-registration-list]"))){
    closeModal();
    return;
  }

  const nav = e.target.closest(".nav-item");
  if(nav) return showView(nav.dataset.view);

  const edit = e.target.closest("[data-edit]");
  if(edit) return editActivity(edit.dataset.edit);

  const del = e.target.closest("[data-delete]");
  if(del) return deleteActivity(del.dataset.delete);

  const copy = e.target.closest("[data-copy]");
  if(copy) return copyLink(copy.dataset.copy);

  const qrp = e.target.closest("[data-qrprint]");
  if(qrp) return downloadQrA4(qrp.dataset.qrprint, qrp.dataset.title || "QR Code");

  const qr = e.target.closest("[data-qr]");
  if(qr) return downloadQr(qr.dataset.qr, qr.dataset.name || "qr");

  const openLinks = e.target.closest("[data-open-links]");
  if(openLinks) return openActivityLinks(openLinks.dataset.openLinks);

  const notes = e.target.closest("[data-registration-notes]");
  if(notes){ showRegistrationNotes(notes.dataset.registrationNotes).catch(err=>alert("備註名單無法開啟："+err.message)); return; }
  const viewRegs = e.target.closest("[data-view-regs]");
  if(viewRegs) return viewRegistrations(viewRegs.dataset.viewRegs);

  const viewFbs = e.target.closest("[data-view-fbs]");
  if(viewFbs) return viewFeedbacks(viewFbs.dataset.viewFbs);

  const regs = e.target.closest("[data-export-regs]");
  if(regs) return exportRegistrations(regs.dataset.exportRegs);

  const details=e.target.closest("[data-export-registration-details]");
  if(details)return exportRegistrationDetails(details.dataset.exportRegistrationDetails);

  const insurance = e.target.closest("[data-export-insurance]");
  if(insurance) return exportInsuranceList(insurance.dataset.exportInsurance);

  const fbs = e.target.closest("[data-export-fbs]");
  if(fbs) return exportFeedbacks(fbs.dataset.exportFbs);

  const word = e.target.closest("[data-export-word]");
  if(word) return exportFeedbackWord(word.dataset.exportWord);

  const copyAct = e.target.closest("[data-copy-activity]");
  if(copyAct) return copyActivity(copyAct.dataset.copyActivity);

  const editReg = e.target.closest("[data-edit-reg]");
  if(editReg) return editRegistration(editReg.dataset.editReg, editReg.dataset.student);

  const editFb = e.target.closest("[data-edit-fb]");
  if(editFb) return editFeedback(editFb.dataset.editFb, editFb.dataset.student);

  const delReg = e.target.closest("[data-delete-reg]");
  if(delReg) return deleteRegistration(delReg.dataset.deleteReg, delReg.dataset.student);

  const delFb = e.target.closest("[data-delete-fb]");
  if(delFb) return deleteFeedback(delFb.dataset.deleteFb, delFb.dataset.student);

  const delFile = e.target.closest("[data-delete-file]");
  if(delFile) return deleteManagedFile(Number(delFile.dataset.deleteFile));

  const removeRoster=e.target.closest("[data-remove-roster]");
  if(removeRoster){ const term=removeRoster.dataset.term; const i=Number(removeRoster.dataset.removeRoster); const rows=[...(certificationRosterData[term]||[])]; const removed=rows.splice(i,1)[0]; certificationRosterData[term]=rows; await setDoc(doc(db,"settings","certificationRoster"),{terms:certificationRosterData,updatedAt:serverTimestamp()},{merge:true}); renderCertificationRoster(term); await writeAudit("刪除","認證名單",removed?.name||term,term); return; }
  const excludeBtn=e.target.closest("[data-exclude-cert-activity]");
  if(excludeBtn){ await excludeCertificationActivity(excludeBtn); return; }

  const remCertTag=e.target.closest("[data-remove-certification-tag]");
  if(remCertTag){ const t=remCertTag.dataset.removeCertificationTag; if(confirm(`刪除可認證類別「${t}」？既有活動資料不會自動移除。`)){certificationTags=certificationTags.filter(x=>x!==t); await saveTags();} return; }
  const remTag=e.target.closest("[data-remove-tag]");
  if(remTag){ systemTags=systemTags.filter(t=>t!==remTag.dataset.removeTag); await saveTags(); return; }

});

document.addEventListener("keydown", e => {
  if(e.key === "Escape") closeModal();
});

onAuthStateChanged(auth, user => { void openAdmin(user); }, err => {
  showLogin();loginStatus("登入狀態讀取失敗（"+String(err.code||"unknown")+"），請重新整理後再試。");
});

["dashboardSearch"].forEach(id=>$(id)?.addEventListener("input",renderDashboardList));
["dashboardTermFilter","dashboardTeacherFilter","dashboardStatusFilter"].forEach(id=>$(id)?.addEventListener("change",()=>{
  dashboardMineOnly=false;
  $("dashboardMineBtn")?.classList.remove("active-filter");
  renderDashboardList();
}));
$("dashboardMineBtn")?.addEventListener("click",()=>{
  dashboardMineOnly=!dashboardMineOnly;
  $("dashboardMineBtn")?.classList.toggle("active-filter",dashboardMineOnly);
  if(dashboardMineOnly&&$("dashboardTeacherFilter"))$("dashboardTeacherFilter").value="";
  renderDashboardList();
});

const studentLookupInputEl=$("studentLookupInput");
if(studentLookupInputEl) studentLookupInputEl.addEventListener("keydown", e=>{if(e.key==="Enter"){e.preventDefault(); lookupStudentActivities();}});
const activityTimeSameEl=$("activityTimeSame");
if(activityTimeSameEl) activityTimeSameEl.addEventListener("change",toggleActivityTimeSame);
["plannedStartTime","plannedEndTime"].forEach(id=>$(id)?.addEventListener("input",()=>{if(checked("activityTimeSame")) toggleActivityTimeSame();}));
const tagInputEl=$("tagInput");
if(tagInputEl) tagInputEl.addEventListener("keydown", e=>{if(e.key==="Enter"){e.preventDefault(); $("addTagBtn")?.click();}});

const CALENDAR_WORKER="https://must-activity-calendar.f00931-must.workers.dev";
let calendarSyncBusy=false;
function calendarQueueKey(){return "must-calendar-pending:"+String(currentUser?.email||"").toLowerCase();}
function calendarQueue(){try{return JSON.parse(localStorage.getItem(calendarQueueKey())||"{}");}catch{return {};}}
function saveCalendarQueue(q){try{localStorage.setItem(calendarQueueKey(),JSON.stringify(q));}catch{}}
async function syncActivityCalendar(id,action){
  const q=calendarQueue();q[id]={action,at:Date.now()};saveCalendarQueue(q);renderCalendarSyncPanel();
  try{
    const token=await auth.currentUser.getIdToken();
    const res=await fetch(CALENDAR_WORKER+"/api/activity/sync",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({activityId:id,action}),signal:AbortSignal.timeout(15000)});
    const d=await res.json();if(!res.ok||!d.ok)throw Error(d.error||"日曆同步失敗");
    const latest=calendarQueue();if(latest[id]?.at===q[id].at){delete latest[id];saveCalendarQueue(latest);}
    renderCalendarSyncPanel();return true;
  }catch(err){syncActivityCalendar.lastError=err.message;console.warn("calendar sync pending",id,err.message);const latest=calendarQueue();if(latest[id]?.at===q[id].at){latest[id].error=err.message;saveCalendarQueue(latest);}renderCalendarSyncPanel();return false;}
}
function renderCalendarSyncPanel(){
  const view=document.getElementById("view-activities");if(!view||!currentUser)return;
  const q=calendarQueue(),pending=Object.keys(q).filter(id=>q[id].error);
  let panel=document.getElementById("calendarSyncPanel");
  if(!pending.length){panel?.remove();return;}
  if(!panel){panel=document.createElement("section");panel.id="calendarSyncPanel";panel.className="panel";view.prepend(panel);}
  panel.innerHTML='<h3>日曆同步提醒</h3><p>有 '+pending.length+' 筆活動尚未完成日曆同步。</p><button type="button" class="ghost-btn" id="calendarRetry" '+(calendarSyncBusy?'disabled':'')+'>重試待同步</button>'+pending.map(id=>'<p class="hint">'+esc(activities.find(a=>a.id===id)?.title||"已刪除活動")+'：'+esc(q[id].error)+'</p>').join("");
  document.getElementById("calendarRetry").onclick=async()=>{if(calendarSyncBusy)return;calendarSyncBusy=true;try{for(const [id,item] of Object.entries(calendarQueue())){if(!await syncActivityCalendar(id,item.action)){alert("日曆同步失敗："+(syncActivityCalendar.lastError||"請稍後再試"));break;}}}finally{calendarSyncBusy=false;renderCalendarSyncPanel();}};
}

// A self-contained OOXML workbook: text IDs/dates stay text, with no linked .files directory.
async function buildInsuranceXlsx(title,rows){
  if(!window.JSZip)throw new Error("Excel 元件尚未載入，請重新整理後再試。");
  const xml=value=>String(value??"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[ch]));
  const zip=new window.JSZip();
  const header='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const cell=(ref,value,style=0)=>`<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  const records=rows.map((r,i)=>`<row r="${i+3}" ht="26" customHeight="1">${cell('A'+(i+3),i+1)}${cell('B'+(i+3),r.name||'')}${cell('C'+(i+3),r.nationalId||'')}${cell('D'+(i+3),r.birthDate||'')}</row>`).join('');
  zip.file('[Content_Types].xml',header+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
  zip.file('_rels/.rels',header+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml',header+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="保險名單" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">保險名單!$1:$2</definedName></definedNames></workbook>');
  zip.file('xl/_rels/workbook.xml.rels',header+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  zip.file('xl/styles.xml',header+'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="12"/><name val="Microsoft JhengHei"/></font><font><b/><sz val="14"/><name val="Microsoft JhengHei"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  zip.file('xl/worksheets/sheet1.xml',header+`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:D${rows.length+2}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="26"/><cols><col min="1" max="1" width="9" customWidth="1"/><col min="2" max="2" width="18" customWidth="1"/><col min="3" max="4" width="24" customWidth="1"/></cols><sheetData><row r="1" ht="36" customHeight="1">${cell('A1',title,1)}</row><row r="2" ht="28" customHeight="1">${['編號','姓名','身分證字號','出生年月日'].map((v,i)=>cell('ABCD'[i]+'2',v,1)).join('')}</row>${records}</sheetData><mergeCells count="1"><mergeCell ref="A1:D1"/></mergeCells><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>`);
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}

// Native WordprocessingML, with the existing sign-in sheet's dimensions and typography.
async function buildSignInDocx(activity,registrations,timeText){
  if(!window.JSZip)throw Error("Word 元件尚未載入，請重新整理後再試。");
  const zip=new window.JSZip(),head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const run=(text,size=24,bold=false)=>`<w:r><w:rPr><w:rFonts w:ascii="DFKai-SB" w:hAnsi="DFKai-SB" w:eastAsia="標楷體" w:cs="DFKai-SB"/>${bold?'<w:b/><w:bCs/>':''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>${String(text??'').split(/\r?\n/).map((line,i)=>(i?'<w:br/>':'')+`<w:t xml:space="preserve">${xml(line)}</w:t>`).join('')}</w:r>`;
  const paragraph=(text,size=24,bold=false,center=false,before=0,after=0)=>`<w:p><w:pPr><w:spacing w:before="${before}" w:after="${after}" w:line="324" w:lineRule="auto"/>${center?'<w:jc w:val="center"/>':''}</w:pPr>${run(text,size,bold)}</w:p>`;
  const widths=[550,1090,1050,1393,1304,550,1090,1050,1393,1304];
  const cell=(text,col,bold=false)=>`<w:tc><w:tcPr><w:tcW w:w="${widths[col]}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${paragraph(text,24,bold,col%5===0||col%5===4||bold)}</w:tc>`;
  const gender=g=>g==='男'?'■男 □女':g==='女'?'□男 ■女':'□男 □女';
  const block=(person,col,number)=>cell(number,col)+cell(person?.name||'',col+1)+cell('',col+2)+cell(person?.department||'',col+3)+cell(gender(person?.biologicalSex),col+4);
  const row=content=>`<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="522" w:hRule="atLeast"/></w:trPr>${content}</w:tr>`;
  let body=row(['編號','姓名','簽到欄','單位／班級','生理性別','編號','姓名','簽到欄','單位／班級','生理性別'].map((text,i)=>cell(text,i,true)).join(''));
  for(let i=0;i<Math.max(30,registrations.length);i+=2)body+=row(block(registrations[i],0,i+1)+block(registrations[i+1],5,i+2));
  const borders=['top','left','bottom','right','insideH','insideV'].map(edge=>`<w:${edge} w:val="single" w:sz="6" w:color="333333"/>`).join('');
  const table=`<w:tbl><w:tblPr><w:tblW w:w="10774" w:type="dxa"/><w:jc w:val="left"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w=>`<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${body}</w:tbl>`;
  const doc=paragraph(`${activity.academicYear||''} 學年度第 ${activity.semester||''} 學期 健康與諮商中心`,32,true,true)
    +paragraph(`資源教室「${activity.title||''}」活動簽到表`,40,true,true,80,200)
    +paragraph('時間：'+timeText,24,false,false,80,80)
    +paragraph('地點：'+(activity.location||''),24,false,false,80,240)+table;
  zip.file('[Content_Types].xml',head+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file('_rels/.rels',head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels',head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  zip.file('word/styles.xml',head+'<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="DFKai-SB" w:hAnsi="DFKai-SB" w:eastAsia="標楷體"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="324" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>');
  zip.file('word/document.xml',head+`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${doc}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}


let announcementGeneration=0;
async function renderStudentAnnouncement(){
 const textarea=$("studentAnnouncementText"),copy=$("copyStudentAnnouncementBtn");if(!textarea||!copy)return;
 if(!announcementActivitiesReady){setText("studentAnnouncementStatus","活動資料載入中，請稍候按重新產生。");copy.disabled=true;return}
 const generation=++announcementGeneration,previous=textarea.value;copy.disabled=true;setText("studentAnnouncementStatus","正在整理活動與檢查短連結…");
 let shortBase='';try{const response=await fetch('https://must-go.f00931-must.workers.dev/health',{signal:AbortSignal.timeout(2500),cache:'no-store'});const data=await response.json();if(response.ok&&data.ok&&data.service==='must-activity-shortlinks')shortBase='https://must-go.f00931-must.workers.dev'}catch{}
 if(generation!==announcementGeneration)return;
 if(textarea.value!==previous){copy.disabled=!textarea.value.trim();setText("studentAnnouncementStatus","已保留你編輯的公告；需要更新連結時請按重新產生。");return}
 const result=buildStudentAnnouncement(activities,siteConfig.baseUrl,Date.now(),{shortBase});textarea.value=result.text;copy.disabled=!result.rows.length;setText("studentAnnouncementStatus",result.rows.length?`目前共 ${result.rows.length} 個可報名活動，可修改文字後複製。`:"目前沒有可報名的活動。");
}
$("refreshStudentAnnouncementBtn")?.addEventListener("click",renderStudentAnnouncement);
$("copyStudentAnnouncementBtn")?.addEventListener("click",async()=>{
 const textarea=$("studentAnnouncementText");if(!textarea?.value.trim())return;
 try{await navigator.clipboard.writeText(textarea.value);setText("studentAnnouncementStatus","已複製，可貼到學生群組或公告。")}catch{textarea.focus();textarea.select();setText("studentAnnouncementStatus","瀏覽器未允許自動複製，文字已選取，請按 Ctrl＋C（手機可長按複製）。")}
});

// Refresh date-derived labels while the dashboard remains open; no database writes.
setInterval(()=>{if(announcementActivitiesReady){updateStats();renderLists();}},60000);

async function showRegistrationNotes(activityId){
  const activity=activities.find(a=>a.id===activityId);
  if(!activity)return;
  const ref=doc(db,"settings","certificationAttendance");
  const [registrations,settings]=await Promise.all([
    getDocs(collection(db,"activities",activityId,"registrations")),getDoc(ref)
  ]);
  const rows=registrations.docs.map(d=>({id:d.id,data:d.data()}));
  const saved=settings.data()?.registrationNotes?.[activityId]||{};
  const columns=new Map(Object.entries(saved).sort((a,b)=>(a[1].order||0)-(b[1].order||0)));
  const root=$("modalContent");
  root.innerHTML=`<button class="modal-close" data-modal-close type="button">×</button>
    <h2>${esc(activity.title)}｜備註名單</h2>
    <p>新增項目（例如：保證金），再勾選對應的報名者。勾選後會自動儲存。</p>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
      <input class="field" data-note-label maxlength="40" aria-label="備註項目名稱" placeholder="例如：保證金">
      <button type="button" class="ghost-btn" data-note-add>新增項目</button>
      <button type="button" class="primary-btn" data-note-download>下載備註名單</button>
      <button type="button" class="ghost-btn" data-view-regs="${esc(activityId)}">返回報名名單</button>
    </div>
    <p data-note-status role="status"></p><div data-note-table style="overflow:auto"></div>`;
  $("modal")?.classList.remove("hidden");
  const table=root.querySelector("[data-note-table]"),status=root.querySelector("[data-note-status]"),input=root.querySelector("[data-note-label]"),add=root.querySelector("[data-note-add]"),download=root.querySelector("[data-note-download]");
  let saving=0;
  const write=(key,patch)=>setDoc(ref,{registrationNotes:{[activityId]:{[key]:patch}}},{merge:true});
  function render(){
    const entries=[...columns];
    table.innerHTML=rows.length?`<table><thead><tr><th>編號</th><th>姓名</th><th>單位／班級</th>${entries.map(([,c])=>`<th>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>
      ${rows.map(({id,data},i)=>`<tr><td>${i+1}</td><td>${esc(data.name||"")}</td><td>${esc(data.department||"")}</td>${entries.map(([key,c])=>`<td><input type="checkbox" aria-label="${esc(data.name||"")}：${esc(c.label)}" data-note-key="${esc(key)}" data-note-reg="${esc(id)}" ${c.checked?.[id]===true?"checked":""}></td>`).join("")}</tr>`).join("")}
    </tbody></table>`:'<div class="empty">目前沒有人報名。</div>';
  }
  table.onchange=async e=>{
    const box=e.target.closest("[data-note-key]");if(!box)return;
    const {noteKey:key,noteReg:id}=box.dataset,value=box.checked;
    saving++;download.disabled=true;add.disabled=true;box.disabled=true;status.textContent="儲存中…";
    try{
      await write(key,{checked:{[id]:value}});
      const c=columns.get(key);c.checked={...c.checked,[id]:value};
      status.textContent="已儲存";
    }catch(err){box.checked=!value;status.textContent="儲存失敗："+err.message;}
    finally{box.disabled=false;if(--saving===0){download.disabled=false;add.disabled=false;}}
  };
  add.onclick=async()=>{
    const label=input.value.trim();if(!label)return input.focus();
    if([...columns.values()].some(c=>c.label===label)){status.textContent="這個項目已存在。";return;}
    const key=crypto.randomUUID(),column={label,order:Date.now()};
    add.disabled=true;download.disabled=true;table.inert=true;
    try{await write(key,column);columns.set(key,column);input.value="";render();status.textContent="已新增項目";}
    catch(err){status.textContent="新增失敗："+err.message;}
    finally{add.disabled=false;download.disabled=false;table.inert=false;}
  };
  input.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();add.click();}};
  download.onclick=()=>{
    const cols=[...columns.values()];
    const values=[["編號","姓名","單位／班級",...cols.map(c=>c.label)],...rows.map(({id,data},i)=>[i+1,data.name||"",data.department||"",...cols.map(c=>c.checked?.[id]===true?"✓":"")])];
    const field=v=>{let s=String(v);if(/^[\s]*[=+@-]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
    const csv="\uFEFF"+values.map(row=>row.map(field).join(",")).join("\r\n");
    downloadFile(activity.title+"_備註名單.csv",new TextEncoder().encode(csv),"text/csv;charset=utf-8");
  };
  render();
}
