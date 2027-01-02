(function(){
  'use strict';

  const safe=value=>String(value??'').replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
  const isStructuredExam=source=>/(?:^|\n)\s*(?:النوع|type)\s*[:=：-]?/i.test(String(source||''))&&/(?:^|\n)\s*(?:الدرجة|mark|points)\s*[:=：-]?/i.test(String(source||''));
  const call=name=>async payload=>{
    if(typeof firebase==='undefined'||!firebase.apps?.length)throw new Error('Firebase غير متاح');
    const region=window.MF_FIREBASE_CONFIG?.functionsRegion||'europe-west1';
    const result=await firebase.app().functions(region).httpsCallable(name)(payload||{});
    return result?.data??result;
  };
  const restoreCall=call('restoreContentItem');
  const repairCall=call('repairLegacyExamFormats');
  let recoveryInstalled=false;

  function mergeRows(current,extra){
    const map=new Map((Array.isArray(current)?current:[]).map(row=>[String(row.id||''),row]));
    (Array.isArray(extra)?extra:[]).forEach(row=>map.set(String(row.id||''),{...(map.get(String(row.id||''))||{}),...row}));
    return [...map.values()];
  }
  async function unorderedCollection(name,limit=1000){
    const snap=await firebase.firestore().collection(name).limit(limit).get();
    return snap.docs.map(doc=>({id:doc.id,...doc.data()}));
  }
  function adminRows(collection){return typeof adminData!=='undefined'&&Array.isArray(adminData[collection])?adminData[collection]:[];}

  function installDataRecovery(){
    const cloud=window.MFCloud;
    if(!cloud?.loadSiteData||recoveryInstalled)return;
    recoveryInstalled=true;
    async function recoverContent(data,collections){
      if(!data)return data;
      try{
        const names=['exams','assignments'].filter(name=>collections.includes(name));
        const rows=await Promise.all(names.map(name=>unorderedCollection(name)));
        names.forEach((name,index)=>{data[name]=mergeRows(data[name],rows[index]);});
        const hasLegacy=names.includes('exams')&&(data.exams||[]).some(exam=>String(exam.text||exam.questionsText||'').trim()&&!isStructuredExam(exam.text||exam.questionsText));
        if(hasLegacy&&!sessionStorage.getItem('tm-legacy-exam-repair-v638')){
          try{
            const result=await repairCall({});
            sessionStorage.setItem('tm-legacy-exam-repair-v638','1');
            if(Number(result?.repaired||0)>0){
              const refreshed=await unorderedCollection('exams');
              data.exams=mergeRows(data.exams,refreshed);
            }
          }catch(error){console.warn('legacy-exam-repair-deferred',error);}
        }
      }catch(error){console.warn('admin-legacy-content-load',error);}
      return data;
    }
    const original=cloud.loadSiteData.bind(cloud);
    cloud.loadSiteData=async (options,preparedShell)=>{
      const data=await original(options||{},preparedShell);
      // The shell has no exam/homework content. Recover legacy rows when
      // their sections are requested, before rendering those sections.
      if(options?.shell===true)return data;
      return recoverContent(data,['exams','assignments']);
    };
    if(cloud.loadStaffContent){
      const loadContent=cloud.loadStaffContent.bind(cloud);
      cloud.loadStaffContent=async options=>{
        const data=await loadContent(options);
        return recoverContent(data,Array.isArray(options?.collections)?options.collections:['exams','assignments']);
      };
    }
  }

  window.removeLearningContent=async function(collection,id){
    const label=collection==='exams'?'الامتحان':'الواجب';
    if(!['exams','assignments'].includes(collection))return;
    if(!confirm(`حذف ${label} من المنصة؟ سيختفي عن الطلاب فورًا، لكن المحاولات والدرجات والتسليمات ستظل محفوظة ويمكن استعادته لاحقًا.`))return;
    try{
      if(!window.MFCloud?.deleteDocument)throw new Error('Archive service unavailable');
      await window.MFCloud.deleteDocument(collection,id);
      const row=adminRows(collection).find(item=>String(item.id)===String(id));
      if(row)Object.assign(row,{archived:true,active:false,published:false,lifecycleStatus:'archived'});
      if(typeof saveData==='function'&&typeof adminData!=='undefined')saveData(adminData);
      if(typeof aToast==='function')aToast(`تم حذف ${label} من المنصة مع حفظ سجل الطلاب`);
      if(collection==='exams')window.renderExams?.();else window.renderAssignments?.();
    }catch(error){if(typeof aToast==='function')aToast(typeof adminActionErrorMessage==='function'?adminActionErrorMessage(error,`تعذر حذف ${label} من المنصة.`):`تعذر حذف ${label} من المنصة.`);}
  };

  window.restoreArchivedContent=async function(collection,id){
    const label=collection==='exams'?'الامتحان':'الواجب';
    if(!confirm(`استعادة ${label} إلى المنصة وإتاحته للطلاب مرة أخرى؟`))return;
    try{
      const result=await restoreCall({collection,id});
      if(!result?.ok)throw new Error('الخادم لم يؤكد الاستعادة');
      const row=adminRows(collection).find(item=>String(item.id)===String(id));
      if(row)Object.assign(row,{archived:false,active:true,published:true,lifecycleStatus:'open'});
      if(typeof saveData==='function'&&typeof adminData!=='undefined')saveData(adminData);
      if(typeof aToast==='function')aToast(`تمت استعادة ${label} إلى المنصة`);
      if(collection==='exams')window.renderExams?.();else window.renderAssignments?.();
    }catch(error){if(typeof aToast==='function')aToast(typeof adminActionErrorMessage==='function'?adminActionErrorMessage(error,`تعذر استعادة ${label}.`):`تعذر استعادة ${label}.`);}
  };

  window.repairLegacyExamsAdmin=async function(){
    const button=document.querySelector('[data-repair-legacy-exams]');if(button){button.disabled=true;button.classList.add('is-loading');}
    try{
      const result=await repairCall({});
      sessionStorage.setItem('tm-legacy-exam-repair-v638','1');
      if(typeof reloadFromCloud==='function')await reloadFromCloud();
      if(typeof aToast==='function')aToast(Number(result?.repaired||0)?`تم إصلاح ${Number(result.repaired)} امتحان قديم مع إنشاء نسخة أمان`:'كل الامتحانات بصيغة سليمة');
      window.renderExams?.();
    }catch(error){if(typeof aToast==='function')aToast(typeof adminActionErrorMessage==='function'?adminActionErrorMessage(error,'تعذر فحص الامتحانات القديمة.'):'تعذر فحص الامتحانات القديمة.');}
    finally{if(button){button.disabled=false;button.classList.remove('is-loading');}}
  };

  function replaceInlineArchiveButtons(root,collection,title){
    root.querySelectorAll('button[data-tm-action="deleteItem"]').forEach(button=>{
      let args;try{args=JSON.parse(button.dataset.tmArgs||'[]');}catch(_){return;}
      if(!Array.isArray(args)||args[0]!==collection||typeof args[1]!=='string')return;
      button.textContent='حذف من المنصة';button.title=title;button.dataset.tmAction='removeLearningContent';
    });
  }

  function enhanceExams(){
    const root=document.getElementById('adminContent');if(!root)return;
    replaceInlineArchiveButtons(root,'exams','يختفي من الطلاب مع الاحتفاظ بالمحاولات والدرجات وإمكانية الاستعادة');
    const head=root.querySelector('.compact-admin-head');
    if(head&&!head.querySelector('[data-repair-legacy-exams]')){
      const button=document.createElement('button');button.type='button';button.className='btn ghost';button.dataset.repairLegacyExams='true';button.textContent='فحص الامتحانات القديمة';button.onclick=window.repairLegacyExamsAdmin;head.appendChild(button);
    }
    const archived=adminRows('exams').filter(exam=>exam.archived===true);
    root.querySelector('[data-archived-exams-v638]')?.remove();
    const grid=root.querySelector('.admin-exam-grid');if(!grid||!archived.length)return;
    const section=document.createElement('details');section.className='card admin-collapsible';section.dataset.archivedExamsV638='true';
    section.innerHTML=`<summary>المحذوفة من المنصة <span class="badge warn">${archived.length}</span></summary><div class="admin-detail-body">${archived.slice().reverse().map(exam=>`<div class="admin-content-row"><div><b>${safe(exam.title||'اختبار')}</b><small>${safe(exam.grade||'كل المسارات')} · المحاولات والدرجات محفوظة</small></div><button class="small-btn primary" type="button" ${renderActionAttrs("restoreArchivedContent",["exams",String((exam.id)??'')])}>استعادة للمنصة</button></div>`).join('')}</div>`;
    grid.insertAdjacentElement('afterend',section);
  }

  function replaceHomeworkFileArchiveButton(root,assignment){
    const original=root.querySelector('[data-homework-archive]');
    if(!original||!assignment||original.dataset.v638Bound==='true')return;
    const button=original.cloneNode(true);button.dataset.v638Bound='true';button.textContent='حذف من المنصة';button.title='يختفي من الطلاب مع الاحتفاظ بالتسليمات والدرجات وإمكانية الاستعادة';button.removeAttribute('onclick');button.dataset.tmAction='removeLearningContent';button.dataset.tmArgs=JSON.stringify(['assignments',String(assignment.id)]);original.replaceWith(button);
  }

  function enhanceHomework(){
    const root=document.getElementById('adminContent');if(!root)return;
    replaceInlineArchiveButtons(root,'assignments','يختفي من الطلاب مع الاحتفاظ بالتسليمات والدرجات وإمكانية الاستعادة');
    const archived=adminRows('assignments').filter(item=>item.archived===true);
    root.querySelector('[data-archived-homework-v638]')?.remove();
    const lists=root.querySelector('.admin-content-lists,.homework-workspace-list');
    if(lists&&archived.length){
      const section=document.createElement('details');section.className='card admin-content-full admin-collapsible';section.dataset.archivedHomeworkV638='true';
      section.innerHTML=`<summary>الواجبات المحذوفة من المنصة <span class="badge warn">${archived.length}</span></summary><div class="admin-detail-body">${archived.slice().reverse().map(item=>`<div class="admin-content-row"><div><b>${safe(item.title||'واجب')}</b><small>${safe(item.lessonTitle||'')} · التسليمات والدرجات محفوظة</small></div><button class="small-btn primary" type="button" ${renderActionAttrs("restoreArchivedContent",["assignments",String((item.id)??'')])}>استعادة للمنصة</button></div>`).join('')}</div>`;
      lists.appendChild(section);
    }
    const selected=document.getElementById('homeworkAttendanceAssignment')?.value||'';
    const assignment=adminRows('assignments').find(item=>String(item.id)===String(selected));
    replaceHomeworkFileArchiveButton(root,assignment);
    const note=root.querySelector('.homework-archive-note');
    if(note&&assignment?.archived===true&&!note.parentElement?.querySelector('[data-homework-restore-v638]')){
      const button=document.createElement('button');button.type='button';button.className='small-btn primary';button.dataset.homeworkRestoreV638='true';button.textContent='استعادة للمنصة';button.onclick=()=>window.restoreArchivedContent('assignments',assignment.id);note.insertAdjacentElement('afterend',button);
    }
  }

  function installRenderEnhancers(){
    const examBase=window.renderExams;
    if(typeof examBase==='function'&&!examBase.__v638){const wrapped=function(){const result=examBase.apply(this,arguments);queueMicrotask(enhanceExams);return result;};wrapped.__v638=true;window.renderExams=wrapped;}
    const homeworkBase=window.renderAssignments;
    if(typeof homeworkBase==='function'&&!homeworkBase.__v638){const wrapped=function(){const result=homeworkBase.apply(this,arguments);queueMicrotask(enhanceHomework);return result;};wrapped.__v638=true;window.renderAssignments=wrapped;}
    if(document.querySelector('.admin-exam-grid'))enhanceExams();
    if(document.getElementById('homeworkAttendanceAssignment'))enhanceHomework();
  }

  window.__tmAdminInstallRenderEnhancers=installRenderEnhancers;
  installDataRecovery();
  window.__tmAdminRenderReady=new Promise(resolve=>{
    document.addEventListener('DOMContentLoaded',()=>setTimeout(()=>{installDataRecovery();installRenderEnhancers();resolve();},0),{once:true});
  });
})();
