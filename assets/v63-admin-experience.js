(function(){
  'use strict';
  let returnFocus=null;
  let serverSearchTimer=null;
  let studentsPageCursor=null,studentsPagingStarted=false;

  const closeStudentEditor=()=>{
    document.getElementById('v63StudentEditor')?.remove();
    returnFocus?.focus?.();returnFocus=null;
  };
  window.closeStudentEditorV63=closeStudentEditor;

  function groupOptionsFor(grade,selected){
    const options=(adminData.groups||[]).filter(group=>group.active!==false&&(!grade||adminSameAcademic(group.grade,grade)));
    return `<option value="">بدون مجموعة</option>${options.map(group=>`<option value="${safe(group.id||group.scheduleId||'')}" ${String(group.name||group.group||'')===String(selected)?'selected':''}>${safe(group.name||group.group||'')}</option>`).join('')}`;
  }

  const editStudentV63=async function(code){
    let student=(adminData.students||[]).find(item=>String(stCode(item))===String(code));
    if(!student||student._searchOnly){
      try{
        const context=window.adminWorkspaceContext?.()||{};
        const profile=await window.MFCloud.getStudentAdminProfile({studentCode:code,academicYear:context.academicYear,month:context.month});
        if(!profile?.student)return aToast('الطالب غير موجود');
        student={...student,...profile.student,_searchOnly:false};
        window.__tmRememberAdminStudent?.(student);
      }catch(error){return aToast(adminActionErrorMessage(error,'تعذر تحميل ملف الطالب.')); }
    }
    document.getElementById('v63StudentEditor')?.remove();returnFocus=document.activeElement;
    const context=window.adminWorkspaceContext?.()||{academicYear:student.academicYear||'',term:student.term||'الترم الأول'};
    document.body.insertAdjacentHTML('beforeend',`<div class="admin-action-modal show" id="v63StudentEditor"><div class="admin-action-dialog student-editor-v63" role="dialog" aria-modal="true" aria-labelledby="studentEditorTitle"><button class="modal-close" type="button" onclick="closeStudentEditorV63()" aria-label="إغلاق">×</button><span class="kicker">ملف الطالب</span><h2 id="studentEditorTitle">تعديل بيانات ${safe(stName(student))}</h2><form id="studentEditorFormV63" class="grid"><div class="grid grid-2"><label class="field"><span>اسم الطالب</span><input name="name" maxlength="100" value="${safe(stName(student))}" required></label><label class="field"><span>كود الطالب</span><input value="${safe(stCode(student))}" readonly></label></div><div class="grid grid-2"><label class="field"><span>هاتف الطالب</span><input name="studentPhone" inputmode="tel" maxlength="20" value="${safe(student.studentPhone||'')}"></label><label class="field"><span>هاتف ولي الأمر</span><input name="parentPhone" inputmode="tel" maxlength="20" value="${safe(student.parentPhone||'')}" required></label></div><div class="grid grid-2"><label class="field"><span>المسار</span><select name="grade">${GRADES.map(grade=>`<option ${adminSameAcademic(grade,student.grade)?'selected':''}>${safe(grade)}</option>`).join('')}</select></label><label class="field"><span>المجموعة</span><select name="scheduleId">${groupOptionsFor(student.grade,student.group)}</select></label></div><div class="grid grid-2"><label class="field"><span>العام الدراسي</span><input name="academicYear" maxlength="20" value="${safe(student.academicYear||context.academicYear)}" required></label><label class="field"><span>الترم</span><select name="term"><option ${String(student.term||context.term)==='الترم الأول'?'selected':''}>الترم الأول</option><option ${String(student.term||context.term)==='الترم الثاني'?'selected':''}>الترم الثاني</option></select></label></div><label class="field"><span>ملاحظات المدرس</span><textarea name="notes" maxlength="3000" rows="4">${safe(student.notes||'')}</textarea></label><label class="option-card"><input name="active" type="checkbox" ${student.active!==false?'checked':''}> حساب الطالب نشط</label><div class="form-state" id="studentEditorStateV63" aria-live="polite"></div><div class="booking-step-actions"><button class="btn ghost" type="button" onclick="closeStudentEditorV63()">إلغاء</button><button class="btn primary" type="submit">حفظ البيانات</button></div></form><section class="motivation-admin-v63"><div><span class="kicker">تحفيز مستقل عن الدرجات</span><h3>نقاط التحفيز الشهرية</h3><p>الإضافة والخصم لا يغيران متوسط الواجبات أو الامتحانات.</p></div><div class="motivation-balance-v63" id="motivationBalanceV63">جارٍ تحميل الرصيد…</div><form id="motivationFormV63" class="grid"><div class="grid grid-2"><label class="field"><span>الشهر</span><input name="month" value="${safe(context.month||student.month||'')}" maxlength="40" required></label><label class="field"><span>النقاط (+ إضافة / - خصم)</span><input name="points" type="number" inputmode="numeric" min="-1000" max="1000" step="1" required></label></div><label class="field"><span>السبب</span><select name="reason" required><option value="">اختر السبب</option><option>حضور منتظم</option><option>حل الواجب</option><option>تفوق في الامتحان</option><option>مشاركة داخل الحصة</option><option>التطبيق العملي</option><option>الالتزام والسلوك</option><option>مساعدة الزملاء</option><option>سبب إضافي</option></select></label><label class="field"><span>ملاحظة اختيارية</span><textarea name="motivationNotes" rows="2" maxlength="800"></textarea></label><div class="form-state" id="motivationStateV63" aria-live="polite"></div><button class="btn primary" type="submit">تسجيل حركة النقاط</button></form><div id="motivationHistoryV63" class="motivation-history-v63"></div></section></div></div>`);
    document.querySelector('#v63StudentEditor .motivation-admin-v63')?.insertAdjacentHTML('beforebegin',`<section class="student-unified-profile-v637"><div class="student-profile-toolbar-v637"><div><span class="kicker">السجل الموحد</span><h3>متابعة الشهر المحدد</h3></div><div><input id="studentProfileMonthV637" value="${safe(context.month||student.month||'')}" aria-label="الشهر"><button class="btn ghost" id="studentMonthlyReportV637" type="button">نسخ التقرير الشهري</button></div></div><nav class="student-profile-tabs-v637"><button type="button" class="active" data-profile-tab="summary">الملخص</button><button type="button" data-profile-tab="attendance">الحضور</button><button type="button" data-profile-tab="grades">الدرجات</button><button type="button" data-profile-tab="homeworks">الواجبات</button><button type="button" data-profile-tab="payments">الدفع</button></nav><div id="studentUnifiedProfileBodyV637" class="student-profile-body-v637"><div class="portal-loading"><span></span><b>جارٍ تحميل سجل الطالب…</b></div></div></section>`);
    const form=document.getElementById('studentEditorFormV63'),grade=form.elements.grade,group=form.elements.scheduleId;
    grade.onchange=()=>{group.innerHTML=groupOptionsFor(grade.value,'');};
    form.onsubmit=async event=>{
      event.preventDefault();const button=form.querySelector('[type="submit"]'),state=document.getElementById('studentEditorStateV63'),values=Object.fromEntries(new FormData(form).entries()),selectedGroup=(adminData.groups||[]).find(item=>String(item.id||item.scheduleId||'')===String(values.scheduleId||''));
      const updated={...student,name:String(values.name||'').trim(),studentName:String(values.name||'').trim(),studentPhone:phoneDigits(values.studentPhone),parentPhone:phoneDigits(values.parentPhone),grade:values.grade,group:selectedGroup?.name||selectedGroup?.group||'',groupId:selectedGroup?.id||'',scheduleId:selectedGroup?.id||selectedGroup?.scheduleId||'',scheduleDays:selectedGroup?.days||'',scheduleStartTime:selectedGroup?.startTime||'',scheduleEndTime:selectedGroup?.endTime||'',groupAssignmentPending:!selectedGroup,academicYear:values.academicYear,term:values.term,notes:String(values.notes||'').trim(),active:form.elements.active.checked};
      if(!updated.name||updated.parentPhone.length<10){state.className='form-state error';state.textContent='اكتب اسم الطالب ورقم ولي أمر صحيحًا.';return;}
      button.disabled=true;button.classList.add('is-loading');state.className='form-state loading';state.textContent='جارٍ حفظ بيانات الطالب…';
      try{if(!window.MFCloud?.saveStudent)throw new Error('Student service unavailable');await window.MFCloud.saveStudent(updated);Object.assign(student,updated);adminRosterState.upsert(student);adminPaymentPeriods.signature='';saveData(adminData);state.className='form-state success';state.textContent='تم حفظ البيانات بنجاح.';aToast('تم تحديث بيانات الطالب');setTimeout(()=>{closeStudentEditor();renderStudents();},350);}
      catch(error){state.className='form-state error';state.textContent=adminActionErrorMessage(error,'تعذر حفظ بيانات الطالب. احتفظنا بالقيم للمحاولة مرة أخرى.');}
      finally{button.disabled=false;button.classList.remove('is-loading');}
    };
    const balance=document.getElementById('motivationBalanceV63'),history=document.getElementById('motivationHistoryV63'),motivationForm=document.getElementById('motivationFormV63');
    history.insertAdjacentHTML('afterend','<details class="motivation-leaderboard-v637"><summary>ترتيب التحفيز في المجموعة</summary><div id="motivationLeaderboardV637">افتح لعرض الترتيب الشهري.</div></details>');
    const renderMotivation=data=>{const summaries=data?.summaries||[],transactions=data?.transactions||[],selected=motivationForm.elements.month.value,current=summaries.find(row=>String(row.academicYear)===String(form.elements.academicYear.value)&&String(row.month)===String(selected));balance.innerHTML=`<b>${safe(current?.totalPoints||0)} نقطة</b><small>نقاط يدوية · ${safe(selected||'الشهر المحدد')}</small>`;history.innerHTML=transactions.length?transactions.slice(0,12).map(row=>`<article><b class="${Number(row.points)>=0?'positive':'negative'}">${Number(row.points)>=0?'+':''}${safe(row.points)}</b><span>${safe(row.reason)}<small>${safe(row.month)} · ${safe(row.academicYear)}</small></span>${row.reversed||row.reversalOf?'':`<button class="small-btn ghost" type="button" data-reverse-motivation="${safe(row.id)}">تراجع</button>`}</article>`).join(''):'<p>لا توجد حركات تحفيز مسجلة لهذا الطالب.</p>';history.querySelectorAll('[data-reverse-motivation]').forEach(button=>button.onclick=async()=>{if(!confirm('سيتم إنشاء حركة عكسية مسجلة، ولن تُحذف الحركة الأصلية. متابعة؟'))return;button.disabled=true;try{await window.MFCloud.reverseStudentMotivationTransaction({transactionId:button.dataset.reverseMotivation,reason:'تصحيح حركة تحفيز من لوحة الإدارة',requestId:`reverse-${Date.now()}-${Math.random().toString(36).slice(2)}`});aToast('تم إنشاء حركة عكسية مسجلة');await loadMotivation();}catch(error){aToast(adminActionErrorMessage(error,'تعذر التراجع عن الحركة.'));}finally{button.disabled=false;}});};
    const loadMotivation=async()=>{try{renderMotivation(await window.MFCloud.getStudentMotivationAdmin(stCode(student)));}catch(error){balance.textContent=adminActionErrorMessage(error,'تعذر تحميل نقاط التحفيز.');}};
    motivationForm.elements.month.addEventListener('change',loadMotivation);
    const leaderboardDetails=document.querySelector('.motivation-leaderboard-v637');leaderboardDetails.addEventListener('toggle',async()=>{if(!leaderboardDetails.open)return;const box=document.getElementById('motivationLeaderboardV637');box.innerHTML='جارٍ تحميل الترتيب…';try{const rows=await window.MFCloud.getMotivationLeaderboardAdmin({academicYear:form.elements.academicYear.value,month:motivationForm.elements.month.value,grade:form.elements.grade.value,scheduleId:form.elements.scheduleId.value});box.innerHTML=rows.length?rows.slice(0,20).map(row=>`<article><b>${safe(row.rank)}. ${safe(row.studentName)}</b><span>${safe(row.totalPoints)} نقطة</span></article>`).join(''):'لا توجد نقاط في هذا الشهر.';}catch(error){box.textContent=adminActionErrorMessage(error,'تعذر تحميل الترتيب.');}});
    motivationForm.onsubmit=async event=>{event.preventDefault();const button=motivationForm.querySelector('button[type="submit"]'),state=document.getElementById('motivationStateV63'),points=Number(motivationForm.elements.points.value);if(!Number.isInteger(points)||points===0){state.className='form-state error';state.textContent='اكتب عدد نقاط صحيحًا موجبًا للإضافة أو سالبًا للخصم.';return;}const fingerprint=JSON.stringify([stCode(student),form.elements.academicYear.value,motivationForm.elements.month.value,points,motivationForm.elements.reason.value,motivationForm.elements.motivationNotes.value]);if(motivationForm.dataset.motivationFingerprint!==fingerprint){motivationForm.dataset.motivationFingerprint=fingerprint;motivationForm.dataset.motivationRequestId=`mot-${Date.now()}-${Math.random().toString(36).slice(2)}`;}button.disabled=true;button.classList.add('is-loading');state.className='form-state loading';state.textContent='جارٍ تسجيل الحركة…';try{await window.MFCloud.addStudentMotivationPoints({studentCode:stCode(student),academicYear:form.elements.academicYear.value,month:motivationForm.elements.month.value,points,reason:motivationForm.elements.reason.value,notes:motivationForm.elements.motivationNotes.value,requestId:motivationForm.dataset.motivationRequestId});delete motivationForm.dataset.motivationRequestId;delete motivationForm.dataset.motivationFingerprint;state.className='form-state success';state.textContent='تم تسجيل حركة التحفيز دون تغيير الدرجات الأكاديمية.';motivationForm.elements.points.value='';motivationForm.elements.motivationNotes.value='';await loadMotivation();}catch(error){state.className='form-state error';state.textContent=adminActionErrorMessage(error,'تعذر تسجيل النقاط.');}finally{button.disabled=false;button.classList.remove('is-loading');}};
    loadMotivation();
    const profileBody=document.getElementById('studentUnifiedProfileBodyV637'),profileMonth=document.getElementById('studentProfileMonthV637');let profileData=null,profileTab='summary';
    const rowList=(rows,emptyText)=>rows?.length?rows.slice(0,30).map(row=>`<article><b>${safe(row.title||row.examTitle||row.homeworkTitle||row.month||row.date||row.reason||'سجل')}</b><span>${safe(row.date||row.submittedAt||row.createdAt||'')} · ${safe(row.status||(row.score??''))}</span></article>`).join(''):`<p>${emptyText}</p>`;
    const renderProfile=()=>{if(!profileData)return;const st=profileData.student||{},results=profileData.results||profileData.grades||[],summary=`<div class="profile-summary-grid-v637"><span><b>${safe((profileData.attendance||[]).length)}</b> حصص</span><span><b>${safe(results.filter(row=>row.score!==null&&row.score!==undefined).length)}</b> نتائج</span><span><b>${safe((profileData.homeworks||[]).length)}</b> واجبات</span><span><b>${safe((profileData.monthlyPayments||[]).length)}</b> دفعات</span></div><p>${safe(st.notes||'لا توجد ملاحظات.')}</p>`;const map={summary,attendance:rowList(profileData.attendance,'لا يوجد حضور في الفترة المحددة.'),grades:rowList(results,'لا توجد نتائج في الفترة المحددة.'),homeworks:rowList(profileData.homeworks,'لا توجد واجبات في الفترة المحددة.'),payments:rowList(profileData.monthlyPayments,'لا توجد دفعات في الفترة المحددة.')};profileBody.innerHTML=map[profileTab]||summary;};
    const loadProfile=async()=>{profileBody.innerHTML='<div class="portal-loading"><span></span><b>جارٍ تحميل السجل…</b></div>';try{profileData=await window.MFCloud.getStudentAdminProfile({studentCode:stCode(student),academicYear:form.elements.academicYear.value,month:profileMonth.value});renderProfile();}catch(error){profileBody.textContent=adminActionErrorMessage(error,'تعذر تحميل السجل الموحد.');}};
    document.querySelectorAll('[data-profile-tab]').forEach(button=>button.onclick=()=>{document.querySelectorAll('[data-profile-tab]').forEach(item=>item.classList.toggle('active',item===button));profileTab=button.dataset.profileTab;renderProfile();});profileMonth.addEventListener('change',loadProfile);
    document.getElementById('studentMonthlyReportV637').onclick=async()=>{if(!profileData)await loadProfile();const st=profileData?.student||student,monthly=profileData?.monthlyReport;if(!monthly){aToast('تعذر تحميل التقرير الشهري الموحد.');return;}const number=value=>value===null||value===undefined?'—':value,percentage=value=>value===null||value===undefined?'—':`${value}%`;const report=`تقرير الطالب: ${stName(st)}\nالشهر: ${monthly.monthKey||profileMonth.value}\nالحضور: ${number(monthly.attendance?.present)} من ${number(monthly.attendance?.required)}\nنسبة الحضور: ${percentage(monthly.attendance?.percentage)}\nمتوسط النتائج: ${percentage(monthly.results?.average)}\nالواجبات: ${number(monthly.homework?.submittedRequired)} من ${number(monthly.homework?.required)}\nحالة الدفع: ${monthly.payment?.status||'غير مسجل'}\nنقاط التحفيز: ${number(monthly.motivation?.totalPoints)}\nملاحظات: ${st.notes||'لا توجد'}`;await navigator.clipboard.writeText(report);aToast('تم نسخ التقرير الشهري');};
    loadProfile();
    document.querySelector('#v63StudentEditor input[name="name"]')?.focus();
  };

  const searchGeneration=window.TMAdminRoster.latestRequest();
  let filters={query:'',grade:'all',pay:'all',year:'all',term:'all'},remoteRows=[],nextCursor=null;
  window.__tmRememberAdminStudent=row=>{
    const code=String(stCode(row)),students=adminData.students||(adminData.students=[]);
    const index=students.findIndex(student=>String(stCode(student))===code);
    const merged=adminRosterState.mergeStudentRecord(index<0?undefined:students[index],row);
    adminRosterState.remember([merged]);
    if(index<0)students.push(merged);else students[index]=merged;
  };
  const hasStudentFilter=()=>filters.year!=='all'||['studentSearchAdmin','studentGradeAdmin','studentPayAdmin','studentTermAdmin'].some(id=>{
    const value=document.getElementById(id)?.value||'';return id==='studentSearchAdmin'?!!value.trim():!!value&&value!=='all';
  });
  const syncPaging=()=>{const button=document.getElementById('loadMoreStudentsV637');if(button)button.closest('.student-pagination-v637').hidden=hasStudentFilter();};
  const serverStudentSearch=(cursor=null)=>{
    const inputNow=document.getElementById('studentSearchAdmin');
    if(inputNow)filters={query:inputNow.value.trim(),grade:document.getElementById('studentGradeAdmin')?.value||'all',
      pay:document.getElementById('studentPayAdmin')?.value||'all',year:document.getElementById('studentYearAdmin')?.value||'all',
      term:document.getElementById('studentTermAdmin')?.value||'all'};
    syncPaging();
    clearTimeout(serverSearchTimer);
    const generation=searchGeneration.next();
    serverSearchTimer=setTimeout(async()=>{
      const input=document.getElementById('studentSearchAdmin'),box=document.getElementById('studentsTableBox');
      if(!box||!input)return;
      const current=()=>searchGeneration.isCurrent(generation)&&box.isConnected;
      const remote=filters.query.length>=2||filters.grade!=='all'||filters.pay!=='all'||filters.year!=='all'||filters.term!=='all';
      if(!remote){
        remoteRows=[];nextCursor=null;adminRosterState.rememberSearch([]);
        box.innerHTML=studentsTable((adminData.students||[]).map(normalizeStudent));hydrateIcons();loadAdminPaymentStatuses();return;
      }
      if(!cursor)box.innerHTML='<div class="portal-loading"><span></span><b>بحث في جميع الطلاب…</b></div>';
      try{
        const context=window.adminWorkspaceContext?.()||{};
        const result=await window.MFCloud.searchStudentsAdmin({paged:true,query:filters.query,grade:filters.grade==='all'?'':filters.grade,
          paymentStatus:filters.pay,studentYear:filters.year,term:filters.term,academicYear:context.academicYear,month:context.month,cursor});
        if(!current())return;
        remoteRows=cursor?[...new Map([...remoteRows,...result.rows].map(row=>[stCode(row),row])).values()]:result.rows;
        nextCursor=result.nextCursor;adminRosterState.rememberSearch(remoteRows);
        box.innerHTML=studentsTable(remoteRows)+(nextCursor?'<button class="btn ghost" type="button" data-student-search-more>الصفحة التالية</button>':'')+
          (result.incompleteExact?'<p role="status">نتائج الهاتف كثيرة. استخدم كود الطالب لتحديده.</p>':'');
        box.querySelector('[data-student-search-more]')?.addEventListener('click',()=>serverStudentSearch(nextCursor));hydrateIcons();
      }catch(error){if(current()){box.innerHTML='<p role="alert">تعذر البحث. حاول مرة أخرى.</p>';const retry=document.createElement('button');retry.type='button';retry.textContent='إعادة المحاولة';retry.onclick=()=>serverStudentSearch(cursor);box.append(retry);}}
    },cursor?0:260);
  };
  // Delegate at capture time so earlier renderer versions cannot repaint
  // payment-filtered results from the partial local roster.
  for(const type of ['input','change'])document.addEventListener(type,event=>{
    if(!event.target.matches?.('#studentSearchAdmin,#studentGradeAdmin,#studentPayAdmin,#studentYearAdmin,#studentTermAdmin'))return;
    event.stopImmediatePropagation();serverStudentSearch();
  },true);
  // Search results are transient. Fetch the complete authorized record before
  // any action can mutate it, without merging search projections into the roster.
  document.addEventListener('click',async event=>{
    const button=event.target.closest('#studentsTableBox [data-tm-action]');
    if(!button)return;
    let code;try{code=String(JSON.parse(button.dataset.tmArgs||'[]')[0]||'');}catch(_){return;}
    if(!adminRosterState.searchRow(code)||(adminData.students||[]).some(row=>String(stCode(row))===code))return;
    event.preventDefault();event.stopImmediatePropagation();button.disabled=true;
    const ticket=adminRosterState.ticket();
    try{
      const context=window.adminWorkspaceContext?.()||{},profile=await window.MFCloud.getStudentAdminProfile({studentCode:code,academicYear:context.academicYear,month:context.month});
      if(!profile?.student||ticket!==adminRosterState.ticket()||!button.isConnected)return;
      window.__tmRememberAdminStudent({...profile.student,_searchOnly:false});button.disabled=false;button.click();
    }catch(error){aToast(adminActionErrorMessage(error,'تعذر تحميل ملف الطالب.'));}
    finally{button.disabled=false;}
  },true);
  const restoreFilters=()=>{
    const q=document.getElementById('studentSearchAdmin'),g=document.getElementById('studentGradeAdmin'),p=document.getElementById('studentPayAdmin');
    if(!q||!g||!p)return;
    q.value=filters.query;g.value=filters.grade;p.value=filters.pay;
    const year=document.getElementById('studentYearAdmin'),term=document.getElementById('studentTermAdmin');
    if(year)year.value=filters.year;if(term)term.value=filters.term;
    // Older workspace renderers also bind local filters. Own these events so
    // a stale local handler cannot replace a completed authoritative search.
    for(const control of [q,g,p,year,term])if(control){
      const handle=event=>{event.stopImmediatePropagation();serverStudentSearch();};
      control.addEventListener('input',handle,true);control.addEventListener('change',handle,true);
    }
    if(filters.query||filters.grade!=='all'||filters.pay!=='all'||filters.year!=='all'||filters.term!=='all')serverStudentSearch();
  };
  const installOverviewNotifications=()=>{if(window.__renderOverviewV637Base||typeof window.renderOverview!=='function')return;window.__renderOverviewV637Base=window.renderOverview;window.renderOverview=function(){window.__renderOverviewV637Base();const root=document.getElementById('adminContent'),items=(adminData.adminNotifications||[]).slice(0,12);if(!root)return;const metrics=root.querySelector('.admin-home-activity')||root.querySelector('.admin-home-widgets')||root.querySelector('.admin-metric-grid'),target=metrics||root;target.insertAdjacentHTML(metrics?'beforeend':'afterbegin',`<section class="card admin-notifications-v637 admin-notifications-v68 ${items.length?'has-items':'is-empty'}"><div><span class="kicker">تحديثات لحظية</span><h3>تسليمات ومحاولات جديدة</h3></div><button class="small-btn ghost" id="readAdminNotificationsV637" type="button" ${items.length?'':'hidden'}>تحديد الكل كمقروء</button><div>${items.length?items.map(item=>`<button type="button" data-notification-section="${item.type==='homework'?'assignments':item.type==='exam'?'exams':'students'}" class="${item.read?'read':''}"><b>${safe(item.title)}</b><span>${safe(item.studentName||item.studentCode||'طالب')}</span></button>`).join(''):'<p><span data-icon="check-circle"></span> لا توجد تحديثات جديدة الآن.</p>'}</div></section>`);root.querySelectorAll('[data-notification-section]').forEach(button=>button.onclick=()=>goAdminSection(button.dataset.notificationSection));const readButton=document.getElementById('readAdminNotificationsV637');if(readButton)readButton.onclick=()=>{(adminData.adminNotifications||[]).forEach(item=>item.read=true);saveData(adminData);renderOverview();};hydrateIcons();};};
  const install=()=>{installOverviewNotifications();window.editStudent=editStudentV63;window.refreshStudentsTable=serverStudentSearch;if(!window.__renderStudentsV637Base&&typeof window.renderStudents==='function'){window.__renderStudentsV637Base=window.renderStudents;window.renderStudents=function(){window.__renderStudentsV637Base();restoreFilters();const box=document.getElementById('studentsTableBox');if(!box)return;box.insertAdjacentHTML('afterend','<div class="student-pagination-v637"><button class="btn ghost" id="loadMoreStudentsV637" type="button">تحميل طلاب أقدم</button><small>يتم تحميل الصفحات عند الطلب للحفاظ على سرعة اللوحة.</small></div>');syncPaging();document.getElementById('loadMoreStudentsV637').onclick=async event=>{const button=event.currentTarget;if(hasStudentFilter())return;button.disabled=true;button.classList.add('is-loading');try{const ticket=adminRosterState.ticket();let page=await window.MFCloud.getAdminCollectionPage({collection:'students',pageSize:100,cursor:studentsPagingStarted?studentsPageCursor:null});if(ticket!==adminRosterState.ticket()||hasStudentFilter()||!button.isConnected)return;studentsPagingStarted=true;studentsPageCursor=page.nextCursor;const map=new Map((adminData.students||[]).map(row=>[stCode(row),row]));adminRosterState.remember(page.rows||[],ticket);(page.rows||[]).forEach(row=>map.set(stCode(row),window.TMAdminRoster.mergeStudentRecord(map.get(stCode(row)),row)));adminData.students=[...map.values()];saveData(adminData);document.getElementById('studentsTableBox').innerHTML=studentsTable(adminData.students.map(normalizeStudent));hydrateIcons();if(!studentsPageCursor){button.textContent='تم تحميل جميع الطلاب';button.disabled=true;return;}aToast(`تم تحميل ${(page.rows||[]).length} طالب`);}catch(error){aToast(adminActionErrorMessage(error,'تعذر تحميل الصفحة التالية.'));}finally{button.classList.remove('is-loading');if(studentsPageCursor)button.disabled=false;}};};}};
  install();
  document.addEventListener('DOMContentLoaded',()=>setTimeout(install,0));

  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.getElementById('v63StudentEditor'))closeStudentEditor();});
})();
