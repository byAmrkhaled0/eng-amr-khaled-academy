(function(){
  'use strict';

  function connectLabels(){
    document.querySelectorAll('.field').forEach((field,index)=>{
      const label=field.querySelector(':scope > label');
      const control=field.querySelector('input:not([type="hidden"]),select,textarea');
      if(!label||!control)return;
      if(!control.id)control.id=`mf-field-${index+1}`;
      if(!label.htmlFor)label.htmlFor=control.id;
    });
    document.querySelectorAll('[data-star-input] button[data-rate]').forEach(button=>{
      const rate=Number(button.dataset.rate||0);
      button.setAttribute('aria-label',`${rate} ${rate===1?'نجمة':'نجوم'}`);
      button.setAttribute('aria-pressed',String(Number(button.parentElement?.querySelector('input')?.value||5)===rate));
      button.addEventListener('click',()=>{
        button.parentElement?.querySelectorAll('button[data-rate]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
      });
    });
    document.querySelectorAll('.theme-toggle').forEach(button=>{
      if(!button.getAttribute('aria-label'))button.setAttribute('aria-label','تغيير ألوان العرض');
    });
    const toast=document.getElementById('toast');
    if(toast){toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');}
  }

  function closePublicMenu(){document.body.classList.remove('v56-public-menu-open');document.documentElement.classList.remove('v56-public-menu-open');const drawer=document.querySelector('.v56-public-menu');if(drawer){drawer.__tmRestoreLogin?.();drawer.inert=true;drawer.setAttribute('aria-hidden','true');}const button=document.querySelector('.v56-site-menu-button');button?.setAttribute('aria-expanded','false');button?.focus();}

  function installPublicMobileMenu(){
    const navbar=document.querySelector('.site-header .navbar'),nav=navbar?.querySelector('.navlinks');
    if(!navbar||!nav||document.querySelector('.v56-site-menu-button'))return;
    const home=document.createComment('public navigation home');nav.before(home);
    const booking=navbar.querySelector('.tm-header-booking'),bookingHome=document.createComment('booking action home');booking?.before(bookingHome);
    navbar.insertAdjacentHTML('beforeend','<button class="v56-site-menu-button" type="button" aria-label="فتح قائمة الموقع" aria-expanded="false"><span></span><span></span><span></span></button>');
    document.body.insertAdjacentHTML('beforeend','<div class="v56-public-menu-backdrop" aria-hidden="true"></div><aside class="v56-public-menu" role="dialog" aria-modal="true" aria-hidden="true" inert aria-label="قائمة الموقع"><div class="v56-public-menu-head"><div><small>TECHNO MINDS</small><b>تعلّم وطبّق</b></div><button type="button" aria-label="إغلاق القائمة">×</button></div></aside>');
    const button=navbar.querySelector('.v56-site-menu-button'),drawer=document.querySelector('.v56-public-menu'),backdrop=document.querySelector('.v56-public-menu-backdrop');
    const login=navbar.querySelector('.tm-header-login'),loginHome=document.createComment('student login action home');login?.before(loginHome);drawer.__tmRestoreLogin=()=>{if(login&&login.parentElement===nav)loginHome.after(login);};
    const place=()=>{if(document.body.classList.contains('tm-resource-account-active')){if(nav.parentElement!==navbar)navbar.insertBefore(nav,navbar.querySelector('.header-actions'));return;}if(matchMedia('(max-width:1100px)').matches){if(nav.parentElement!==drawer)drawer.append(nav);if(booking&&booking.parentElement!==nav)nav.append(booking);}else{if(nav.parentElement===drawer)home.after(nav);if(booking&&booking.parentElement===nav)bookingHome.after(booking);if(document.body.classList.contains('v56-public-menu-open'))closePublicMenu();}};
    place();window.addEventListener('resize',place,{passive:true});
    button.addEventListener('click',()=>{if(document.body.classList.contains('v56-public-menu-open')){closePublicMenu();return;}place();document.body.classList.add('v56-public-menu-open');document.documentElement.classList.add('v56-public-menu-open');drawer.inert=false;drawer.setAttribute('aria-hidden','false');button.setAttribute('aria-expanded','true');drawer.querySelector('button').focus();});
    drawer.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closePublicMenu();}if(event.key==='Tab'){const items=[...drawer.querySelectorAll('button,a[href],summary')].filter(n=>n.getClientRects().length),first=items[0],last=items.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}});
    backdrop.addEventListener('click',closePublicMenu);drawer.querySelector('.v56-public-menu-head button').addEventListener('click',closePublicMenu);drawer.addEventListener('click',event=>{if(event.target.closest('a[href]'))closePublicMenu();});
  }

  function removeLegacyFloatingTools(){
    document.querySelectorAll('.floating-top-tools,.pro-scroll-top').forEach(tool=>tool.remove());
  }

  function installCleanScrollTop(){
    if(document.getElementById('v56ScrollTop'))return;
    document.body.insertAdjacentHTML('beforeend','<button id="v56ScrollTop" class="v56-scroll-top" type="button" aria-label="الرجوع لأول الصفحة"><svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></button>');
    const button=document.getElementById('v56ScrollTop');
    const update=()=>{const student=document.body.dataset.account==='student',page=document.scrollingElement;button.classList.toggle('show',student?window.scrollY>80&&page.scrollHeight-window.innerHeight-window.scrollY<=160:window.scrollY>320);};
    button.addEventListener('click',()=>window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));
    window.addEventListener('scroll',update,{passive:true});update();window.__tmPlaceMobileTools?.();
  }

  function installAdminDrawerActions(){
    // V60.5 restores these actions to the dedicated administration header.
    // Remove a cached legacy drawer block instead of creating duplicate buttons.
    document.querySelector('.v56-admin-drawer-actions')?.remove();
  }

  let adminStudentRows=[];
  let adminStudentVisible=60;
  function renderAdminStudentRows(){
    const normalized=adminStudentRows;
    const paid=normalized.filter(student=>adminPaymentStatus(student)==='paid').length;
    const unpaid=normalized.filter(student=>['unpaid','partial'].includes(adminPaymentStatus(student))).length;
    const manager=typeof currentStaff!=='undefined'&&['admin','teacher'].includes(currentStaff?.role);
    const visible=normalized.slice(0,adminStudentVisible);
    const cards=visible.map(student=>{
      const result=typeof calcStudentAdmin==='function'?calcStudentAdmin(student):{attendancePct:null,avg:null,homeworkPct:null,recitationPct:null};
      const metric=value=>value===null||value===undefined?'—':`${Number(value)}%`;
      const practical=result.practicalCompleted==null||result.practicalCount==null?'\u2014':`${result.practicalCompleted}/${result.practicalCount}`;
      const initial=String(student.name||'ط').trim().charAt(0)||'ط';
      const payment=adminPaymentStatus(student),paymentLabel=payment==='paid'?'تم الدفع':payment==='partial'?'دفع جزئي':payment==='unpaid'?'لم يتم الدفع':'جارٍ التحميل';
      return `<article class="v56-student-row">
        <div class="v56-student-identity"><span class="student-avatar">${safe(initial)}</span><div><b>${safe(student.name)}</b><small>${safe(student.group||'-')}</small></div></div>
        <div class="reference-student-code">${safe(student.studentCode)}</div><div class="reference-student-grade">${safe(student.grade||'-')}</div><div class="v56-student-kpis"><span class="badge ${payment==='paid'?'good':'warn'}">${paymentLabel}</span><span><small>الحضور</small><b>${metric(result.attendancePct)}</b></span><span><small>الدرجات</small><b title="متوسط نسب الامتحانات والواجبات المصححة؛ أحدث محاولة لكل نشاط">${result.gradeState==='loading'?'جارٍ التحميل':result.gradeState==='error'?'تعذر التحميل':metric(result.avg)}</b></span><span><small>التطبيق العملي</small><b>${practical}</b></span><span><small>الواجب</small><b>${metric(result.homeworkPct)}</b></span></div>
        <div class="v56-student-actions"><button class="small-btn primary" type="button" ${renderActionAttrs("editStudent",[String((student.studentCode)??'')])}>تعديل</button><button class="small-btn" type="button" ${renderActionAttrs("editStudent",[String((student.studentCode)??'')])}>الملف</button><details><summary class="small-btn" aria-label="إجراءات الطالب" title="إجراءات الطالب">•••</summary><div class="v56-action-menu"><button type="button" ${renderActionAttrs("editStudent",[String((student.studentCode)??'')])}>تعديل / الملف</button><button type="button" ${renderActionAttrs("openStudentGroupManager",[String((student.studentCode)??'')])}>نقل أو إضافة لمجموعة</button><button type="button" ${renderActionAttrs("quickPresent",[String((student.studentCode)??'')])}>تسجيل حضور</button><button type="button" ${renderActionAttrs("sendParentMonthlyReport",[String((student.studentCode)??'')],true)}>إرسال واتساب</button><button type="button" ${renderActionAttrs("copyStudentCodes",[String((student.studentCode)??'')])}>نسخ الكود الموحّد</button>${manager?`<button type="button" ${renderActionAttrs("regenerateStudentCode",[String((student.studentCode)??'')])}>تغيير الكود الموحّد</button><button class="danger" type="button" ${renderActionAttrs("deleteStudent",[String((student.studentCode)??'')])}>حذف الطالب</button>`:''}</div></details></div>
      </article>`;
    }).join('');
    const more=adminStudentVisible<normalized.length?`<button class="btn ghost full-width" type="button" onclick="showMoreAdminStudents()">عرض ${Math.min(60,normalized.length-adminStudentVisible)} طالب إضافي</button>`:'';
    return `<p class="section-desc">الدرجات تشمل الامتحانات والواجبات المصححة. تُحتسب أحدث محاولة لكل نشاط، ولا يدخل ما ينتظر التصحيح في المتوسط.</p><div class="v56-student-summary"><span><b>${normalized.length}</b><small>طالب مطابق</small></span><span><b>${paid}</b><small>تم الدفع</small></span><span><b>${unpaid}</b><small>غير مكتمل الدفع</small></span></div><div class="v56-student-list"><div class="reference-students-head" aria-hidden="true"><b>الطالب</b><b>الكود</b><b>المسار</b><b>الدرجات / الاشتراك</b><b>إجراءات</b></div>${cards||'<div class="empty-state"><h3>لا يوجد طلاب مطابقون</h3><p>غيّر البحث أو أضف طالبًا جديدًا.</p></div>'}${more}</div>`;
  }
  window.showMoreAdminStudents=function(){adminStudentVisible+=60;const box=document.getElementById('studentsTableBox');if(box)box.innerHTML=renderAdminStudentRows();if(typeof hydrateIcons==='function')hydrateIcons();};
  function applyAdminStudentList(){
    if(typeof studentsTable!=='function'||typeof normalizeStudent!=='function')return;
    studentsTable=function(rows){
      adminStudentRows=(rows||[]).map(normalizeStudent);adminStudentVisible=60;
      return renderAdminStudentRows();
    };
  }

  window.closeStudentGroupManager=function(){document.getElementById('studentGroupManager')?.remove();};
  window.openStudentGroupManager=function(code){
    const student=(adminData.students||[]).find(item=>String(item.studentCode||item.code)===String(code));
    if(!student)return aToast('تعذر العثور على الطالب');
    closeStudentGroupManager();
    const groups=(adminData.groups||[]).filter(group=>group.active!==false&&(typeof adminSameAcademic==='function'?adminSameAcademic(group.grade,student.grade):group.grade===student.grade));
    const unique=[];groups.forEach(group=>{if(group.name&&!unique.some(item=>item.name===group.name))unique.push(group);});
    if(student.group&&!unique.some(group=>group.name===student.group))unique.unshift({name:student.group,id:student.scheduleId||'',days:student.scheduleDays||'',startTime:student.scheduleStartTime||''});
    document.body.insertAdjacentHTML('beforeend',`<div class="v56-group-modal" id="studentGroupManager" role="dialog" aria-modal="true" aria-labelledby="studentGroupManagerTitle"><div class="v56-group-dialog"><div class="v56-group-dialog-head"><div><small>إدارة مجموعة الطالب</small><h3 id="studentGroupManagerTitle">${safe(student.name||student.studentName||'الطالب')}</h3></div><button type="button" onclick="closeStudentGroupManager()" aria-label="إغلاق">×</button></div><div class="v56-current-group"><span>المجموعة الحالية</span><b>${safe(student.group||'لم يتم تحديد مجموعة')}</b><small>${safe(student.grade||'')}</small></div><div class="field"><label for="studentNewGroup">اختار من مواعيد نفس المسار</label><select id="studentNewGroup"><option value="">اختار مجموعة</option>${unique.map(group=>`<option value="${safe(group.name)}" data-id="${safe(group.id||'')}" ${group.name===student.group?'selected':''}>${safe(group.name)}${group.days?` — ${safe(group.days)}`:''}${group.startTime?` — ${safe(typeof formatTime12==='function'?formatTime12(group.startTime):group.startTime)}`:''}</option>`).join('')}</select></div><div class="v56-group-dialog-actions"><button class="btn ghost" type="button" onclick="closeStudentGroupManager()">إلغاء</button><button class="btn primary" id="saveStudentGroupButton" type="button" ${renderActionAttrs("saveStudentGroupChange",[String((code)??'')])}>حفظ المجموعة</button></div></div></div>`);
  };
  window.saveStudentGroupChange=async function(code){
    const student=(adminData.students||[]).find(item=>String(item.studentCode||item.code)===String(code));
    const select=document.getElementById('studentNewGroup');
    if(!student||!select)return;
    const groupName=select.value;
    if(!groupName)return aToast('اختار مجموعة من مواعيد نفس المسار');
    const schedule=(adminData.groups||[]).find(group=>group.name===groupName&&group.active!==false);
    const before={group:student.group||'',scheduleId:student.scheduleId||'',scheduleDays:student.scheduleDays||'',scheduleStartTime:student.scheduleStartTime||'',scheduleEndTime:student.scheduleEndTime||'',updatedAt:student.updatedAt};
    const oldGroup=student.group||'بدون مجموعة';
    student.group=groupName;student.scheduleId=schedule?.id||'';student.scheduleDays=schedule?.days||'';student.scheduleStartTime=schedule?.startTime||'';student.scheduleEndTime=schedule?.endTime||'';student.updatedAt=new Date().toISOString();
    const button=document.getElementById('saveStudentGroupButton');if(button){button.disabled=true;button.classList.add('is-loading');}
    try{if(!window.MFCloud?.saveStudent)throw new Error('Student service unavailable');await window.MFCloud.saveStudent(student);saveData(adminData);aToast(`تم نقل الطالب من ${oldGroup} إلى ${groupName}`);closeStudentGroupManager();renderStudents();}
    catch(error){Object.assign(student,before);saveData(adminData);aToast(adminActionErrorMessage(error,'تعذر حفظ مجموعة الطالب.'));if(button){button.disabled=false;button.classList.remove('is-loading');}}
  };

  function enhanceStudentTools(){
    const section=document.querySelector('.admin-section');
    const form=document.getElementById('addStudentForm');
    const toolbar=document.querySelector('.admin-toolbar');
    if(!section||!form||!toolbar||section.querySelector('.v56-student-tools'))return;
    const head=section.querySelector(':scope > .section-head');
    const addPanel=form.parentElement;
    const reportPanel=section.querySelector('.monthly-report-help-v38');
    const importPanel=document.getElementById('studentImportTools');
    const legacyButton=[...(head?.querySelectorAll('button')||[])].find(button=>/ترقية الأكواد|توحيد الأكواد/.test(button.textContent));
    // Preserve every original header action; only the remapped code action moves into tools.
    if(legacyButton)legacyButton.hidden=true;
    [addPanel,reportPanel,importPanel].forEach(panel=>{if(panel){panel.hidden=true;panel.classList.add('v56-tool-panel');}});
    toolbar.classList.add('v56-student-filterbar');
    toolbar.insertAdjacentHTML('afterbegin','<div class="v56-filter-title"><span data-icon="search"></span><div><b>ابحث وصفّي الطلاب</b><small>اكتب الكود أو رقم ولي الأمر، ثم حدّد المسار والدفع والعام والترم.</small></div></div>');
    head?.insertAdjacentHTML('afterend',`<div class="v56-student-tools" aria-label="أدوات إدارة الطلاب">
      <button type="button" data-student-tool="add"><span class="iconbox" data-icon="user"></span><span><b>إضافة طالب</b><small>تسجيل وإصدار الكود الموحّد</small></span></button>
      <button type="button" data-student-tool="report"><span class="iconbox" data-icon="send"></span><span><b>تقارير الشهر</b><small>رسالة واتساب جاهزة</small></span></button>
      <button type="button" data-student-tool="import"><span class="iconbox" data-icon="file-text"></span><span><b>استيراد وتصدير</b><small>CSV وExcel</small></span></button>
      <button type="button" data-student-tool="upgrade"><span class="iconbox" data-icon="refresh-cw"></span><span><b>توحيد الأكواد</b><small>تحديث أي حساب قديم</small></span></button>
    </div>`);
    const panels={add:addPanel,report:reportPanel,import:importPanel};
    section.querySelectorAll('[data-student-tool]').forEach(button=>button.addEventListener('click',()=>{
      const key=button.dataset.studentTool;
      if(key==='upgrade'){legacyButton?.click();return;}
      const target=panels[key];if(!target)return;
      const willOpen=target.hidden;
      Object.values(panels).forEach(panel=>{if(panel)panel.hidden=true;});
      section.querySelectorAll('[data-student-tool]').forEach(item=>item.classList.remove('active'));
      target.hidden=!willOpen;
      if(willOpen){button.classList.add('active');target.scrollIntoView({behavior:'smooth',block:'nearest'});}
    }));
    if(typeof hydrateIcons==='function')hydrateIcons();
  }

  function installStudentPageEnhancement(){
    if(typeof renderStudents!=='function'||renderStudents.v56Enhanced)return;
    const base=renderStudents;
    renderStudents=function(){base();enhanceStudentTools();};
    renderStudents.v56Enhanced=true;
    if(document.getElementById('addStudentForm'))enhanceStudentTools();
  }

  function closeOpenMenus(event){
    if(event.target.closest('.v56-student-actions details'))return;
    document.querySelectorAll('.v56-student-actions details[open]').forEach(item=>item.removeAttribute('open'));
  }

  document.addEventListener('DOMContentLoaded',()=>{
    connectLabels();
    removeLegacyFloatingTools();
    installCleanScrollTop();
    installPublicMobileMenu();
    setTimeout(()=>{applyAdminStudentList();installStudentPageEnhancement();installAdminDrawerActions();},30);
    if(document.getElementById('adminRoot')){const adminMenuObserver=new MutationObserver(()=>{removeLegacyFloatingTools();installAdminDrawerActions();if(document.querySelector('.admin-command-header'))adminMenuObserver.disconnect();});
    adminMenuObserver.observe(document.getElementById('adminRoot'),{childList:true,subtree:true});}
    document.addEventListener('click',closeOpenMenus);
  });
})();
