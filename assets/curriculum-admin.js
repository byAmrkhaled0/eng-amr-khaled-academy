(function(){
  'use strict';
  const safe=value=>String(value??'').replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
  const sections=[
    ['lectures','هيكل المحاضرات'],['lecture_materials','ملفات المحاضرات'],['question_banks','بنوك الأسئلة'],
    ['bank_questions','أسئلة البنك'],['teacher_files','ملفات المدرس']
  ];
  let active='lectures',rows=[],cursor=null,hasMore=false,editing=null,treeView=true,loadEpoch=0,openEditor=null,pageScope='';
  const importTransfers=new Set();

  const gradeOptions='<option value="">اختر الصف</option><option>أولى ثانوي بكالوريا</option><option>تانية ثانوي بكالوريا</option><option>أساسيات برمجة</option>';
  const termOptions='<option value="">اختر الترم</option><option>الترم الأول</option><option>الترم الثاني</option>';
  const groupsForGrade=grade=>(typeof adminData!=='undefined'&&Array.isArray(adminData.groups)?adminData.groups:[]).filter(group=>group.active!==false&&(!grade||typeof window.adminSameAcademic!=='function'||window.adminSameAcademic(group.grade,grade)));
  const groupOptions=(grade,selected='')=>`<option value="">كل المجموعات</option>${groupsForGrade(grade).map(group=>`<option value="${safe(group.name||group.group||'')}" data-schedule-id="${safe(group.id||group.scheduleId||'')}" ${String(group.name||group.group||'')===String(selected)?'selected':''}>${safe(group.name||group.group||'')}</option>`).join('')}`;

  function shell(){
    return `<div class="section-head"><div><span class="kicker">مكتبة المنهج</span><h2>المنهج وبنك الأسئلة</h2><p class="section-desc">نظّم هيكل المنهج وملفات المحاضرات والأسئلة. التسليم والتصحيح يتمان من قسمي الواجبات والاختبارات.</p></div><button class="btn primary" type="button" data-new-content>إضافة محتوى</button></div>
    <div class="curriculum-admin-tabs">${sections.map(item=>`<button type="button" class="${item[0]===active?'active':''}" data-content-section="${item[0]}">${item[1]} <small data-section-count="${item[0]}"></small></button>`).join('')}</div>
    <div class="card curriculum-admin-toolbar"><input type="search" id="curriculumSearch" placeholder="بحث بالعنوان" aria-label="بحث بالعنوان"><select id="curriculumGradeFilter" aria-label="فلترة حسب الصف">${gradeOptions}<option value="all">كل الصفوف</option></select><select id="curriculumTermFilter" aria-label="فلترة حسب الترم">${termOptions}<option value="all">كل الترمات</option></select><select id="curriculumDirection" aria-label="الترتيب"><option value="asc">تصاعدي</option><option value="desc">تنازلي</option></select><button class="btn ghost" type="button" data-apply-filter>تطبيق</button></div>
    <button type="button" class="small-btn" data-content-view aria-pressed="${treeView}">عرض حسب الصف والترم والوحدة</button><div id="curriculumAdminList"><div class="skeleton" style="height:240px"></div></div>
    <div class="pagination-actions"><button class="btn ghost" type="button" data-load-more hidden>تحميل المزيد</button></div>
    <details class="card curriculum-import"><summary>استيراد ملفات المنهج</summary><div class="reference-import-body"><p>ارفع عدة ملفات PDF أو Word أو صور بحد أقصى 15MB للملف. يتم استخراج رقم المحاضرة من اسم الملف ويمكن مراجعة البيانات قبل الحفظ.</p><div class="grid three"><select id="importGrade">${gradeOptions}</select><select id="importTerm">${termOptions}</select><input id="importUnit" placeholder="اسم/معرّف الوحدة"></div><label class="btn ghost file-button">اختيار الملفات<input id="curriculumBulkFiles" type="file" multiple accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp" hidden></label><div id="curriculumImportPreview"></div></div></details>
    <details class="card curriculum-migration curriculum-maintenance"><summary><span><b>أدوات الصيانة والترحيل</b><small>استخدمها فقط عند استيراد أو ترحيل محتوى قديم.</small></span></summary><div class="admin-detail-body"><p>الفحص التجريبي لا يكتب أو يحذف أي بيانات. التنفيذ قابل للإعادة ويمنع التكرار.</p><button class="btn ghost" type="button" data-migration-dry>فحص Dry Run</button><button class="btn primary" type="button" data-migration-apply>تنفيذ الترحيل</button><pre id="curriculumMigrationResult" aria-live="polite"></pre></div></details>`;
  }

  function list(){
    const query=(document.getElementById('curriculumSearch')?.value||'').trim().toLowerCase();
    const filtered=rows.filter(item=>!query||String(item.title||'').toLowerCase().includes(query));
    const box=document.getElementById('curriculumAdminList');if(!box)return;
    const record=item=>`<article class="curriculum-admin-row"><div><small>${safe(item.grade||'')} · ${safe(item.term||'')} · رقم ${Number(item.lectureNumber||item.order||0)}</small><h3>${safe(item.title)}</h3><p>${safe(item.description||'')}</p></div><span class="badge ${item.status==='published'?'good':item.status==='hidden'?'danger':'warn'}">${item.status==='published'?'منشور':item.status==='hidden'?'مخفي':'مسودة'}</span><div class="mobile-actions">${active==='lectures'?`<button class="small-btn" type="button" data-summary-manage data-summary-collection="lectures" data-summary-id="${safe(item.id)}">صورة الملخص</button>`:''}<button class="small-btn" type="button" data-edit-content="${safe(item.id)}">تعديل</button><button class="small-btn" type="button" data-copy-content="${safe(item.id)}">نسخ</button><button class="small-btn danger" type="button" data-delete-content="${safe(item.id)}">حذف</button></div></article>`;
    const groups=new Map();
    for(const item of filtered){
      const labels=[item.grade||'بدون صف محدد',item.term||'بدون ترم محدد',item.unitTitle||item.unitId||'غير مرتبط بوحدة'];
      const key=JSON.stringify(labels);if(!groups.has(key))groups.set(key,{labels,items:[]});groups.get(key).items.push(item);
    }
    const listing=active==='lectures'&&treeView?[...groups.values()].map(group=>`<details class="curriculum-workspace-branch" open><summary>${group.labels.map(safe).join(' / ')} <span class="badge">${group.items.length}</span></summary><div>${group.items.map(record).join('')}</div></details>`).join(''):filtered.map(record).join('');
    box.innerHTML=filtered.length?`<div class="curriculum-admin-list">${listing}</div>`:'<div class="empty-state"><h3>لا يوجد محتوى مطابق</h3><p>ابدأ بإضافة أول عنصر أو غيّر الفلاتر.</p></div>';
    bindRows();
  }

  async function load(append=false){
    const box=document.getElementById('curriculumAdminList');if(!box)return;
    const request=++loadEpoch,collection=active,more=document.querySelector('[data-load-more]');
    if(more)more.disabled=true;if(!append)box.innerHTML='<div class="skeleton" role="status" style="height:240px"></div>';
    const current=()=>request===loadEpoch&&collection===active&&box.isConnected&&document.getElementById('curriculumAdminList')===box;
    try{
      const grade=document.getElementById('curriculumGradeFilter')?.value,term=document.getElementById('curriculumTermFilter')?.value;
      const direction=document.getElementById('curriculumDirection')?.value||'asc',scope=JSON.stringify([collection,grade,term,direction]);if(append&&scope!==pageScope)append=false;pageScope=scope;
      const result=await window.MFCloud.listCurriculumAdmin({collection,pageSize:20,cursor:append?cursor:null,direction,grade:grade&&grade!=='all'?grade:'',term:term&&term!=='all'?term:''});
      if(!current())return;rows=append?[...rows,...result.rows]:result.rows;cursor=result.nextCursor;hasMore=result.hasMore;list();if(more)more.hidden=!hasMore;
    }catch(error){
      if(!current())return;if(append&&rows.length)list();else box.replaceChildren();
      const state=document.createElement('div');state.className='empty-state';state.innerHTML='<h3>تعذر تحميل المحتوى</h3><p role="alert"></p><button class="btn ghost" type="button">إعادة المحاولة</button>';state.querySelector('p').textContent=error?.message||'تحقق من الاتصال وأعد المحاولة.';state.querySelector('button').onclick=()=>load(append);box.append(state);
    }finally{if(current()&&more)more.disabled=false;}
  }

  function modal(item={}){
    if(openEditor&&!openEditor.close())return;editing=item.id||null;
    const operation={collection:active,id:editing,controller:new AbortController(),uploaded:null,pending:false,committing:false};
    const returnFocus=document.activeElement;
    const isQuestion=['bank_questions','assignment_questions','exam_questions_v2'].includes(active);
    document.body.insertAdjacentHTML('beforeend',`<div class="curriculum-modal" id="curriculumEditorModal" role="dialog" aria-modal="true" aria-labelledby="curriculumEditorTitle"><form class="card curriculum-editor" id="curriculumEditorForm"><button class="curriculum-modal-close" type="button" aria-label="إغلاق">×</button><h2 id="curriculumEditorTitle">${editing?'تعديل':'إضافة'} ${safe(sections.find(section=>section[0]===active)?.[1]||'محتوى')}</h2>
      <div class="grid three"><label class="field"><span>الصف</span><select name="grade" required>${gradeOptions}</select></label><label class="field"><span>الترم</span><select name="term" required>${termOptions}</select></label><label class="field"><span>المجموعة</span><select name="group">${groupOptions(item.grade,item.group)}</select></label></div><label class="field"><span>الوحدة</span><input name="unitId" required></label>
      <div class="grid three"><label class="field"><span>رقم المحاضرة</span><input name="lectureNumber" type="number" min="1" max="36" required></label><label class="field"><span>معرّف المحاضرة</span><input name="lectureId"></label><label class="field"><span>الترتيب</span><input name="order" type="number" min="0"></label></div>
      ${active==='lectures'?`<div class="grid two"><label class="field"><span>نوع المحاضرة</span><select name="lectureCategory"><option value="theory">نظري</option><option value="practical">عملي</option></select></label><label class="field"><span>رابط Google Drive للمحاضرة</span><input name="linkUrl" type="url" placeholder="https://drive.google.com/..."><small>يمكن إضافة الرابط ورفع PDF لنفس المحاضرة معًا.</small></label></div>`:''}
      <label class="field"><span>العنوان</span><input name="title" maxlength="220" required></label><label class="field"><span>الوصف</span><textarea name="description" rows="3"></textarea></label><label class="field"><span>أهداف التعلم — هدف في كل سطر</span><textarea name="learningObjectives" rows="4"></textarea></label>
      ${isQuestion?`<div class="grid three"><label class="field"><span>نوع السؤال</span><select name="questionType"><option value="mcq">اختيار من متعدد</option><option value="true_false">صح وخطأ</option><option value="complete">أكمل</option><option value="concept">مفاهيم</option><option value="trace_code">توقع ناتج الكود</option><option value="debug">اكتشاف الخطأ</option><option value="order_code">ترتيب الكود</option><option value="program">كتابة برنامج</option><option value="essay">مقالي</option></select></label><label class="field"><span>الصعوبة</span><select name="difficulty"><option>سهل</option><option>متوسط</option><option>متقدم</option></select></label><label class="field"><span>الدرجة</span><input name="points" type="number" min="0"></label></div><label class="field"><span>الاختيارات — اختيار في كل سطر</span><textarea name="choices"></textarea></label><label class="field"><span>الإجابة الصحيحة</span><textarea name="correctAnswer"></textarea></label><label class="field"><span>شرح الإجابة</span><textarea name="answerExplanation"></textarea></label>`:''}
      <div class="grid three"><label class="field"><span>تاريخ الفتح</span><input name="openAt" type="datetime-local"></label><label class="field"><span>تاريخ الإغلاق</span><input name="closeAt" type="datetime-local"></label><label class="field"><span>الحالة</span><select name="status"><option value="draft">مسودة</option><option value="published">منشور</option><option value="hidden">مخفي</option></select></label></div>
      <label class="field"><span>ملف اختياري (PDF / Word / صورة، 15MB)</span><input name="file" type="file" accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp"></label><label class="check"><input name="allowDownload" type="checkbox"> السماح بالتحميل</label>
      <div class="mobile-actions"><button class="btn primary" type="submit">حفظ</button><button class="btn ghost" type="button" data-cancel-editor>إلغاء</button></div></form></div>`);
    const form=document.getElementById('curriculumEditorForm');
    Object.entries(item).forEach(([key,value])=>{const field=form.elements[key];if(!field)return;if(field.type==='checkbox')field.checked=value===true;else if(key==='learningObjectives'&&Array.isArray(value))field.value=value.join('\n');else if(key==='choices'&&Array.isArray(value))field.value=value.join('\n');else if(field.type==='datetime-local')field.value=typeof isoToLocalDateTimeInput==='function'?isoToLocalDateTimeInput(value?.toDate?value.toDate():value):String(value||'').slice(0,16);else if(!value?.toDate)field.value=value??'';});
    form.elements.grade.onchange=()=>{const current=form.elements.group.value;form.elements.group.innerHTML=groupOptions(form.elements.grade.value,current);};
    operation.close=()=>{if(operation.committing){window.aToast?.('جاري حفظ المحتوى؛ انتظر تأكيد العملية.');return false;}operation.controller.abort();form.closest('.curriculum-modal')?.remove();if(openEditor===operation)openEditor=null;returnFocus?.isConnected&&returnFocus.focus({preventScroll:true});return true;};openEditor=operation;
    form.querySelector('.curriculum-modal-close').onclick=operation.close;form.querySelector('[data-cancel-editor]').onclick=operation.close;form.onsubmit=event=>save(event,operation);
    const dialog=form.closest('.curriculum-modal');dialog.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();operation.close();}if(event.key==='Tab'){const controls=[...form.querySelectorAll('button,input,select,textarea,a[href]')].filter(n=>!n.disabled&&n.type!=='hidden'),first=controls[0],last=controls.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}});form.querySelector('button').focus();
  }

  async function save(event,operation){
    event.preventDefault();if(operation.pending||operation.controller.signal.aborted)return;
    const form=event.currentTarget,button=form.querySelector('[type="submit"]'),data=Object.fromEntries(new FormData(form).entries()),file=form.elements.file.files[0];delete data.file;
    operation.pending=true;const controls=[...form.querySelectorAll('button,input,select,textarea')].map(node=>({node,disabled:node.disabled}));
    controls.forEach(({node})=>{if(!node.matches('[data-cancel-editor],.curriculum-modal-close'))node.disabled=true;});button.classList.add('is-loading');
    let status=form.querySelector('[data-curriculum-save-status]');if(!status){status=document.createElement('p');status.dataset.curriculumSaveStatus='';status.setAttribute('role','status');form.append(status);}
    const current=()=>!operation.controller.signal.aborted&&form.isConnected;
    try{
      data.scheduleId=data.groupId=String(form.elements.group?.selectedOptions?.[0]?.dataset?.scheduleId||'');
      data.openAt=typeof localDateTimeToIso==='function'?localDateTimeToIso(data.openAt):data.openAt;data.closeAt=typeof localDateTimeToIso==='function'?localDateTimeToIso(data.closeAt):data.closeAt;
      data.allowDownload=form.elements.allowDownload.checked;data.learningObjectives=String(data.learningObjectives||'').split('\n').filter(Boolean);if(data.choices)data.choices=String(data.choices).split('\n').filter(Boolean);
      if(file&&file.size>15*1024*1024)throw new Error('حجم الملف أكبر من 15MB.');
      if(window.confirmAdminContentRelease&&!await window.confirmAdminContentRelease({...data,published:data.status==='published'},{form,kind:sections.find(row=>row[0]===operation.collection)?.[1]||'محتوى منهج',fileNames:file?[file.name]:[data.fileName||(data.filePath?'الملف الحالي محفوظ':'')].filter(Boolean),signal:operation.controller.signal}))return;
      if(!current())return;
      if(file){
        const folder=operation.collection==='teacher_files'?'teacher-files':`curriculum/${data.grade}/${operation.collection}`;
        if(!operation.uploaded||operation.uploaded.file!==file||operation.uploaded.folder!==folder){status.textContent='جاري رفع الملف…';const result=await window.MFCloud.uploadAttachment(file,folder,{signal:operation.controller.signal,onProgress:p=>{if(current())status.textContent='جاري رفع الملف… '+p.percent+'%';}});if(!current())return;operation.uploaded={file,folder,result};}
        data.filePath=operation.uploaded.result.path;data.fileName=file.name;data.contentType=file.type;
      }
      if(!current())return;operation.committing=true;controls.forEach(({node})=>node.disabled=true);status.textContent='جاري حفظ المحتوى…';
      await window.MFCloud.upsertCurriculumEntity({collection:operation.collection,id:operation.id||undefined,data});
      if(!current())return;form.closest('.curriculum-modal')?.remove();if(openEditor===operation)openEditor=null;window.aToast?.('تم حفظ المحتوى');if(active===operation.collection&&document.getElementById('curriculumAdminList'))await load();
    }catch(error){if(current()){status.setAttribute('role','alert');status.textContent=error?.message||'تعذر حفظ المحتوى؛ يمكنك إعادة المحاولة.';window.aToast?.(status.textContent);}}
    finally{operation.pending=false;operation.committing=false;controls.forEach(({node,disabled})=>node.disabled=disabled);button.classList.remove('is-loading');}
  }

  function confirmDelete(item){
    const collection=active;document.getElementById('curriculumConfirmModal')?.remove();document.body.insertAdjacentHTML('beforeend',`<div class="curriculum-modal" id="curriculumConfirmModal" role="dialog" aria-modal="true"><div class="card confirm-card"><h2>حذف المحتوى؟</h2><p>سيتم حذف «${safe(item.title)}». لا يؤثر ذلك في البيانات القديمة.</p><p data-delete-error role="alert"></p><div class="mobile-actions"><button class="btn danger" type="button" data-confirm-delete>حذف</button><button class="btn ghost" type="button" data-cancel-delete>إلغاء</button></div></div></div>`);
    const dialog=document.getElementById('curriculumConfirmModal'),cancel=dialog.querySelector('[data-cancel-delete]');cancel.onclick=()=>dialog.remove();
    dialog.querySelector('[data-confirm-delete]').onclick=async event=>{const button=event.currentTarget;if(button.disabled)return;button.disabled=cancel.disabled=true;try{await window.MFCloud.deleteCurriculumEntity(collection,item.id);dialog.remove();if(active===collection&&document.getElementById('curriculumAdminList'))await load();}catch(error){if(dialog.isConnected){const message=error?.message||'تعذر حذف المحتوى. أعد المحاولة.';dialog.querySelector('[data-delete-error]').textContent=message;window.aToast?.(message);}}finally{button.disabled=cancel.disabled=false;}};
  }

  function bindRows(){
    document.querySelectorAll('[data-edit-content]').forEach(button=>button.onclick=()=>modal(rows.find(item=>item.id===button.dataset.editContent)||{}));
    document.querySelectorAll('[data-copy-content]').forEach(button=>button.onclick=()=>{const item={...(rows.find(row=>row.id===button.dataset.copyContent)||{})};delete item.id;item.title=`نسخة من ${item.title||''}`;item.status='draft';modal(item);});
    document.querySelectorAll('[data-delete-content]').forEach(button=>button.onclick=()=>confirmDelete(rows.find(item=>item.id===button.dataset.deleteContent)||{}));
  }

  function previewFiles(files){
    for(const transfer of importTransfers)transfer.abort();importTransfers.clear();
    const box=document.getElementById('curriculumImportPreview');if(!box)return;const filesList=[...files],collection=active;
    box.innerHTML=filesList.map((file,index)=>{const number=Number(file.name.match(/(?:lecture|lec|محاضرة|l)[-_ ]?(\d{1,2})/i)?.[1]||file.name.match(/\b(\d{1,2})\b/)?.[1]||0);return `<div class="import-preview-row" data-import-index="${index}"><span>${safe(file.name)}</span><input value="${safe(file.name.replace(/\.[^.]+$/,''))}" aria-label="العنوان"><input type="number" min="1" max="36" value="${number||''}" placeholder="رقم المحاضرة" aria-label="رقم المحاضرة"><button class="small-btn primary" type="button">رفع</button><small role="status">${(file.size/1024/1024).toFixed(2)} MB</small></div>`;}).join('');
    box.querySelectorAll('.import-preview-row').forEach(row=>{let controller=null,uploaded=null;row.querySelector('button').onclick=async()=>{
      if(controller){controller.abort();return;}
      const file=filesList[Number(row.dataset.importIndex)],button=row.querySelector('button'),status=row.querySelector('small');if(file.size>15*1024*1024){status.textContent='أكبر من 15MB';return;}
      const grade=document.getElementById('importGrade').value,term=document.getElementById('importTerm').value,unitId=document.getElementById('importUnit').value,lectureNumber=row.querySelector('input[type="number"]').value,title=row.querySelector('input:not([type="number"])').value;
      if(!grade||!term||!unitId||!lectureNumber){window.aToast?.('أكمل الصف والترم والوحدة ورقم المحاضرة');return;}
      const transfer=new AbortController();controller=transfer;importTransfers.add(transfer);button.textContent='إلغاء الرفع';const current=()=>!transfer.signal.aborted&&row.isConnected&&active===collection;
      try{
        const folder=`curriculum/${grade}/${collection}`;
        if(!uploaded||uploaded.folder!==folder)uploaded={folder,result:await window.MFCloud.uploadAttachment(file,folder,{signal:transfer.signal,onProgress:p=>{if(current())status.textContent='جاري الرفع… '+p.percent+'%';}})};
        if(!current())return;button.disabled=true;button.textContent='جارٍ الحفظ';
        await window.MFCloud.upsertCurriculumEntity({collection,data:{grade,term,unitId,lectureId:`lecture-${lectureNumber}`,lectureNumber,order:lectureNumber,title,status:'draft',filePath:uploaded.result.path,fileName:file.name,contentType:file.type}});
        if(!current())return;button.textContent='نجح';button.classList.add('good');button.disabled=true;status.textContent='تم حفظ الملف';
      }catch(error){if(row.isConnected){status.textContent=transfer.signal.aborted?'تم إلغاء الرفع':error?.message||'تعذر الرفع؛ أعد المحاولة.';button.textContent='إعادة المحاولة';button.disabled=false;}}
      finally{importTransfers.delete(transfer);controller=null;if(row.isConnected&&!button.classList.contains('good')){button.disabled=false;if(transfer.signal.aborted){button.textContent='إعادة المحاولة';status.textContent='تم إلغاء الرفع';}}}
    };});
  }

  async function migration(apply){const output=document.getElementById('curriculumMigrationResult');output.textContent='جاري الفحص...';try{const result=await window.MFCloud.migrateCurriculumV61(apply);output.textContent=JSON.stringify(result,null,2);}catch(error){output.textContent=error?.message||'تعذر تشغيل الترحيل';}}

  window.renderCurriculumAdmin=function(){
    for(const transfer of importTransfers)transfer.abort();importTransfers.clear();
    if(openEditor&&!openEditor.close())return;
    if(typeof content!=='function')return;content(shell());
    document.querySelectorAll('[data-content-section]').forEach(button=>button.onclick=()=>{active=button.dataset.contentSection;rows=[];cursor=null;window.renderCurriculumAdmin();});
    document.querySelector('[data-content-view]').onclick=event=>{treeView=!treeView;event.currentTarget.setAttribute('aria-pressed',String(treeView));list();};
    document.querySelector('[data-new-content]').onclick=()=>modal();document.querySelector('[data-apply-filter]').onclick=()=>load();document.getElementById('curriculumSearch').oninput=list;document.querySelector('[data-load-more]').onclick=()=>load(true);document.getElementById('curriculumBulkFiles').onchange=event=>previewFiles(event.target.files);document.querySelector('[data-migration-dry]').onclick=()=>migration(false);document.querySelector('[data-migration-apply]').onclick=()=>migration(true);load();
  };

  let questionBankRows=[],questionBankCursor=null,questionBankRequest=0,questionBankLecture='',bankScanned=0,bankTimer,bankFilterPending=false,bankEmbedded=false;
  const bankFilters={query:'',year:'',grade:'',term:'',group:'',unit:'',type:'',questionType:'',status:'all'};
  const theoryLessons=()=> (typeof adminData!=='undefined'?adminData.materials||[]:[]).filter(row=>row.archived!==true&&['theory','class-link','theory-lecture'].some(kind=>[row.lectureCategory,row.materialType,row.resourceType].includes(kind)));
  function bankLessonOptions(selected='',includeGeneral=true){
    return `${includeGeneral?'<option value="">بنك عام — بدون درس محدد</option>':'<option value="">اختر الدرس</option>'}${theoryLessons().map(row=>`<option value="${safe(row.id)}" ${String(row.id)===String(selected)?'selected':''}>${safe(row.title||row.lecture||row.id)} · ${safe(row.grade||'')}</option>`).join('')}`;
  }
  function questionBankCard(item){
    const published=item.active!==false&&item.published===true&&item.status==='published';
    const status=item.archived?'مؤرشف':published?'منشور للطلاب':item.status==='hidden'?'مخفي':'مسودة';
    return `<article class="card question-bank-admin-card"><div><span class="badge ${published&&!item.archived?'good':'warn'}">${status}</span><h3>${safe(item.title||'بنك أسئلة')}</h3><p>${safe(item.description||'')}</p><small>${[item.academicYear,item.term,item.grade,item.group,item.unitTitle||item.unitId,item.lectureTitle||'بنك عام'].filter(Boolean).map(safe).join(' · ')}</small><p>${item.filePath?'PDF · ':''}${item.content?'أسئلة مكتوبة':''}</p></div><div class="mobile-actions"><button class="small-btn" type="button" data-edit-question-bank="${safe(item.id)}">تعديل</button>${item.archived?'':`<button class="small-btn danger" type="button" data-archive-question-bank="${safe(item.id)}">أرشفة</button>`}</div></article>`;
  }
  function paintQuestionBanks(){
    const box=document.getElementById('questionBanksAdminList');if(!box)return;
    const norm=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/\s+/g,' ').trim();
    const visible=questionBankRows.filter(row=>
      norm([row.title,row.description,row.lectureTitle,row.grade,row.group,row.unitTitle,row.unitId,row.content,row.fileName,row.questionType,row.type].join(' ')).includes(norm(bankFilters.query).trim())&&
      norm([row.unitTitle,row.unitId,row.unit].join(' ')).includes(norm(bankFilters.unit).trim())&&
      (!bankFilters.questionType||norm(row.questionType||row.type)===norm(bankFilters.questionType)));
    const count=document.getElementById('questionBankBrowseCount');
    if(count)count.textContent=`${visible.length} نتيجة من ${bankScanned} سجل تمت مراجعتها. حمّل المزيد لاستكمال البحث.`;
    box.innerHTML=visible.length?visible.map(questionBankCard).join(''):'<div class="empty-state"><h3>لا توجد نتائج في الصفحات التي تمت مراجعتها</h3><p>غيّر الفلاتر أو حمّل المزيد إن توفر.</p></div>';
    box.querySelectorAll('[data-edit-question-bank]').forEach(button=>button.onclick=()=>openQuestionBankEditor(questionBankRows.find(item=>String(item.id)===button.dataset.editQuestionBank)||{}));
    box.querySelectorAll('.question-bank-admin-card').forEach((card,index)=>{
      const item=visible[index],actions=card.querySelector('.mobile-actions');if(!String(item?.content||'').trim())return;
      for(const [kind,label] of [['homework','استيراد إلى واجب'],['exam','استيراد إلى امتحان']]){
        const button=document.createElement('button');button.type='button';button.className='small-btn';button.textContent=label;
        button.onclick=()=>window.goAdminSection(kind==='exam'?'exams':'assignments',()=>window.openBankTextForAssessment?window.openBankTextForAssessment(item.content,kind):aToast('تعذر تحميل محرر الأسئلة.'));actions.append(button);
      }
    });
    box.querySelectorAll('[data-archive-question-bank]').forEach(button=>button.onclick=async()=>{
      const item=questionBankRows.find(row=>String(row.id)===button.dataset.archiveQuestionBank);
      if(!item||!confirm('أرشفة «'+item.title+'» وإخفاؤه عن الطلاب؟'))return;
      button.disabled=true;try{await window.MFCloud.deleteCurriculumEntity('question_banks',item.id);aToast('تمت الأرشفة');await loadQuestionBanks();}
      catch(error){aToast(error?.message||'تعذرت الأرشفة');}finally{button.disabled=false;}
    });
  }
  async function loadQuestionBanks(append=false){
    const box=document.getElementById('questionBanksAdminList'),more=document.getElementById('questionBanksLoadMore');if(!box)return;
    if(bankEmbedded&&!questionBankLecture)return;
    const request=++questionBankRequest,lectureId=questionBankLecture,filters={...bankFilters};
    if(more){more.disabled=true;if(!append)more.hidden=true;}
    if(!append){questionBankRows=[];questionBankCursor=null;bankScanned=0;box.innerHTML='<div class="portal-loading" role="status">جارٍ تحميل بنك الأسئلة…</div>';}
    try{
      const result=await window.MFCloud.listCurriculumAdmin({collection:'question_banks',pageSize:30,direction:'desc',lectureId,grade:filters.grade,term:filters.term,bankFilters:filters,cursor:append?questionBankCursor:null});
      if(request!==questionBankRequest||!box.isConnected)return;
      questionBankRows=[...questionBankRows,...(result.rows||[])];bankScanned+=Number(result.scannedCount??result.rows?.length??0);questionBankCursor=result.nextCursor;
      paintQuestionBanks();if(more)more.hidden=!result.hasMore;
    }catch(error){
      if(request===questionBankRequest&&box.isConnected){
        const retry=document.createElement('button');retry.type='button';retry.className='btn ghost';retry.textContent='إعادة المحاولة';retry.onclick=()=>loadQuestionBanks(append);
        const notice=document.createElement('p');notice.setAttribute('role','alert');notice.textContent='تعذر تحميل الصفحة. حاول مرة أخرى.';
        if(!append)box.replaceChildren();box.append(notice,retry);
      }
    }finally{if(request===questionBankRequest&&more)more.disabled=false;}
  }
  function bankWorkspace(embedded){
    return `<section class="${embedded?'card theory-question-banks':''} question-bank-workspace" id="theoryQuestionBanks"><div class="section-head"><div><h2 class="section-title">بنك الأسئلة</h2><p class="section-desc">نظّم البنوك العامة والمرتبطة بالدروس، وابحث في صفحات محدودة من النتائج.</p></div><button class="btn primary" type="button" id="addQuestionBankButton">+ إضافة بنك أسئلة</button></div><div class="question-bank-toolbar"><label><span>الدرس النظري</span><select id="questionBankLessonFilter">${bankLessonOptions('',!embedded)}</select></label><label><span>بحث في البنك</span><input type="search" data-bank-filter="query" placeholder="العنوان أو محتوى الأسئلة"></label><label><span>الصف</span><select data-bank-filter="grade"><option value="">كل الصفوف</option>${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select></label><label><span>الترم</span><select data-bank-filter="term"><option value="">كل الترمات</option><option>الترم الأول</option><option>الترم الثاني</option></select></label><label><span>العام الدراسي</span><input data-bank-filter="year" placeholder="العام"></label><label><span>المجموعة</span><input data-bank-filter="group" placeholder="اسم المجموعة"></label><label><span>الوحدة</span><input data-bank-filter="unit" data-bank-category="unit" placeholder="اسم أو كود الوحدة"></label><label><span>المحتوى</span><select data-bank-filter="type"><option value="">كل الأنواع</option><option value="written">مكتوب</option><option value="pdf">PDF</option></select></label><label><span>نوع السؤال</span><select data-bank-filter="questionType"><option value="">كل أنواع الأسئلة</option>${[['mcq','اختيار من متعدد'],['true_false','صح أو خطأ'],['complete','أكمل'],['concept','مفهوم'],['trace_code','تتبع الكود'],['debug','تصحيح الكود'],['order_code','ترتيب الكود'],['program','برمجة'],['essay','مقالي']].map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label><label><span>الحالة</span><select data-bank-filter="status"><option value="all">كل الحالات الحالية</option><option value="published">منشور</option><option value="draft">مسودة</option><option value="hidden">مخفي</option><option value="archived">مؤرشف</option></select></label></div><p id="questionBankBrowseCount" role="status"></p><div class="question-bank-admin-list" id="questionBanksAdminList"></div><button class="btn ghost question-bank-pagination" id="questionBanksLoadMore" type="button" hidden>تحميل المزيد</button></section>`;
  }
  function bindBankWorkspace(embedded){
    bankEmbedded=embedded;questionBankLecture='';questionBankRequest++;clearTimeout(bankTimer);bankFilterPending=false;
    const select=document.getElementById('questionBankLessonFilter'),add=document.getElementById('addQuestionBankButton');
    document.querySelectorAll('[data-bank-filter]').forEach(input=>{
      const key=input.dataset.bankFilter;input.value=bankFilters[key]||'';
      const onFilter=()=>{
        bankFilters[key]=input.value;questionBankRequest++;clearTimeout(bankTimer);bankFilterPending=false;
        if(embedded&&!select.value)return;
        paintQuestionBanks();
        bankFilterPending=true;
        bankTimer=setTimeout(()=>{bankFilterPending=false;loadQuestionBanks();},input.tagName==='SELECT'?0:350);
      };
      input.addEventListener(input.tagName==='SELECT'?'change':'input',onFilter);
      if(input.tagName!=='SELECT')input.addEventListener('change',onFilter);
    });
    const change=()=>{questionBankLecture=select.value;add.disabled=embedded&&!select.value;clearTimeout(bankTimer);bankFilterPending=false;
      if(embedded&&!select.value){questionBankRequest++;questionBankRows=[];questionBankCursor=null;bankScanned=0;document.getElementById('questionBankBrowseCount').textContent='';document.getElementById('questionBanksLoadMore').hidden=true;document.getElementById('questionBanksAdminList').innerHTML='<p>اختر الدرس لعرض بنوكه.</p>';return;}loadQuestionBanks();};
    select.onchange=change;add.onclick=()=>openQuestionBankEditor({lectureId:questionBankLecture,lectureSource:questionBankLecture?'materials':''});
    document.getElementById('questionBanksLoadMore').onclick=()=>{if(bankFilterPending){clearTimeout(bankTimer);bankFilterPending=false;loadQuestionBanks();}else loadQuestionBanks(true);};change();
  }
  window.mountTheoryQuestionBanks=function(){const target=document.getElementById('theoryBanksMount');if(!target)return;target.innerHTML=bankWorkspace(true);bindBankWorkspace(true);};
  window.showTheoryQuestionBanks=function(id){const select=document.getElementById('questionBankLessonFilter');if(!select)return;select.value=id;select.onchange();document.getElementById('theoryQuestionBanks').scrollIntoView({block:'start'});select.focus({preventScroll:true});};


  function openQuestionBankEditor(item={}){
    if(document.getElementById('questionBankEditorModal'))return;
    const returnFocus=document.activeElement,ctx=window.adminWorkspaceContext?.()||{academicYear:'',term:'الترم الأول'},id=item.id||crypto.randomUUID();
    const linked=theoryLessons().find(row=>String(row.id)===String(item.lectureId)&&item.lectureSource==='materials');
    const oldLink=item.lectureId&&!linked?`<option value="${safe(item.lectureId)}" selected>${safe(item.lectureTitle||'الدرس المرتبط الحالي')}</option>`:'';
    document.body.insertAdjacentHTML('beforeend',`<div class="curriculum-modal" id="questionBankEditorModal" role="dialog" aria-modal="true" aria-labelledby="questionBankEditorTitle"><form class="card curriculum-editor question-bank-editor" id="questionBankEditorForm" data-allow-rapid-submit="true"><button class="curriculum-modal-close" type="button" aria-label="إغلاق">×</button><h2 id="questionBankEditorTitle">${item.id?'تعديل بنك الأسئلة':'إضافة بنك أسئلة'}</h2><label class="field"><span>الدرس النظري المرتبط</span><select name="lectureId">${bankLessonOptions(item.lectureId)}${oldLink}</select></label><div class="grid three"><label class="field"><span>المسار</span><select name="grade" required>${gradeOptions}</select></label><label class="field"><span>الترم</span><select name="term">${termOptions}</select></label><label class="field"><span>المجموعة</span><select name="group">${groupOptions(item.grade,item.group)}</select></label></div><div class="grid two"><label class="field"><span>العام الدراسي</span><input name="academicYear" maxlength="30"></label><label class="field"><span>كود الوحدة</span><input name="unitId" maxlength="120"></label></div><label class="field"><span>عنوان بنك الأسئلة</span><input name="title" maxlength="220" required placeholder="مثال: أسئلة درس الشروط"></label><label class="field"><span>وصف مختصر</span><textarea name="description" rows="2" maxlength="4000"></textarea></label><label class="field"><span>أسئلة مكتوبة (اختياري مع PDF)</span><textarea name="content" rows="5" maxlength="50000"></textarea></label><label class="field question-bank-pdf-field"><span>ملف PDF — حتى 15MB</span><input name="file" type="file" accept="application/pdf,.pdf">${item.filePath?`<small>الملف الحالي: ${safe(item.fileName||'PDF')} — اترك الحقل فارغًا للاحتفاظ به.</small>`:''}</label><div class="grid two"><label class="field"><span>الظهور</span><select name="status"><option value="published">منشور للطلاب</option><option value="draft">مسودة</option><option value="hidden">مخفي</option></select></label><label class="check"><input name="allowDownload" type="checkbox"> إتاحة التنزيل للطالب</label></div><details class="question-bank-preview"><summary>معاينة الطالب</summary><h3 data-bank-preview-title></h3><div class="written-box" dir="auto" data-bank-preview-content></div><p data-bank-preview-file></p></details><div class="question-bank-upload-state" role="status" aria-live="polite"><span data-bank-state></span><progress max="100" value="0" hidden aria-label="تقدم رفع PDF"></progress></div><div class="mobile-actions"><button class="btn primary" type="submit">حفظ بنك الأسئلة</button><button class="btn ghost" type="button" data-close-question-bank>إلغاء</button></div></form></div>`);
    const modal=document.getElementById('questionBankEditorModal'),form=document.getElementById('questionBankEditorForm'),state=form.querySelector('[data-bank-state]'),progress=form.querySelector('progress');
    let busy=false,uploaded=null,selectedFile=null,previewTimer;
    ['grade','term','group','academicYear','unitId','title','description','content','status'].forEach(name=>{if(item[name]!==undefined)form.elements[name].value=item[name]||'';});
    if(!form.elements.term.value)form.elements.term.value=item.term||ctx.term;
    if(!form.elements.academicYear.value)form.elements.academicYear.value=ctx.academicYear||'';
    form.elements.allowDownload.checked=item.allowDownload===true;
    if(item.archived===true){
      form.elements.status.disabled=true;form.querySelector('[type="submit"]').disabled=true;
      state.textContent='هذا البنك مؤرشف. لا يمكن نشره أو حفظ تعديلات عليه.';
    }
    const updateTarget=()=>{const lesson=theoryLessons().find(row=>String(row.id)===form.elements.lectureId.value);if(lesson){form.elements.grade.value=lesson.grade;form.elements.term.value=lesson.term||ctx.term;form.elements.academicYear.value=lesson.academicYear||ctx.academicYear||'';form.elements.unitId.value=lesson.unitId||'';form.elements.group.innerHTML=groupOptions(lesson.grade,lesson.group);form.elements.group.value=lesson.group||'';}['grade','term','group','academicYear','unitId'].forEach(name=>form.elements[name].disabled=Boolean(form.elements.lectureId.value));};
    form.elements.lectureId.onchange=updateTarget;form.elements.grade.onchange=()=>{form.elements.group.innerHTML=groupOptions(form.elements.grade.value);};updateTarget();
    const guard=window.TMAssessmentEditorGuard;
    const cleanup=()=>{clearTimeout(previewTimer);modal.remove();document.documentElement.classList.remove('question-bank-dialog-open');if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});};
    form.addEventListener('tm-editor-end',cleanup,{once:true});
    const close=()=>{if(busy){state.textContent='انتظر تأكيد الحفظ قبل الإغلاق.';return;}if(guard){if(!guard.request())return;}else if(!window.confirm('إغلاق المحرر؟'))return;cleanup();};
    modal.querySelector('.curriculum-modal-close').onclick=close;form.querySelector('[data-close-question-bank]').onclick=close;
    modal.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close();}if(event.key==='Tab'){const controls=[...form.querySelectorAll('button,input,select,textarea,a[href]')].filter(el=>!el.disabled&&!el.hidden),first=controls[0],last=controls.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}});
    const preview=form.querySelector('.question-bank-preview'),previewBody=preview.querySelector('[data-bank-preview-content]');
    const updatePreview=()=>{
      if(!preview.open)return;
      preview.querySelector('[data-bank-preview-title]').textContent=form.elements.title.value||'عنوان البنك';
      previewBody.innerHTML=window.tmQuestionBankWrittenHtml?.(form.elements.content.value)??safe(form.elements.content.value);
      preview.querySelector('[data-bank-preview-file]').textContent=form.elements.file.files[0]?.name||item.fileName||'';
      window.enhanceAssessmentCode?.(previewBody);
    };
    preview.addEventListener('toggle',updatePreview);
    form.addEventListener('input',()=>{clearTimeout(previewTimer);previewTimer=setTimeout(updatePreview,150);});
    form.elements.file.addEventListener('change',updatePreview);
    document.documentElement.classList.add('question-bank-dialog-open');guard?.begin(form,'question-bank');form.elements.title.focus();
    form.onsubmit=async event=>{
      event.preventDefault();if(busy)return;
      if(item.archived===true){state.textContent='هذا البنك مؤرشف ولا يمكن نشره.';return;}
      const button=form.querySelector('[type="submit"]'),file=form.elements.file.files[0],values=Object.fromEntries(new FormData(form).entries());delete values.file;
      for(const name of ['grade','term','group'])values[name]=form.elements[name].value;
      values.lectureSource=values.lectureId?(theoryLessons().some(row=>String(row.id)===values.lectureId)?'materials':item.lectureSource||'lectures'):'';
      if(!String(values.content||'').trim()&&!file&&!item.filePath){state.textContent='اكتب أسئلة أو اختر ملف PDF أولًا.';return;}
      busy=true;guard?.pending(form,true);button.disabled=true;button.classList.add('is-loading');state.textContent='جارٍ التحقق من الملف…';
      try{
        if(file){
          if(!file.size||file.size>15*1024*1024)throw new Error('اختر ملفًا غير فارغ حتى 15MB.');
          if(!/\.pdf$/i.test(file.name))throw new Error('اختر ملف PDF صحيحًا.');
          const signature=await file.slice(0,5).text();if(signature!=='%PDF-')throw new Error('محتوى الملف ليس PDF صحيحًا.');
          if(file!==selectedFile){uploaded=null;selectedFile=file;}
          if(!uploaded){progress.hidden=false;progress.value=0;const normalized=new File([file],file.name,{type:'application/pdf'});uploaded=await window.MFCloud.uploadAttachment(normalized,`curriculum/${values.grade}/question_banks`,{private:true,fileName:`${crypto.randomUUID()}.pdf`,onProgress:update=>{progress.value=update.percent;state.textContent=`جارٍ رفع PDF: ${update.percent}%`;}});}
          values.filePath=uploaded.path;values.fileName=file.name;values.contentType='application/pdf';
        }else{values.filePath=item.filePath||'';values.fileName=item.fileName||'';values.contentType=item.contentType||'';}
        values.scheduleId=values.groupId=String(form.elements.group.selectedOptions?.[0]?.dataset?.scheduleId||'');values.academicYear=form.elements.academicYear.value||ctx.academicYear||'';values.allowDownload=form.elements.allowDownload.checked;values.active=values.status==='published';values.order=Number(item.order||0);
        state.textContent='اكتمل الرفع؛ جارٍ تأكيد حفظ بنك الأسئلة…';await window.MFCloud.upsertCurriculumEntity({collection:'question_banks',id,data:values});
        busy=false;guard?.saved(form);if(modal.isConnected)cleanup();aToast(values.status==='published'?'تم حفظ بنك الأسئلة ونشره للطلاب المسموح لهم':'تم حفظ بنك الأسئلة');await loadQuestionBanks();
      }catch(error){state.textContent=error?.message||'تعذر الحفظ. يمكنك إعادة المحاولة دون إعادة رفع نفس الملف.';}
      finally{busy=false;guard?.pending(form,false);button.disabled=false;button.classList.remove('is-loading');}
    };
  }
  window.renderQuestionBanksAdmin=function(){if(typeof content!=='function')return;content(bankWorkspace(false));bindBankWorkspace(false);hydrateIcons();};
})();
