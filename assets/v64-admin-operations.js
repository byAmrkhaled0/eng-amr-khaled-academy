(function(){
  'use strict';
  const esc=value=>typeof safe==='function'?safe(value):String(value??'');
  const legacyEditStudent=window.editStudent;
  let operationsData=null,operationsLoadedAt=0,activeSession=null;
  let attentionData=null,attentionLoadedAt=0,attentionContextKey='',attentionReturnFocus=null;
  let attentionRequest=null;
  function attentionKey(context=adminWorkspaceContext()){
    return `${window.MFCloud?.auth?.currentUser?.uid||''}|${context.academicYear}|${context.month}`;
  }
  const today=()=>{const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).reduce((out,part)=>({...out,[part.type]:part.value}),{});return `${parts.year}-${parts.month}-${parts.day}`;};
  const loading=text=>`<div class="portal-loading"><span></span><b>${esc(text)}</b></div>`;
  const empty=text=>`<div class="operations-empty"><span data-icon="clipboard"></span><p>${esc(text)}</p></div>`;
  const groupOptions=()=>`<option value="">اختر المجموعة</option>${(adminData.groups||[]).filter(row=>row.active!==false).map(row=>`<option value="${esc(row.id||row.scheduleId||'')}">${esc(row.name||row.group||'مجموعة')} · ${esc(row.grade||'')}</option>`).join('')}`;

  function attentionItems(rows=[]){
    const items=[];
    rows.forEach(row=>{
      const common={studentCode:row.studentCode||'',studentName:row.studentName||row.name||'طالب',grade:row.grade||'',group:row.group||''};
      if(Number(row.missedExamCount)>0)items.push({...common,type:'exam',count:Number(row.missedExamCount),title:'غياب عن امتحان',detail:`${Number(row.missedExamCount)} امتحان بدون محاولة`});
      if(Number(row.maxAbsenceStreak)>=2)items.push({...common,type:'absence',count:Number(row.maxAbsenceStreak),title:'غياب حصتين متتاليتين',detail:`أطول سلسلة غياب ${Number(row.maxAbsenceStreak)} حصص`});
      if(Number(row.missingHomeworkCount)>0)items.push({...common,type:'homework',count:Number(row.missingHomeworkCount),title:'واجب غير مُسلَّم',detail:`${Number(row.missingHomeworkCount)} واجب يحتاج تسليم`});
    });
    const seenBookings=new Set();
    pendingBookings().forEach(booking=>{
      const code=String(booking.code||booking.id||'');
      if(!code||seenBookings.has(code))return;
      seenBookings.add(code);
      const rawDate=booking.createdAt?.toDate?.()||booking.createdAt||booking.date;
      const parsed=rawDate?new Date(rawDate):null;
      const when=parsed&&Number.isFinite(parsed.getTime())?new Intl.DateTimeFormat('ar-EG',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Cairo'}).format(parsed):'';
      items.push({type:'booking',count:1,studentCode:code,studentName:booking.name||booking.studentName||'طالب جديد',grade:booking.grade||'',group:booking.group||'',detail:when});
    });
    return items.sort((a,b)=>b.count-a.count||a.studentName.localeCompare(b.studentName,'ar'));
  }
  function updateAttentionBadges(items=[]){
    const count=items.length;
    [['adminAttentionCount','adminAttentionButton'],['adminAttentionMobileCount','adminAttentionMobileButton']].forEach(([badgeId,buttonId])=>{const badge=document.getElementById(badgeId),button=document.getElementById(buttonId);if(badge){badge.textContent=String(count);badge.hidden=count===0;}button?.classList.toggle('has-alerts',count>0);});
  }
  function renderAttentionPanel(items=[]){
    const body=document.getElementById('adminAttentionPanelBody');if(!body)return;
    const groups=[['booking','حجوزات جديدة','calendar'],['exam','غياب الامتحانات','clipboard'],['absence','غياب متتالٍ','alert-triangle'],['homework','واجبات غير مُسلَّمة','file-text']];
    body.innerHTML=items.length?groups.map(([type,label,icon])=>{const rows=items.filter(item=>item.type===type);if(!rows.length)return '';return `<section class="admin-attention-group-v69"><header><span data-icon="${icon}"></span><h3>${label}</h3><b>${rows.length}</b></header>${rows.map(item=>`<button type="button" class="admin-attention-row-v69" ${renderActionAttrs(type==='booking'?'goAdminSection':'editStudent',type==='booking'?['bookings']:[String(item.studentCode??''),type])} data-tm-close-attention="true"><span class="admin-attention-avatar-v69">${esc(item.studentName.trim().charAt(0)||'ط')}</span><span><b>${esc(item.studentName)}</b><small>${esc(item.grade)}${item.group?` · ${esc(item.group)}`:''}${item.detail?` · ${esc(item.detail)}`:''}</small></span><em>${type==='booking'?'فتح الحجز':'فتح الملف'}</em></button>`).join('')}</section>`;}).join(''):`<div class="admin-attention-clear-v69"><span data-icon="user-check"></span><h3>لا توجد حالات عاجلة</h3><p>لا توجد حجوزات جديدة أو حالات طلاب تحتاج متابعة في الفترة المختارة.</p></div>`;
    hydrateIcons();
  }
  window.toggleAdminAttentionPanel=function(force){
    const panel=document.getElementById('adminAttentionPanel'),backdrop=document.getElementById('adminAttentionBackdrop');if(!panel)return;
    const open=force===undefined?panel.hidden:!!force;if(open&&panel.hidden)attentionReturnFocus=document.activeElement;panel.hidden=!open;if(backdrop)backdrop.hidden=!open;document.body.classList.toggle('admin-attention-open-v69',open);
    (document.querySelectorAll?.('#adminAttentionButton,#adminAttentionMobileButton')||[]).forEach(button=>button.setAttribute('aria-expanded',String(open)));
    if(open){panel.querySelector?.('[aria-label="إغلاق"]')?.focus();window.refreshAdminAttentionAlerts?.();}
    else if(attentionReturnFocus?.isConnected)attentionReturnFocus.focus({preventScroll:true});
  };
  window.refreshAdminAttentionFromBookings=function(){
    const items=attentionItems(attentionContextKey===attentionKey()?attentionData||[]:[]);
    updateAttentionBadges(items);
    if(!document.getElementById('adminAttentionPanel')?.hidden)renderAttentionPanel(items);
  };
  window.refreshAdminAttentionAlerts=async function(force=false){
    const context=adminWorkspaceContext(),contextKey=attentionKey(context);
    if(!force&&attentionData&&attentionContextKey===contextKey&&Date.now()-attentionLoadedAt<60000){const items=attentionItems(attentionData);updateAttentionBadges(items);renderAttentionPanel(items);return items;}
    const body=document.getElementById('adminAttentionPanelBody');
    if(body&&!document.getElementById('adminAttentionPanel')?.hidden)body.innerHTML=loading('جارٍ تحديث تنبيهات الطلاب…');
    if(attentionRequest?.key===contextKey)return attentionRequest.promise;

    const request={key:contextKey};
    const isCurrent=()=>attentionRequest===request&&attentionKey()===contextKey;
    attentionRequest=request;
    request.promise=(async()=>{
      try {
        const rows=await window.MFCloud.getMotivationLeaderboardAdmin({academicYear:context.academicYear,month:context.month,alertsOnly:true});
        if(!isCurrent())return [];
        attentionData=rows;
        attentionLoadedAt=Date.now();
        attentionContextKey=contextKey;
        const items=attentionItems(rows);
        updateAttentionBadges(items);
        renderAttentionPanel(items);
        return items;
      } catch(error) {
        if(!isCurrent())return [];
        const items=attentionItems(attentionContextKey===contextKey?attentionData||[]:[]);
        updateAttentionBadges(items);
        if(items.length)renderAttentionPanel(items);
        else {
          const currentBody=document.getElementById('adminAttentionPanelBody');
          if(currentBody)currentBody.innerHTML=empty(adminActionErrorMessage(error,'تعذر تحميل التنبيهات الآن.'));
        }
        return items;
      }
    })().finally(()=>{if(attentionRequest===request)attentionRequest=null;});
    return request.promise;
  };

  function kpis(data){return `<div class="operations-kpis"><article><b>${data.students?.length||0}</b><small>طالب نشط</small></article><article class="good"><b>${data.attendanceKnown===false?'—':data.attendance?.length||0}</b><small>حضور مسجل اليوم</small></article><article class="warn"><b>${data.corrections?.total||0}</b><small>ينتظر التصحيح</small></article><article class="danger"><b>${data.alerts?.pendingBookings||0}</b><small>طلبات تسجيل</small></article></div>`;}
  function correctionRows(data){const homework=data.corrections?.homework||[],exams=data.corrections?.exams||[];return `<div class="operations-split"><section class="card"><div class="operations-title"><div><h3>واجبات تنتظر التصحيح</h3><p>${homework.length} تسليم</p></div><button type="button" class="small-btn" onclick="goAdminSection('assignments')">فتح الواجبات</button></div>${homework.slice(0,12).map(row=>`<div class="operations-row"><div><b>${esc(row.studentName||'طالب')}</b><small>${esc(row.homeworkTitle||row.title||'واجب')} · ${esc(row.studentCode||'')}</small></div><span class="badge warn">تصحيح</span></div>`).join('')||empty('لا توجد واجبات تنتظر التصحيح.')}</section><section class="card"><div class="operations-title"><div><h3>امتحانات تنتظر التصحيح</h3><p>${exams.length} محاولة</p></div><button type="button" class="small-btn" onclick="goAdminSection('exams')">فتح الاختبارات</button></div>${exams.slice(0,12).map(row=>`<div class="operations-row"><div><b>${esc(row.studentName||'طالب')}</b><small>${esc(row.examTitle||row.title||'امتحان')} · ${esc(row.studentCode||'')}</small></div><span class="badge warn">تصحيح</span></div>`).join('')||empty('لا توجد امتحانات تنتظر التصحيح.')}</section></div>`;}
  function alertsPanel(data){const alerts=data.alerts||{},risk=alerts.atRisk||[],examAbsences=alerts.examAbsences||[];return `<div class="operations-alert-grid"><button type="button" onclick="goAdminSection('bookings')"><span data-icon="calendar"></span><b>${alerts.pendingBookings||0}</b><small>طلبات تسجيل جديدة</small></button><button type="button" onclick="goAdminSection('studentRequests')"><span data-icon="user-check"></span><b>${alerts.pendingTransfers||0}</b><small>طلبات نقل</small></button><button type="button" onclick="goAdminSection('payments')"><span data-icon="database"></span><b>${alerts.unpaidStudents||0}</b><small>طلاب غير مسددين</small></button><button type="button" onclick="goAdminSection('attendance')"><span data-icon="alert-triangle"></span><b>${alerts.unrecordedToday||0}</b><small>بدون تسجيل اليوم</small></button></div><section class="card risk-students"><div class="operations-title"><div><h3>غياب الامتحانات هذا الشهر</h3><p>يتسجل تلقائيًا بعد انتهاء الامتحان للطلاب الذين لم يسجلوا محاولة.</p></div><div><span class="badge danger">${examAbsences.length}</span> <button class="small-btn" type="button" onclick="refreshExamAbsences()">تحديث الآن</button></div></div>${examAbsences.slice(0,50).map(row=>`<div class="operations-row"><div><b>${esc(row.studentName||'طالب')}</b><small>${esc(row.examTitle||'امتحان')} · ${esc(row.grade||'')} · ${esc(row.studentCode||'')}</small></div><span class="badge danger">غائب عن الامتحان</span></div>`).join('')||empty('لا يوجد غياب امتحانات مسجل هذا الشهر.')}</section><section class="card risk-students"><div class="operations-title"><div><h3>يحتاجون متابعة هذا الشهر</h3><p>الطلاب المسجل لهم غياب حصتين أو أكثر.</p></div><span class="badge warn">${risk.length}</span></div>${risk.map(row=>`<div class="operations-row"><div><b>${esc(row.studentName)}</b><small>${esc(row.grade)} · ${esc(row.group)} · ${esc(row.studentCode)}</small></div><button type="button" class="small-btn warn" ${renderActionAttrs("editStudent",[String((row.studentCode)??'')])}>${row.absenceCount} غياب · فتح الملف</button></div>`).join('')||empty('لا توجد حالات غياب متكرر في الشهر الحالي.')}</section>`;}
  window.refreshExamAbsences=async function(){try{aToast('جارٍ مطابقة الطلاب بمحاولات الامتحانات…');const result=await window.MFCloud.finalizeExamAbsencesAdmin();aToast(`تم تسجيل ${Number(result.absenceRecords||0)} حالة غياب`);await refreshOperations(true);}catch(error){aToast(adminActionErrorMessage(error,'تعذر تحديث غياب الامتحانات.'));}};
  function reportPanel(data){return `<section class="card operations-reports"><div class="operations-title"><div><h3>تقارير سريعة</h3><p>تصدير البيانات المحملة حاليًا بدون قراءات إضافية.</p></div></div><div class="operations-actions"><button type="button" class="btn ghost" onclick="exportOperationsReport('attendance')">كشف حضور اليوم</button><button type="button" class="btn ghost" onclick="exportOperationsReport('corrections')">قائمة التصحيح</button><button type="button" class="btn ghost" onclick="exportStudentsCSV()">بيانات الطلاب</button><button type="button" class="btn ghost" onclick="exportAttendanceCSV()">سجل الحضور</button><button type="button" class="btn ghost" onclick="exportGradesCSV()">سجل الدرجات</button></div></section>`;}
  function dailyPanel(data){return `<section class="card daily-session-card"><div class="operations-title"><div><h3>جلسة الحصة</h3><p>اربط حضور وتطبيق وواجب الحصة بتاريخ ومجموعة واحدة.</p></div><span class="badge good">${esc(data.date)}</span></div><form id="classSessionForm" class="operations-session-form"><label class="field"><span>المجموعة</span><select name="scheduleId" required>${groupOptions()}</select></label><label class="field"><span>التاريخ</span><input name="date" type="date" value="${esc(data.date||today())}" required></label><label class="field"><span>اسم الحصة</span><input name="title" maxlength="160" value="حصة برمجة" required></label><button class="btn primary" type="submit">فتح جلسة الحصة</button></form><div id="classSessionWorkspace">${data.sessions?.length?`<div class="session-chips">${data.sessions.map(row=>`<button type="button" ${renderActionAttrs("openClassSession",[String((row.id)??'')])}>${esc(row.group||row.title)} · ${esc(row.date)}</button>`).join('')}</div>`:empty('لا توجد جلسة حصة مسجلة لهذا اليوم.')}</div></section>`;}

  function localOperationsPreview(){const students=(adminData.students||[]).filter(row=>row.active!==false),date=today(),attendance=[],homework=(adminData.homeworkSubmissions||[]).filter(row=>row.needsManualReview===true),exams=(adminData.examAttempts||[]).filter(row=>row.needsManualReview===true||row.status==='pending_manual');return {date,students,attendance,attendanceKnown:false,sessions:[],corrections:{homework,exams,total:homework.length+exams.length},alerts:{pendingBookings:(adminData.bookings||[]).filter(row=>row.status==='pending').length,pendingTransfers:(adminData.studentTransferRequests||[]).filter(row=>!row.status||row.status==='pending').length,unpaidStudents:'—',unrecordedToday:'—',atRisk:[]}};}
  function paintOperations(root,data,syncing=false){root.innerHTML=`${kpis(data)}${syncing?'<p class="operations-sync-note">جارٍ تحديث الأرقام في الخلفية…</p>':''}<div class="operations-tabs" role="tablist"><button type="button" class="active" data-operation-tab="daily">حصة اليوم</button><button type="button" data-operation-tab="corrections">التصحيح</button><button type="button" data-operation-tab="alerts">التنبيهات</button><button type="button" data-operation-tab="reports">التقارير</button></div><div id="operationsTabBody">${dailyPanel(data)}</div>`;root.querySelectorAll('[data-operation-tab]').forEach(button=>button.onclick=()=>{root.querySelectorAll('[data-operation-tab]').forEach(item=>(item.classList.toggle('active',item===button),item.setAttribute('aria-pressed',String(item===button))));const tab=button.dataset.operationTab,body=document.getElementById('operationsTabBody');body.innerHTML=tab==='daily'?dailyPanel(operationsData||data):tab==='corrections'?correctionRows(operationsData||data):tab==='alerts'?alertsPanel(operationsData||data):reportPanel(operationsData||data);bindOperationsForms();hydrateIcons();});bindOperationsForms();hydrateIcons();}
  window.renderOperations=function(){content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="bar-chart"></span> مركز العمل</span><h2 class="section-title">إدارة يومك من شاشة واحدة</h2><p class="section-desc">الحصة، التصحيح، التنبيهات والتقارير بدون تكرار البيانات بين الأقسام.</p></div><button class="btn ghost" type="button" onclick="refreshOperations(true)">تحديث</button></div><div id="operationsRoot"></div>`);const root=document.getElementById('operationsRoot');if(operationsData&&Date.now()-operationsLoadedAt<60000){paintOperations(root,operationsData,false);return;}paintOperations(root,operationsData||localOperationsPreview(),true);refreshOperations(false);};
  window.renderClassroom=function(){content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="calendar"></span> حصة اليوم</span><h2 class="section-title">ابدأ الحصة وسجّل كل شيء من مكان واحد</h2><p class="section-desc">اختر المجموعة والتاريخ، ثم سجّل الحضور أو الغياب والتطبيق العملي لكل طالب.</p></div><button class="btn ghost" type="button" onclick="refreshClassroom(true)">تحديث</button></div><div id="classroomRoot"></div>`);const root=document.getElementById('classroomRoot'),preview=classroomData||operationsData||localOperationsPreview();root.innerHTML=`${dailyPanel(preview)}${operationsData?'':'<p class="operations-sync-note">جارٍ تحديث حصص اليوم…</p>'}`;bindOperationsForms();hydrateIcons();if(!classroomData||Date.now()-classroomLoadedAt>=60000)refreshClassroom(false);};
  let classroomData=null,classroomLoadedAt=0,classroomRequest=null;
  window.refreshClassroom=async function(force=false){
    const root=document.getElementById('classroomRoot'),date=today();if(!root)return;
    if(!window.MFCloud?.getAdminOperationsDashboard)return;
    // The dashboard and the open session are separate data sources.
    const rosterRefresh=force?refreshOpenClassSession():Promise.resolve();
    const paint=data=>{
      if(document.getElementById('classroomRoot')!==root||today()!==date)return;
      const workspace=root.querySelector('#classSessionWorkspace');
      if(!workspace||workspace.querySelector('.session-student-list,.session-head'))return;
      const template=document.createElement('template');template.innerHTML=dailyPanel(data);
      const replacement=template.content.querySelector('#classSessionWorkspace');
      if(replacement)workspace.innerHTML=replacement.innerHTML;
      root.querySelector('.operations-sync-note')?.remove();hydrateIcons();
    };
    if(!force&&classroomData?.date===date&&Date.now()-classroomLoadedAt<60000){paint(classroomData);return;}
    if(!classroomRequest||classroomRequest.date!==date){
      const entry={date,promise:null};classroomRequest=entry;
      entry.promise=Promise.resolve().then(()=>window.MFCloud.getAdminOperationsDashboard({date,view:'classroom'})).then(data=>{
        if(classroomRequest===entry){classroomData=data;classroomLoadedAt=Date.now();}
        return data;
      }).finally(()=>{if(classroomRequest===entry)classroomRequest=null;});
    }
    try{paint(await classroomRequest.promise);}
    catch(error){if(document.getElementById('classroomRoot')===root){
      const note=root.querySelector('.operations-sync-note');
      if(note){note.textContent=adminActionErrorMessage(error,'تعذر تحميل حصة اليوم.');}
      else aToast(adminActionErrorMessage(error,'تعذر تحديث حصة اليوم.'));
    }}finally{await rosterRefresh;}
  };
  window.refreshOperations=async function(force=false){const root=document.getElementById('operationsRoot');if(!root)return;if(!force&&operationsData&&Date.now()-operationsLoadedAt<60000){paintOperations(root,operationsData,false);return;}try{operationsData=await window.MFCloud.getAdminOperationsDashboard({date:today()});operationsLoadedAt=Date.now();if(document.getElementById('operationsRoot')===root)paintOperations(root,operationsData,false);}catch(error){if(!operationsData)root.innerHTML=`${empty(adminActionErrorMessage(error,'تعذر تحميل مركز العمل.'))}<button type="button" class="btn primary" onclick="refreshOperations(true)">إعادة المحاولة</button>`;else paintOperations(root,operationsData,false);}};
  function bindOperationsForms(){document.getElementById('classSessionForm')?.addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button'),values=Object.fromEntries(new FormData(form).entries()),ctx=adminWorkspaceContext();button.disabled=true;try{const session=await window.MFCloud.upsertClassSession({...values,academicYear:ctx.academicYear,term:ctx.term});await openClassSession(session.id);aToast('تم فتح جلسة الحصة');}catch(error){aToast(adminActionErrorMessage(error,'تعذر فتح جلسة الحصة.'));}finally{button.disabled=false;}});}
  let sessionLoadVersion=0,sessionMutationVersion=0,rosterRefreshRequest=null;
  async function refreshOpenClassSession(){
    const owner=activeSession,box=document.getElementById('classSessionWorkspace'),version=sessionLoadVersion;
    if(!owner||!box?.querySelector('.session-student-list'))return;
    if(rosterRefreshRequest?.owner===owner)return rosterRefreshRequest.promise;
    const current=()=>activeSession===owner&&version===sessionLoadVersion&&box.isConnected&&!!box.querySelector('.session-student-list');
    const entry={owner,promise:null};
    entry.promise=(async()=>{
      // A write may start while the read is in flight. Retry once after it
      // settles rather than replacing a newer local result with a stale read.
      for(let attempt=0;attempt<2;attempt++){
        const pending=[...sessionWrites.values()].filter(write=>write.sessionId===owner.session.id);
        if(pending.length)await Promise.allSettled(pending.map(write=>write.promise));
        if(!current())return;
        const mutation=sessionMutationVersion;
        const result=await window.MFCloud.getClassSessionWorkspace({sessionId:owner.session.id});
        if(!current())return;
        if(mutation!==sessionMutationVersion)continue;
        const previous=new Map(owner.students.map(row=>[String(row.studentCode),row]));
        const cards=new Map([...box.querySelectorAll('[data-session-student]')].map(card=>[card.dataset.sessionStudent,card]));
        const list=box.querySelector('.session-student-list');
        owner.session=result.session;
        owner.students=result.students;
        for(const row of owner.students){
          const code=String(row.studentCode),old=previous.get(code);
          if(!cards.has(code)){list.insertAdjacentHTML('beforeend',sessionStudentRow(row));}
          else if(JSON.stringify(old)!==JSON.stringify(row))repaintSessionStudent(owner,code);
          previous.delete(code);
        }
        for(const code of previous.keys())cards.get(code)?.remove();
        const ordered=[...list.querySelectorAll('[data-session-student]')];
        const focus=document.activeElement,focusCard=focus?.closest?.('[data-session-student]'),focusCode=focusCard?.dataset.sessionStudent,focusIndex=focusCard?[...focusCard.querySelectorAll('button')].indexOf(focus):-1;
        owner.students.forEach((row,index)=>{
          const card=ordered.find(item=>item.dataset.sessionStudent===String(row.studentCode));
          if(card&&list.children[index]!==card)list.insertBefore(card,list.children[index]||null);
        });
        if(focusCode&&focusIndex>=0&&!focus.isConnected){
          [...list.querySelectorAll('[data-session-student]')].find(card=>card.dataset.sessionStudent===focusCode)?.querySelectorAll('button')[focusIndex]?.focus({preventScroll:true});
        }
        hydrateIcons();return;
      }
    })().catch(error=>{if(current())aToast(adminActionErrorMessage(error,'تعذر تحديث طلاب الحصة.'));})
      .finally(()=>{if(rosterRefreshRequest===entry)rosterRefreshRequest=null;});
    rosterRefreshRequest=entry;return entry.promise;
  }
  window.openClassSession=async function(id){
    const box=document.getElementById('classSessionWorkspace');if(!box)return;
    const version=++sessionLoadVersion;
    box.innerHTML=loading('جارٍ تحميل طلاب الحصة…');
    try{
      // A reopened class must not read ahead of its own pending writes.
      const pending=[...sessionWrites.values()].filter(write=>write.sessionId===id);
      if(pending.length)await Promise.allSettled(pending.map(write=>write.promise));
      if(version!==sessionLoadVersion||!box.isConnected)return;
      const result=await window.MFCloud.getClassSessionWorkspace({sessionId:id});
      if(version!==sessionLoadVersion||!box.isConnected)return;
      activeSession=result;
      box.innerHTML=`<div class="session-head"><div><b>${esc(activeSession.session.title)}</b><small>${esc(activeSession.session.group)} · ${esc(activeSession.session.date)}</small></div><span class="badge good">${activeSession.students.length} طالب</span></div><div class="session-student-list">${activeSession.students.map(row=>sessionStudentRow(row)).join('')||empty('لا يوجد طلاب نشطون في المجموعة.')}</div>`;hydrateIcons();
    }catch(error){if(version===sessionLoadVersion&&box.isConnected)box.innerHTML=empty(adminActionErrorMessage(error,'تعذر تحميل جلسة الحصة.'));}
  };
  function sessionStudentRow(row){const present=['present','حاضر','متأخر'].includes(row.attendance?.status);return `<article class="session-student" data-session-student="${esc(row.studentCode)}"><div><b>${esc(row.studentName)}</b><small>${esc(row.studentCode)} · ${esc(row.grade)}</small></div><div class="session-student-actions"><button type="button" class="small-btn ${present?'good':''}" ${renderActionAttrs("setSessionAttendance",[String((row.studentCode)??''),"present"],true)}>حاضر</button><button type="button" class="small-btn ${row.attendance?.status==='absent'?'danger':''}" ${renderActionAttrs("setSessionAttendance",[String((row.studentCode)??''),"absent"],true)}>غائب</button><button type="button" class="small-btn ${row.recitation?'good':''}" ${renderActionAttrs("setSessionPractical",[String((row.studentCode)??''),!row.recitation],true)}>${row.recitation?'تم العملي':'عملي'}</button></div></article>`;}
  const sessionActionsPending=new Set(),sessionWrites=new Map();
  function repaintSessionStudent(owner,studentCode){
    if(activeSession!==owner)return;
    const row=owner.students.find(item=>item.studentCode===studentCode);
    const card=[...document.querySelectorAll('[data-session-student]')].find(el=>el.dataset.sessionStudent===studentCode);
    if(!row||!card)return;
    const focusIndex=[...card.querySelectorAll('button')].indexOf(document.activeElement);
    const template=document.createElement('template');template.innerHTML=sessionStudentRow(row);
    const next=template.content.firstElementChild;if(!next)return;
    card.replaceWith(next);
    if(focusIndex>=0)next.querySelectorAll('button')[focusIndex]?.focus({preventScroll:true});
  }
  async function changeSessionStudent(studentCode,button,operation){
    const owner=activeSession;if(!owner||!button?.isConnected)return;
    const row=owner.students.find(item=>item.studentCode===studentCode);
    const key=JSON.stringify([owner.session.id,studentCode]);
    if(!row||sessionActionsPending.has(key))return;
    sessionActionsPending.add(key);sessionMutationVersion++;button.setAttribute('aria-busy','true');
    try{
      const promise=operation(owner,row);
      sessionWrites.set(key,{sessionId:owner.session.id,promise});
      await promise;repaintSessionStudent(owner,studentCode);
    }
    catch(error){aToast(adminActionErrorMessage(error,'تعذر حفظ متابعة الحصة.'));}
    finally{sessionWrites.delete(key);sessionActionsPending.delete(key);button.removeAttribute('aria-busy');}
  }
  window.setSessionAttendance=function(studentCode,status,button){
    return changeSessionStudent(studentCode,button,async(owner,row)=>{
      const saved=await window.MFCloud.upsertAttendance({studentCode,date:owner.session.date,status,classSessionId:owner.session.id});
      if(!saved?.id)throw new Error('تعذر تأكيد حفظ الحضور.');
      row.attendance=saved;
    });
  };
  window.setSessionPractical=function(studentCode,completed,button){
    return changeSessionStudent(studentCode,button,async(owner,row)=>{
      const saved=await window.MFCloud.recordClassProgress({type:'recitation',studentCode,date:owner.session.date,completed,classSessionId:owner.session.id});
      if(!saved)throw new Error('تعذر تأكيد حفظ التطبيق العملي.');
      row.recitation=completed?saved:null;
    });
  };
  function downloadCsv(name,rows){const csv=rows.map(row=>row.map(value=>`"${String(value??'').replace(/"/g,'""')}"`).join(',')).join('\n'),link=document.createElement('a');link.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);}
  window.exportOperationsReport=function(type){if(!operationsData)return;if(type==='attendance')downloadCsv(`attendance-${operationsData.date}.csv`,[['الكود','الطالب','الحالة','التاريخ'],...(operationsData.attendance||[]).map(row=>[row.studentCode,row.studentName,row.status,row.date])]);else downloadCsv(`corrections-${operationsData.date}.csv`,[['النوع','الطالب','الكود','العمل'],...(operationsData.corrections?.homework||[]).map(row=>['واجب',row.studentName,row.studentCode,row.homeworkTitle||row.title]),...(operationsData.corrections?.exams||[]).map(row=>['امتحان',row.studentName,row.studentCode,row.examTitle||row.title])]);};

  let profileRequestVersion=0,profileReturnFocus=null;
  function closeUnifiedProfile(){
    profileRequestVersion++;
    const profile=document.getElementById('unifiedStudentProfile');
    const layout=profile?.closest('.admin-student-master-detail');
    if(layout){const master=layout.querySelector('#studentsTableBox');if(master)layout.before(master);layout.remove();}
    else profile?.remove();
    if(profileReturnFocus?.isConnected)profileReturnFocus.focus({preventScroll:true});
  }
  const openUnifiedStudentProfile=async function(code,initialView='summary'){
    const views={absence:'attendance',exam:'results',homework:'homework'};
    initialView=views[initialView]||initialView;
    closeUnifiedProfile();profileReturnFocus=document.activeElement;
    const version=++profileRequestVersion;
    const master=currentSection==='students'?document.getElementById('studentsTableBox'):null;
    const shell=`<section class="${master?'admin-student-detail':'unified-profile-modal'}" id="unifiedStudentProfile" ${master?'aria-label="ملف الطالب"':'role="dialog" aria-modal="true" aria-label="ملف الطالب"'} tabindex="-1"><div class="card unified-profile-card"><button type="button" class="profile-close" aria-label="العودة وإغلاق ملف الطالب">${master?'العودة للقائمة':'×'}</button><div id="unifiedProfileBody">${loading('جارٍ تحميل ملف الطالب…')}</div></div></section>`;
    if(master){
      const layout=document.createElement('div');layout.className='admin-student-master-detail';master.before(layout);layout.append(master);layout.insertAdjacentHTML('beforeend',shell);
    }else document.body.insertAdjacentHTML('beforeend',shell);
    const host=document.getElementById('unifiedStudentProfile');
    host.querySelector('.profile-close').onclick=closeUnifiedProfile;host.focus({preventScroll:true});
    try{
      const ctx=adminWorkspaceContext(),profile=await window.MFCloud.getStudentAdminProfile({studentCode:code,academicYear:ctx.academicYear,month:ctx.month});
      if(version!==profileRequestVersion||!host.isConnected)return;
      if(!compatibleMonthlyReport(profile.monthlyReport,code)||profile.monthlyReport.monthKey!==adminReportMonthKey())throw new Error('نسخة التقرير الشهري غير متوافقة أو لا تخص الفترة المحددة.');
      renderUnifiedProfile(profile);enhanceUnifiedStudentProfile(profile);
      host.querySelector(`[data-profile-view="${['summary','activity','info','attendance','results','homework','lectures','payments','motivation','reports','notes'].includes(initialView)?initialView:'summary'}"]`)?.click();
    }catch(error){if(version===profileRequestVersion&&host.isConnected)host.querySelector('#unifiedProfileBody').innerHTML=empty(adminActionErrorMessage(error,'تعذر تحميل ملف الطالب.'));}
  };
  window.editStudent=openUnifiedStudentProfile;
  function renderUnifiedProfile(profile){const student=profile.student||{},report=profile.monthlyReport||{},attendance=report.attendance||{},homework=report.homework||{},results=report.results||{},rank=report.motivation||{},body=document.getElementById('unifiedProfileBody'),metric=value=>value===null||value===undefined?'—':`${esc(value)}%`;if(!body)return;body.innerHTML=`<div class="profile-hero"><div><span class="kicker">ملف الطالب الموحد</span><h2>${esc(student.name||student.studentName||'طالب')}</h2><p>${esc(student.studentCode||'')} · ${esc(student.grade||'')} · ${esc(student.group||'')} · ${esc(profile.period?.month||'')}</p></div><div class="profile-actions"><button type="button" class="small-btn" ${renderActionAttrs("editStudentBasics",[String((student.studentCode||'')??'')])}>تعديل البيانات</button><button type="button" class="small-btn" ${renderActionAttrs("printStudentReport",[String((student.studentCode||'')??'')])}>طباعة التقرير</button><button type="button" class="small-btn" onclick="goAdminSection('motivation');document.getElementById('unifiedStudentProfile')?.remove()">إضافة بونص</button></div></div><div class="profile-kpis"><article class="primary"><b>${metric(report.overallScore)}</b><small>${esc(report.monthlyTitle||report.level||'المستوى العام')}</small></article><article><b>${metric(attendance.percentage)}</b><small>${attendance.present||0} حاضر · ${attendance.absent||0} غائب</small></article><article><b>${metric(results.average)}</b><small>${results.gradedCount||0} امتحان مصحح</small></article><article><b>${homework.submitted||0} / ${homework.required||0}</b><small>تسليم الواجبات</small></article><article><b>${metric(homework.averageGrade)}</b><small>${homework.graded||0} واجب مصحح</small></article><article><b>${rank.rank?`${esc(rank.rank)} / ${esc(rank.totalStudents||'-')}`:'غير متاح'}</b><small>الترتيب على ${esc(rank.rankScopeLabel||'المسار')}</small></article></div><div class="profile-auto-note-v689"><b>ملخص المتابعة</b><p>${esc(report.summaryNote||'لا توجد بيانات كافية لإنشاء ملخص دقيق.')}</p>${(report.concerns||[]).slice(0,2).map(item=>`<p role="status">${esc(item)}</p>`).join('')}</div><div class="profile-grid"><section><h3>أهم مؤشرات الشهر</h3><div class="operations-row"><div><b>الالتزام</b><small>${esc(report.commitmentLevel||'بيانات غير كافية')}</small></div><span class="badge">${metric(report.commitmentScore)}</span></div><div class="operations-row"><div><b>متوسط الامتحانات</b><small>${results.gradedCount||0} نتيجة مصححة</small></div><span class="badge">${metric(results.average)}</span></div><div class="operations-row"><div><b>متوسط درجات الواجب</b><small>${homework.graded||0} واجب مصحح من ${homework.submitted||0} تسليم</small></div><span class="badge">${metric(homework.averageGrade)}</span></div><div class="operations-row"><div><b>التحفيز</b><small>${rank.transactionCount||0} حركة</small></div><span class="badge good">${esc(rank.totalPoints??0)} نقطة</span></div></section><section><h3>ملاحظات خاصة</h3><form id="studentPrivateNoteForm"><input type="hidden" name="studentCode" value="${esc(student.studentCode||'')}"><select name="category"><option>متابعة</option><option>غياب</option><option>مستوى دراسي</option><option>دفع</option><option>تواصل ولي الأمر</option></select><textarea name="note" rows="3" maxlength="1200" required placeholder="ملاحظة لا يراها الطالب"></textarea><button class="btn primary" type="submit">حفظ الملاحظة</button></form><div class="private-note-list">${(profile.privateNotes||[]).map(row=>`<article><b>${esc(row.category||'متابعة')}</b><p>${esc(row.note)}</p><small>${esc(row.createdByEmail||'الإدارة')}</small></article>`).join('')||empty('لا توجد ملاحظات خاصة.')}</div></section></div>`;document.getElementById('studentPrivateNoteForm').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button'),values=Object.fromEntries(new FormData(form).entries());button.disabled=true;button.classList.add('is-loading');try{await window.MFCloud.saveStudentPrivateNote(values);aToast('تم حفظ الملاحظة');await openUnifiedStudentProfile(values.studentCode);}catch(error){aToast(adminActionErrorMessage(error,'تعذر حفظ الملاحظة.'));button.disabled=false;button.classList.remove('is-loading');}};}
  function enhanceUnifiedStudentProfile(profile){
    const body=document.getElementById('unifiedProfileBody'),base=body?.querySelector('.profile-grid');if(!body||!base)return;
    const student=profile.student||{},report=profile.monthlyReport||{},attendance=report.attendance||{},homework=report.homework||{},results=report.results||{},rank=report.motivation||{},metric=value=>value===null||value===undefined?'—':`${esc(value)}%`,date=value=>{if(!value)return '';const raw=value?.toDate?.()||value;const parsed=new Date(raw);return Number.isFinite(parsed.getTime())?parsed.toLocaleDateString('ar-EG'):String(raw);};
    const requiredAttendance=attendance.required??attendance.total??0,rankText=rank.rank?`${esc(rank.rank)} من ${esc(rank.totalStudents||'-')}`:'غير متاح',kpis=body.querySelector('.profile-kpis');
    if(kpis)kpis.innerHTML=`<article class="primary"><b>${metric(report.overallScore)}</b><small>${esc(report.monthlyTitle||report.level||'المستوى العام')}</small></article><article><b>${attendance.present||0} من ${requiredAttendance}</b><small>الحضور · ${metric(attendance.percentage)}</small></article><article><b>${results.submittedExams||0} من ${results.requiredExams||0}</b><small>الامتحانات · ${metric(results.average)}</small></article><article><b>${homework.submitted||0} من ${homework.required||0}</b><small>تسليم الواجبات</small></article><article><b>${metric(homework.averageGrade)}</b><small>درجات الواجب · ${homework.graded||0} مصحح</small></article><article><b>${rankText}</b><small>ترتيب ${esc(rank.rankScopeLabel||'المسار')}</small></article>`;
    body.querySelectorAll('.profile-actions button').forEach((button,index)=>{button.textContent=['تعديل','التقرير','تحفيز'][index]||button.textContent;});
    const reportButton=body.querySelector('.profile-actions [data-tm-action="printStudentReport"]');
    if(reportButton){reportButton.removeAttribute('data-tm-action');reportButton.removeAttribute('data-tm-args');reportButton.dataset.profileView='reports';reportButton.setAttribute('aria-controls','adminStudentMonthlyReport');}
    const score=row=>row.score===null||row.score===undefined?(row.status==='absent'?'لم يحضر':row.status==='available'?'متاح':row.status==='started'?'بدأ ولم يسلّم':'قيد التصحيح'):`${row.score} / ${row.maxScore||100}${row.percentage===null||row.percentage===undefined?'':` · ${Math.round(row.percentage*100)/100}%`}`;
    const rows=(items,mapper,emptyText)=>items?.length?items.slice(0,50).map(mapper).join(''):empty(emptyText);
    const activity=[],activityDate=value=>{if(!value)return '';const raw=value?.toDate?.()||value,parsed=new Date(raw);return Number.isFinite(parsed.getTime())?parsed.toISOString():String(raw);};
    const addActivity=(type,title,status,value,tone='')=>activity.push({type,title,status,value:activityDate(value),tone});
    (report.attendance?.rows||[]).forEach(row=>addActivity('الحضور',({present:'حضور الحصة',absent:'غياب عن الحصة',late:'حضور متأخر',excused:'غياب بعذر',unrecorded:'حضور غير مسجل'})[row.status]||'سجل حضور',({present:'حاضر',absent:'غائب',late:'متأخر',excused:'بعذر',unrecorded:'غير مسجل'})[row.status]||row.status,row.date||row.createdAt,row.status==='absent'?'danger':row.status==='unrecorded'?'warn':'good'));
    (report.results?.rows||[]).forEach(row=>addActivity('امتحان',row.activityName||row.examTitle||row.title||'امتحان',score(row),row.submittedAt||row.date||row.createdAt,row.status==='absent'?'danger':row.score===null||row.score===undefined?'warn':'good'));
    (report.homework?.rows||[]).forEach(row=>{const assignment=row.assignment||{},submission=row.submission;addActivity('واجب',assignment.title||'واجب',row.status==='missing'?'لم يسلّم':row.status==='available'?'مطلوب':submission?score(submission):'غير مسجل',submission?.submittedAt||assignment.dueDate||assignment.publishAt,row.status==='missing'?'danger':row.status==='available'?'warn':'good');});
    (report.homework?.classProgress||[]).forEach(row=>addActivity('متابعة الحصة',row.title||'واجب الحصة',row.status||'تم عمل الواجب',row.date,'good'));
    (report.study?.rows||[]).forEach(row=>addActivity('محاضرة',row.material?.title||row.progress?.title||'محاضرة',row.completed?'مكتملة':row.viewed?`تم فتحها · ${row.progress?.percent||0}%`:'لم تُفتح',row.progress?.lastOpenedAt||row.material?.createdAt,row.completed?'good':row.viewed?'warn':''));
    (profile.motivationTransactions||[]).forEach(row=>addActivity('تحفيز',row.reason||'حركة تحفيز',`${Number(row.points)>=0?'+':''}${row.points||0} نقطة${row.reversed?' · معكوسة':''}`,row.createdAt,Number(row.points)>=0?'good':'danger'));
    (profile.monthlyPayments||[]).forEach(row=>addActivity('دفع',row.month||'دفعة شهرية',row.status==='paid'?'مدفوع بالكامل':row.status==='partial'?`دفع جزئي · متبقي ${row.remainingAmount||0}`:'غير مدفوع',row.lastPaymentDate||row.updatedAt,row.status==='paid'?'good':row.status==='partial'?'warn':'danger'));
    (profile.reportDeliveries||[]).forEach(row=>addActivity('تقرير ولي الأمر',`تقرير ${row.monthKey||'شهري'}`,'تم تجهيز الصورة وفتح المشاركة',row.createdAt,'good'));
    activity.sort((a,b)=>String(b.value).localeCompare(String(a.value)));
    const activityHtml=activity.length?`<div class="profile-activity-summary-v69"><span data-icon="activity"></span><div><b>كل ما حدث للطالب خلال ${esc(profile.period?.month||'الفترة المختارة')}</b><small>${activity.length} حركة تشمل الحضور والامتحانات والواجبات والمحاضرات والتحفيز والدفع</small></div></div>${rows(activity,row=>`<article class="profile-record-v688 profile-activity-row-v69"><span class="profile-activity-type-v69">${esc(row.type)}</span><div><b>${esc(row.title)}</b><small>${esc(date(row.value)||'بدون تاريخ')}</small></div><span class="badge ${row.tone}">${esc(row.status||'-')}</span></article>`,'')}`:empty('لا يوجد نشاط مسجل للطالب في الفترة المختارة.');
    const panels={
      activity:activityHtml,
      info:`<div class="profile-info-grid-v688"><article><small>هاتف الطالب</small><b>${esc(student.studentPhone||'غير مسجل')}</b></article><article><small>هاتف ولي الأمر</small><b>${esc(student.parentPhone||'غير مسجل')}</b></article><article><small>العام الدراسي</small><b>${esc(student.academicYear||'غير محدد')}</b></article><article><small>الترم</small><b>${esc(student.term||'غير محدد')}</b></article><article class="wide"><small>ملاحظات الملف</small><p>${esc(student.notes||'لا توجد ملاحظات محفوظة.')}</p></article></div>`,
      attendance:rows(report.attendance?.rows,row=>`<article class="profile-record-v688"><div><b>${esc(({present:'حاضر',absent:'غائب',late:'متأخر',excused:'غياب بعذر',unrecorded:'غير مسجل'})[row.status]||row.status||'حضور')}</b><small>${esc(date(row.date||row.createdAt))}</small></div><span class="badge ${row.status==='absent'?'danger':row.status==='unrecorded'?'warn':'good'}">${esc(row.status||'-')}</span></article>`,'لا توجد سجلات حضور لهذا الشهر.'),
      results:rows(report.results?.rows,row=>`<article class="profile-record-v688"><div><b>${esc(row.activityName||row.examTitle||row.title||'امتحان')}</b><small>${esc(date(row.date||row.submittedAt))}</small></div><span class="badge ${row.status==='absent'?'danger':row.score===null||row.score===undefined?'warn':'good'}">${esc(score(row))}</span></article>`,'لا توجد امتحانات مطلوبة لهذا الشهر.'),
      homework:rows(report.homework?.rows,row=>{const assignment=row.assignment||{},submission=row.submission;return `<article class="profile-record-v688"><div><b>${esc(assignment.title||'واجب')}</b><small>${esc(assignment.dueDate?`موعد التسليم ${date(assignment.dueDate)}`:'بدون موعد محدد')}</small></div><span class="badge ${row.status==='missing'?'danger':row.status==='available'?'warn':'good'}">${row.status==='missing'?'لم يسلّم':row.status==='available'?'مطلوب':submission?esc(score(submission)):'غير مسجل'}</span></article>`;} ,'لا توجد واجبات مطلوبة لهذا الشهر.'),
      lectures:rows(report.study?.rows,row=>`<article class="profile-record-v688"><div><b>${esc(row.material?.title||row.progress?.title||'محاضرة')}</b><small>${esc(date(row.progress?.lastOpenedAt||row.material?.createdAt))}</small></div><span class="badge ${row.completed?'good':row.viewed?'warn':''}">${row.completed?'مكتملة':row.viewed?`تم فتحها · ${esc(row.progress?.percent||0)}%`:'متاحة ولم تُفتح'}</span></article>`,'لا توجد محاضرات متاحة لهذا الشهر.'),
      payments:rows(profile.monthlyPayments,row=>`<article class="profile-record-v688"><div><b>${esc(row.month||'دفعة شهرية')} · ${esc(row.course||student.grade||'')}</b><small>${esc(row.lastPaymentDate||row.academicYear||'')}</small></div><span class="badge ${row.status==='paid'?'good':row.status==='partial'?'warn':'danger'}">${row.status==='paid'?'مدفوع بالكامل':row.status==='partial'?`جزئي · متبقي ${esc(row.remainingAmount)}`:'غير مدفوع'}</span></article>`,'لا توجد دفعات في الفترة المحددة.'),
      reports:rows(profile.reportDeliveries,row=>`<article class="profile-record-v688"><div><b>تقرير ${esc(row.monthKey||'شهري')}</b><small>${esc(date(row.createdAt))} · ${esc(row.createdByEmail||'الإدارة')}</small></div><span class="badge good">فتح المشاركة على واتساب</span></article>`,'لم يتم تجهيز تقارير لولي الأمر من لوحة الإدارة بعد.'),
      motivation:(profile.motivationTransactions||[]).length?`<article class="profile-record-v688"><div><b>إجمالي الشهر</b><small>${esc(profile.motivationTransactions.length)} حركة · ${esc(report.motivation?.lastReason||'لا يوجد سبب أخير')}</small></div><span class="badge ${Number(report.motivation?.totalPoints)>=0?'good':'danger'}">${Number(report.motivation?.totalPoints)>=0?'+':''}${esc(report.motivation?.totalPoints??0)} نقطة</span></article>${rows(profile.motivationTransactions,row=>`<article class="profile-record-v688"><div><b>${esc(row.reason||'حركة تحفيز')}</b><small>${esc(date(row.createdAt))}${row.notes?` · ${esc(row.notes)}`:''}${row.reversed?' · تم عكس الحركة':''}</small></div><span class="badge ${Number(row.points)>=0?'good':'danger'}">${Number(row.points)>=0?'+':''}${esc(row.points)} نقطة</span></article>`,'')}`:empty('لا توجد حركات تحفيز لهذا الشهر.')
    };
    const noteSection=base.querySelector('#studentPrivateNoteForm')?.closest('section');
    if(noteSection){noteSection.dataset.profilePanel='notes';noteSection.classList.add('profile-panel-v688');noteSection.hidden=true;base.after(noteSection);}
    base.dataset.profilePanel='summary';base.classList.add('profile-panel-v688');
    base.insertAdjacentHTML('beforebegin',`<nav class="profile-tabs-v688" aria-label="أقسام ملف الطالب"><button type="button" class="active" data-profile-view="summary">نظرة عامة</button><button type="button" data-profile-view="activity">السجل الكامل · المتابعة</button><button type="button" data-profile-view="info">البيانات</button><button type="button" data-profile-view="attendance">الحضور</button><button type="button" data-profile-view="results">الامتحانات</button><button type="button" data-profile-view="homework">الواجبات ودرجاتها</button><button type="button" data-profile-view="lectures">المحاضرات</button><button type="button" data-profile-view="payments">الدفع</button><button type="button" data-profile-view="motivation">التحفيز الشهري</button><button type="button" data-profile-view="notes">الملاحظات</button><button type="button" data-profile-view="reports">تقارير ولي الأمر · التقرير الشهري</button></nav>${Object.entries(panels).map(([id,html])=>`<section class="profile-panel-v688" data-profile-panel="${id}" hidden>${html}</section>`).join('')}`);
    const reportsPanel=body.querySelector('[data-profile-panel="reports"]');
    reportsPanel?.insertAdjacentHTML('afterbegin',`<div class="profile-report-actions"><button type="button" class="small-btn report-action" data-profile-summary><span class="report-action-icon" aria-hidden="true">${icons.download}</span><span>تنزيل ملخص الصورة</span></button><button type="button" class="small-btn report-action report-action-primary" ${renderActionAttrs('printStudentReport',[String(student.studentCode||'')])}><span class="report-action-icon" aria-hidden="true">${icons.printer}</span><span>معاينة وطباعة التقرير</span></button><button type="button" class="small-btn report-action report-action-share" ${renderActionAttrs('sendParentMonthlyReport',[String(student.studentCode||'')],true)}><span class="report-action-icon" aria-hidden="true">${icons.send}</span><span>إرسال وتسجيل التواصل</span></button></div>`);
    const ensureReportPreview=()=>{if(reportsPanel&&!reportsPanel.querySelector('#adminStudentMonthlyReport')&&typeof parentMonthlyReportHTML==='function'){
      // Reuse the actual monthly report, without Parent-only controls or a second data fetch.
      const template=document.createElement('template');template.innerHTML=parentMonthlyReportHTML(report);
      const sheet=template.content.querySelector('.parent-report-sheet-v70');
      if(sheet){sheet.id='adminStudentMonthlyReport';sheet.classList.add('admin-monthly-report-preview');reportsPanel.querySelector('.profile-report-actions').after(sheet);}
      const history=document.createElement('h3');history.textContent='سجل مشاركة التقارير';sheet?.after(history);
    }};
    body.querySelectorAll('[data-profile-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.classList.contains('active'))));
    body.onclick=event=>{const summary=event.target.closest('[data-profile-summary]');if(summary&&body.contains(summary)){window.downloadMonthlyReportSummary?.(report,summary);return;}const button=event.target.closest('[data-profile-view]');if(!button||!body.contains(button))return;if(button.dataset.profileView==='reports')ensureReportPreview();body.querySelectorAll('[data-profile-view]').forEach(item=>{const active=item.dataset.profileView===button.dataset.profileView;item.classList.toggle('active',active);item.setAttribute('aria-pressed',String(active));});body.querySelectorAll('[data-profile-panel]').forEach(panel=>panel.hidden=panel.dataset.profilePanel!==button.dataset.profileView);};
  }
  window.editStudentBasics=function(code){closeUnifiedProfile();legacyEditStudent?.(code);};
  document.addEventListener('technominds:admin-context-change',()=>{attentionData=null;attentionLoadedAt=0;window.refreshAdminAttentionAlerts?.(true);});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.getElementById('unifiedStudentProfile')){closeUnifiedProfile();return;}if(event.key==='Escape'&&!document.getElementById('adminAttentionPanel')?.hidden)window.toggleAdminAttentionPanel(false);});
  document.addEventListener('DOMContentLoaded',()=>setTimeout(()=>{window.editStudent=openUnifiedStudentProfile;},0),{once:true});
})();
