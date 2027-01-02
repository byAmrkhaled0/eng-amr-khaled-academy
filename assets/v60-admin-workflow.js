(function(){
  'use strict';

  const empty=message=>`<div class="admin-workflow-empty"><span data-icon="clipboard"></span><p>${safe(message)}</p></div>`;
  const grades=()=>`<option>كل المسارات</option>${GRADES.map(grade=>`<option>${safe(grade)}</option>`).join('')}`;
  const nowContext=()=>typeof currentAcademicContext==='function'?currentAcademicContext():{academicYear:adminData.settings?.academicYear||'',term:adminData.settings?.term||'الترم الأول'};
  const fileLimit=15*1024*1024;
  const typeLabel=type=>({mcq:'اختياري',code:'كود برمجي',text:'إجابة كتابية',file:'ملف للتحميل'})[type]||'واجب';
  const targetGroupOptions=()=>`<option value="">كل المجموعات</option>${(adminData.groups||[]).map(group=>`<option value="${safe(group.name||group.group||'')}" data-grade="${safe(group.grade||'')}" data-schedule-id="${safe(group.id||group.scheduleId||'')}">${safe(group.name||group.group||'')}</option>`).join('')}`;
  const selectedScheduleId=form=>String(form?.elements?.group?.selectedOptions?.[0]?.dataset?.scheduleId||'').trim();
  const homeworkWorkspaceReports=new Map();
  const homeworkWorkspacePending=new Set();
  let homeworkArchiveLoaded=false,homeworkArchiveLoading=false,homeworkArchiveRefreshPending=false;
  // Track the live form, including structural edits, without storing existing assessments.
  const draftTimers=new WeakMap();
  let activeEditor=null;
  const cancelDraftTimer=form=>{if(form){clearTimeout(draftTimers.get(form));draftTimers.delete(form);}};
  const snapshot=form=>JSON.stringify([...form.querySelectorAll('input,select,textarea')]
    .filter(el=>el.type!=='search'&&el.type!=='button'&&el.type!=='submit')
    .map(el=>[el.tagName,el.name,el.type,el.value,['checkbox','radio'].includes(el.type)?el.checked:null]));
  const guard=window.TMAssessmentEditorGuard={
    active(){if(activeEditor&&!activeEditor.form.isConnected){cancelDraftTimer(activeEditor.form);activeEditor=null;}return activeEditor;},
    begin(form,kind){if(!form)return;this.end();activeEditor={form,kind,baseline:snapshot(form),restored:form.dataset.draftDirty==='true'&&!form.dataset.editingId&&!form.elements?.id?.value};form.dataset.editorDirty=String(!!activeEditor.restored);},
    changed(form){const editor=this.active();if(!editor||editor.form!==form)return false;const dirty=!!editor.restored||snapshot(form)!==editor.baseline;form.dataset.editorDirty=String(dirty);return dirty;},
    end(){if(activeEditor){const editor=activeEditor;this.pending(editor.form,false);cancelDraftTimer(editor.form);editor.form.dataset.editorDirty='false';activeEditor=null;if(editor.kind==='paper')window.closePaperExamEditor?.();if(editor.kind==='question-bank')editor.form.dispatchEvent(new Event('tm-editor-end'));}},
    capture(form){return snapshot(form);},
    commit(form,baseline=snapshot(form)){const editor=this.active();if(!editor||editor.form!==form)return;editor.baseline=baseline;editor.restored=false;this.changed(form);},
    commitPart(form,part,submitted,resetTail=false){const editor=this.active();if(!editor||editor.form!==form)return;const tail=resetTail?JSON.parse(snapshot(form)).slice(JSON.parse(snapshot(part)).length):JSON.parse(editor.baseline).slice(JSON.parse(snapshot(part)).length);this.commit(form,JSON.stringify([...JSON.parse(submitted),...tail]));},
    tailDirty(form,part){const editor=this.active();if(!editor||editor.form!==form)return false;const n=JSON.parse(snapshot(part)).length;return JSON.stringify(JSON.parse(snapshot(form)).slice(n))!==JSON.stringify(JSON.parse(editor.baseline).slice(n));},
    pending(form,value){const editor=this.active();if(!editor||editor.form!==form)return;if(value&&!editor.saving){editor.wasInert=!!form.inert;editor.saving=true;form.inert=true;}else if(!value&&editor.saving){form.inert=editor.wasInert;editor.saving=false;}},
    saved(form){cancelDraftTimer(form);if(activeEditor?.form===form)this.end();},
    request(){if(window.TMLessonSummaryEditor&&!window.TMLessonSummaryEditor.request())return false;const editor=this.active();if(!editor)return true;if(editor.saving){aToast('استنى لحد ما الحفظ يخلص.');return false;}const marked=editor.form.dataset.editorDirty==='true',dirty=this.changed(editor.form)||marked;if(dirty&&!window.confirm('فيه تعديلات غير محفوظة. تسيب التعديلات الحالية؟')){editor.form.dataset.editorDirty='true';return false;}this.end();return true;}
  };
  window.addEventListener?.('beforeunload',event=>{const editor=guard.active();if(editor&&(editor.saving||guard.changed(editor.form))){event.preventDefault();event.returnValue='';}});
  const ADMIN_BUILDER_DRAFT_PREFIX='tm-admin-builder-draft-v1:';
  const adminBuilderDraftKey=kind=>`${ADMIN_BUILDER_DRAFT_PREFIX}${kind}`;
  const builderQuestionRows=(form,kind)=>[...form.querySelectorAll(kind==='exam'?'[data-exam-question]':'[data-homework-question]')].map(card=>kind==='exam'?{
    type:card.querySelector('[data-question-type]')?.value||'mcq',question:card.querySelector('[data-question-text]')?.value||'',mark:card.querySelector('[data-question-mark]')?.value||'1',options:[...card.querySelectorAll('[data-question-option]')].map(input=>input.value||''),correct:card.querySelector('[data-correct-answer]')?.value||'',model:card.querySelector('[data-question-model]')?.value||''
  }:{
    type:card.querySelector('[data-homework-type]')?.value||'mcq',question:card.querySelector('[data-homework-text]')?.value||'',mark:card.querySelector('[data-homework-mark]')?.value||'1',options:[...card.querySelectorAll('[data-homework-option]')].map(input=>input.value||''),correct:card.querySelector('[data-homework-correct]')?.value||'',model:card.querySelector('[data-homework-model]')?.value||'',language:card.querySelector('[data-homework-code-language]')?.value||'python'
  });
  function saveAdminBuilderDraft(form,kind){
    if(!form||kind==='exam'&&form.elements.id?.value||kind==='homework'&&form.dataset.editingId)return;
    const fields=[...form.elements].filter(input=>input.name&&input.type!=='file'&&input.name!=='id').map(input=>({name:input.name,value:input.value,type:input.type,checked:input.checked===true}));
    const targets=[...form.querySelectorAll(kind==='exam'?'[data-exam-target-student] input:checked':'[data-homework-target-student] input:checked')].map(input=>String(input.value||''));
    try{localStorage.setItem(adminBuilderDraftKey(kind),JSON.stringify({kind,fields,targets,questions:builderQuestionRows(form,kind),updatedAt:Date.now()}));form.dataset.draftDirty='true';}catch(_){}
  }
  function clearAdminBuilderDraft(kind,form){try{localStorage.removeItem(adminBuilderDraftKey(kind));}catch(_){}if(form){guard.saved(form);form.dataset.draftDirty='false';form.dataset.editorDirty='false';}}
  function restoreAdminBuilderDraft(form,kind){
    if(!form||kind==='exam'&&form.elements.id?.value||kind==='homework'&&form.dataset.editingId)return false;
    let draft=null;try{draft=JSON.parse(localStorage.getItem(adminBuilderDraftKey(kind))||'null');}catch(_){}
    if(!draft||Date.now()-Number(draft.updatedAt||0)>14*24*60*60*1000){clearAdminBuilderDraft(kind,form);return false;}
    (draft.fields||[]).forEach(field=>{const inputs=[...form.elements].filter(input=>input.name===field.name);const input=inputs.find(item=>item.value===field.value)||inputs[0];if(!input)return;if(['checkbox','radio'].includes(input.type))input.checked=field.checked;else input.value=field.value;});
    const list=form.querySelector(kind==='exam'?'#examQuestionsBuilder':'#homeworkQuestionsBuilder'),rows=Array.isArray(draft.questions)&&draft.questions.length?draft.questions:null;
    if(list&&rows){list.innerHTML=rows.map((_,index)=>kind==='exam'?examBuilderCard(index):homeworkQuestionCard(index)).join('');[...list.children].forEach((card,index)=>{const row=rows[index]||{},type=card.querySelector(kind==='exam'?'[data-question-type]':'[data-homework-type]');if(type){type.value=row.type||'mcq';if(kind==='exam')updateExamQuestionType(type);else updateHomeworkQuestionType(type);}const question=card.querySelector(kind==='exam'?'[data-question-text]':'[data-homework-text]'),mark=card.querySelector(kind==='exam'?'[data-question-mark]':'[data-homework-mark]'),correct=card.querySelector(kind==='exam'?'[data-correct-answer]':'[data-homework-correct]'),model=card.querySelector(kind==='exam'?'[data-question-model]':'[data-homework-model]');if(question)question.value=row.question||'';if(mark)mark.value=row.mark||1;[...card.querySelectorAll(kind==='exam'?'[data-question-option]':'[data-homework-option]')].forEach((input,optionIndex)=>{input.value=row.options?.[optionIndex]||input.value||'';});if(correct)correct.value=row.correct??'';if(model)model.value=row.model||'';const language=card.querySelector('[data-homework-code-language]');if(language)language.value=row.language||'python';});}
    if(kind==='homework'){window.updateHomeworkTargetMode?.(form.elements.targetingMode?.value||'class');const targets=new Set((draft.targets||[]).map(String));form.querySelectorAll('[data-homework-target-student] input').forEach(input=>{input.checked=targets.has(String(input.value));});updateHomeworkTotal();}else{window.updateExamTargetMode?.(form.elements.targetingMode?.value||'class');const targets=new Set((draft.targets||[]).map(String));restoreAssessmentTargets(form,'exam',[...targets]);updateExamTargetCount();updateExamTotal();}
    form.dataset.draftDirty='true';if(!form.querySelector('[data-admin-draft-note]'))form.insertAdjacentHTML('afterbegin','<p class="admin-draft-note" data-admin-draft-note>تم استرجاع مسودة محفوظة تلقائيًا على هذا الجهاز.</p>');return true;
  }
  function bindAdminBuilderDraft(form,kind){if(!form||form.dataset.draftBound)return;form.dataset.draftBound='true';const save=()=>{if(guard.active()?.form===form&&!guard.changed(form))return;cancelDraftTimer(form);draftTimers.set(form,setTimeout(()=>{if(form.isConnected&&(!guard.active()||guard.active()?.form===form))saveAdminBuilderDraft(form,kind);},250));};form.addEventListener('input',save);form.addEventListener('change',save);restoreAdminBuilderDraft(form,kind);}

  // Local import into the existing question builders. Nothing is published here.
  const bulkLetters=['أ','ب','ج','د'];
  const bulkNumber=value=>String(value).replace(/[٠-٩۰-۹]/g,char=>'٠١٢٣٤٥٦٧٨٩'.includes(char)?'٠١٢٣٤٥٦٧٨٩'.indexOf(char):'۰۱۲۳۴۵۶۷۸۹'.indexOf(char));
  const bulkKey=value=>{const key=bulkNumber(value).trim().toUpperCase();return ({ا:0,أ:0,ب:1,ج:2,د:3,A:0,B:1,C:2,D:3,'1':0,'2':1,'3':2,'4':3})[key];};
  const bulkExample='1. ناتج print(2 + 3)؟\nأ) 4\nب) 5\nج) 6\nد) 7\nالإجابة: ب\nالدرجة: 1\n\n2. أي لغة تعمل داخل المتصفح؟\nأ) JavaScript\nب) Python\nج) C++\nد) Java\nالإجابة: أ\nالدرجة: 2';
  function parseBulkQuestions(raw,limit){
    if(raw.length>200000)throw Error('النص أكبر من الحد المسموح (200 ألف حرف). قسّمه إلى دفعات.');
    const rows=[];let current=null;
    const start=title=>{current={title,options:['','','',''],answer:'',mark:1,seen:new Set(),issues:[],answerSeen:false,markSeen:false};rows.push(current);if(rows.length>limit)throw Error(`الحد الأقصى ${limit} سؤالًا. قسّم النص إلى دفعات أصغر.`);};
    for(const original of raw.replace(/\r\n?/g,'\n').split('\n')){
      const line=original.trim();if(!line)continue;let match;
      if((match=bulkNumber(line).match(/^(?:سؤال\s*|س\s*)?\d+[.)\-:ـ]\s*(.+)$/))){start(match[1]);continue;}
      if(!current)start('');
      if((match=line.match(/^([أابجددABCDabcd])[)\-:.]\s*(.*)$/))){const key=bulkKey(match[1]);if(current.seen.has(key))current.issues.push('اختيار مكرر');current.seen.add(key);current.options[key]=match[2];}
      else if((match=line.match(/^(?:الإجابة|الاجابة)(?:\s+الصحيحة)?\s*[:：]\s*(.*)$/))){if(current.answerSeen)current.issues.push('إجابة صحيحة مكررة');current.answerSeen=true;const index=bulkKey(match[1]);current.answer=Number.isInteger(index)?String(index):'';}
      else if((match=line.match(/^الدرجة\s*[:：]\s*(.*)$/))){if(current.markSeen)current.issues.push('درجة مكررة');current.markSeen=true;current.mark=Number(bulkNumber(match[1]));}
      else if(!current.seen.size&&!current.answerSeen&&!current.markSeen)current.title+=(current.title?'\n':'')+line;
      else current.issues.push('سطر غير مفهوم: '+line.slice(0,90));
    }
    return rows;
  }
  function bulkQuestionProblems(row,kind){
    const problems=[...row.issues];
    if(!row.title.trim()||row.title.length>1500)problems.push('نص السؤال مطلوب وبحد أقصى 1500 حرف');
    if(row.options.some(value=>!value.trim()||value.length>700))problems.push('أكمل الاختيارات الأربعة (حتى 700 حرف للاختيار)');
    if(!['0','1','2','3'].includes(row.answer))problems.push('حدد الإجابة الصحيحة');
    if(!Number.isFinite(row.mark)||row.mark<0.25||row.mark>(kind==='exam'?1000:100)||row.mark*4%1!==0)problems.push('درجة موجبة بمضاعفات 0.25، بحد أقصى '+(kind==='exam'?1000:100));
    return [...new Set(problems)];
  }
  function bulkQuestionsPanel(kind){return `<details class="bulk-question-import" data-bulk-import="${kind}"><summary><span data-icon="clipboard"></span> إدخال أسئلة اختياري دفعة واحدة</summary><div class="bulk-import-body"><p class="section-desc">الصق الأسئلة مرقّمة، وكل اختيار في سطر (أ، ب، ج، د)، ثم «الإجابة: ب» و«الدرجة: 1». تُضاف للمحرر فقط، والنشر من زر الحفظ المعتاد.</p><div class="bulk-import-columns"><div class="field"><label for="bulkQuestions-${kind}">نص الأسئلة</label><textarea id="bulkQuestions-${kind}" data-bulk-source rows="12" maxlength="200000" placeholder="1. نص السؤال؟&#10;أ) الاختيار الأول&#10;ب) الاختيار الثاني&#10;ج) الاختيار الثالث&#10;د) الاختيار الرابع&#10;الإجابة: ب&#10;الدرجة: 1"></textarea><div class="bulk-import-actions"><button class="btn ghost" data-bulk-example type="button">عرض مثال</button><button class="btn primary" data-bulk-analyse type="button">تحليل ومعاينة الأسئلة</button></div></div><section aria-label="مراجعة الأسئلة"><h4>معاينة وتعديل قبل الإضافة</h4><div data-bulk-preview></div></section></div><p data-bulk-status role="status" aria-live="polite">لم تُضف أسئلة بعد.</p><div class="bulk-import-actions"><button class="btn primary" data-bulk-apply type="button" disabled>إضافة الأسئلة للمحرر</button><button class="btn ghost" data-bulk-cancel type="button">إلغاء</button></div></div></details>`;}
  function bindBulkQuestions(form,kind){
    const panel=form?.querySelector('[data-bulk-import]');if(!panel||panel.dataset.bound)return;panel.dataset.bound='true';
    const source=panel.querySelector('[data-bulk-source]'),preview=panel.querySelector('[data-bulk-preview]'),status=panel.querySelector('[data-bulk-status]'),apply=panel.querySelector('[data-bulk-apply]'),limit=kind==='exam'?200:100;let rows=[];
    const reset=()=>{rows=[];preview.replaceChildren();apply.disabled=true;status.textContent='لم تُضف أسئلة بعد.';};
    const validate=()=>{let errors=0;rows.forEach((row,index)=>{const problems=row.selected===false?[]:bulkQuestionProblems(row,kind);errors+=problems.length;preview.children[index].querySelector('[data-bulk-errors]').textContent=problems.join(' · ');});const selected=rows.filter(row=>row.selected!==false).length;apply.disabled=!selected||errors>0;status.textContent=errors?'راجع التنبيهات قبل الإضافة. الأسئلة الحالية لم تتغير.':`${selected} من ${rows.length} سؤال · ${rows.filter(row=>row.selected!==false).reduce((sum,row)=>sum+row.mark,0)} درجة · جاهزة للإضافة للمحرر`;};
    const render=()=>{preview.replaceChildren();rows.forEach((row,index)=>{const card=document.createElement('article');card.className='bulk-question-preview';card.innerHTML=`<h4>السؤال ${index+1}</h4><label class="check"><input type="checkbox" data-bulk-select checked> تضمين السؤال</label><label>نص السؤال<textarea rows="2" data-bulk-title aria-label="نص السؤال ${index+1}"></textarea></label><div class="bulk-preview-options">${bulkLetters.map((letter,i)=>`<label>${letter}<input data-bulk-option="${i}" aria-label="اختيار ${letter} للسؤال ${index+1}" maxlength="700"></label>`).join('')}</div><div class="exam-meta-grid"><label>الإجابة الصحيحة<select data-bulk-answer aria-label="الإجابة الصحيحة للسؤال ${index+1}"><option value="">حدد الإجابة</option>${bulkLetters.map((letter,i)=>`<option value="${i}">${letter}</option>`).join('')}</select></label><label>الدرجة<input data-bulk-mark type="number" min="0.25" max="${kind==='exam'?1000:100}" step="0.25" aria-label="درجة السؤال ${index+1}"></label></div><p data-bulk-errors class="bulk-import-errors"></p>`;
      const selected=card.querySelector('[data-bulk-select]');selected.addEventListener('change',()=>{row.selected=selected.checked;validate();});
      const title=card.querySelector('[data-bulk-title]');title.value=row.title;title.addEventListener('input',()=>{row.title=title.value;validate();});card.querySelectorAll('[data-bulk-option]').forEach((input,i)=>{input.value=row.options[i];input.addEventListener('input',()=>{row.options[i]=input.value;validate();});});const answer=card.querySelector('[data-bulk-answer]'),mark=card.querySelector('[data-bulk-mark]');answer.value=row.answer;mark.value=row.mark;answer.addEventListener('change',()=>{row.answer=answer.value;validate();});mark.addEventListener('input',()=>{row.mark=mark.value===''?NaN:Number(mark.value);validate();});preview.append(card);});validate();};
    source.addEventListener('input',()=>{reset();status.textContent='النص اتغيّر؛ اضغط تحليل ومعاينة لتحديث الأسئلة.';});
    panel.querySelector('[data-bulk-example]').addEventListener('click',()=>{if(source.value.trim()&&!window.confirm('استبدال النص داخل منطقة اللصق بالمثال؟ الأسئلة في المحرر لن تتغير.'))return;source.value=bulkExample;reset();});
    panel.querySelector('[data-bulk-analyse]').addEventListener('click',()=>{reset();try{rows=parseBulkQuestions(source.value,limit);if(!rows.length){status.textContent='الصق سؤالًا واحدًا على الأقل.';return;}render();}catch(error){status.textContent=error.message;}});
    panel.querySelector('[data-bulk-cancel]').addEventListener('click',()=>{reset();source.value='';panel.open=false;});form.addEventListener('reset',()=>{reset();source.value='';panel.open=false;});
    apply.addEventListener('click',()=>{
      const chosen=rows.filter(row=>row.selected!==false);
      if(!chosen.length||chosen.some(row=>bulkQuestionProblems(row,kind).length))return;
      const list=form.querySelector(kind==='exam'?'#examQuestionsBuilder':'#homeworkQuestionsBuilder');if(!list)return;
      const empty=list.children.length===1&&[...list.querySelectorAll('textarea,input:not([type=number])')].every(input=>!input.value.trim())&&list.querySelector(kind==='exam'?'[data-question-type]':'[data-homework-type]')?.value==='mcq'&&Number(list.querySelector(kind==='exam'?'[data-question-mark]':'[data-homework-mark]')?.value)===1&&!list.querySelector(kind==='exam'?'[data-correct-answer]':'[data-homework-correct]')?.value;
      if(list.children.length-(empty?1:0)+chosen.length>limit){status.textContent=`الإجمالي أكبر من ${limit} سؤالًا. لم تتم إضافة أي سؤال.`;return;}
      const fragment=document.createDocumentFragment();chosen.forEach((row,index)=>{const host=document.createElement('div');host.innerHTML=kind==='exam'?examBuilderCard(index):homeworkQuestionCard(index);const card=host.firstElementChild;card.querySelector(kind==='exam'?'[data-question-text]':'[data-homework-text]').value=row.title.trim();card.querySelector(kind==='exam'?'[data-question-mark]':'[data-homework-mark]').value=row.mark;card.querySelectorAll(kind==='exam'?'[data-question-option]':'[data-homework-option]').forEach((input,i)=>{input.value=row.options[i].trim();});card.querySelector(kind==='exam'?'[data-correct-answer]':'[data-homework-correct]').value=kind==='exam'?bulkLetters[Number(row.answer)]:row.answer;fragment.append(card);});
      const count=chosen.length;if(empty)list.replaceChildren(fragment);else list.append(fragment);
      if(kind==='exam'){renumberExamQuestions();updateExamTotal();}else renumberHomeworkQuestions();
      reset();source.value='';panel.open=false;saveAdminBuilderDraft(form,kind);aToast(`تمت إضافة ${count} أسئلة للمحرر. راجعها ثم استخدم زر الحفظ والنشر.`);
    });
  }

  // Reuse a bank's text through the existing validated import preview. Nothing
  // is published or written until the teacher uses the normal save action.
  window.openBankTextForAssessment=function(text,kind){
    if(!['homework','exam'].includes(kind)||!String(text||'').trim())return;
    if(String(text).length>200000){aToast('نص البنك أكبر من حد الاستيراد.');return;}
    const section=kind==='exam'?'exams':'assignments',open=()=>{
      if(kind==='exam')window.toggleExamCreator?.(true);else window.toggleHomeworkCreator?.(true);
      const form=document.getElementById(kind==='exam'?'examFormV6061':'assignmentFormV6061');
      const panel=form?.querySelector('[data-bulk-import]'),source=panel?.querySelector('[data-bulk-source]');
      if(!source){aToast('تعذر فتح استيراد الأسئلة.');return;}
      if(source.value.trim()&&!confirm('استبدال نص الاستيراد الحالي بنص البنك؟'))return;
      panel.open=true;source.value=String(text);source.dispatchEvent(new Event('input',{bubbles:true}));
      panel.querySelector('[data-bulk-analyse]')?.click();
      panel.scrollIntoView({block:'start'});source.focus({preventScroll:true});
    };
    if(currentSection===section)open();else window.goAdminSection(section,open);
  };

  async function ensureHomeworkArchiveLoaded(){
    if(homeworkArchiveLoaded||homeworkArchiveLoading||!window.MFCloud?.getHomeworkAdminWorkspace)return;
    homeworkArchiveLoading=true;
    try{const rows=await window.MFCloud.getHomeworkAdminWorkspace({});const existing=new Map((adminData.assignments||[]).map(row=>[String(row.id),row]));(Array.isArray(rows)?rows:[]).forEach(row=>existing.set(String(row.id),{...(existing.get(String(row.id))||{}),...row}));adminData.assignments=[...existing.values()];homeworkArchiveLoaded=true;saveData(adminData);
      if(document.getElementById('homeworkAttendanceAssignment')){
        if(adminCanRefreshLiveSection())window.renderAssignments?.();
        else homeworkArchiveRefreshPending=true;
      }
    }
    catch(error){console.warn('homework-archive-load-failed',error);}
    finally{homeworkArchiveLoading=false;}
  }

  function bindAcademicTarget(formId){
    const form=document.getElementById(formId),grade=form?.elements?.grade,group=form?.elements?.group;
    if(!grade||!group)return;
    let preview=form.querySelector('[data-target-preview]');
    if(!preview){preview=document.createElement('div');preview.className='admin-target-preview';preview.dataset.targetPreview='true';const field=group.closest('.field');if(field)field.insertAdjacentElement('afterend',preview);else form.appendChild(preview);}
    const refresh=()=>{
      if(form.elements.targetingMode?.value==='students'){const count=form.querySelectorAll('[data-exam-target-student] input:checked,[data-homework-target-student] input:checked').length;preview.innerHTML=`<div><b>طلاب محددون: ${count}</b><small>التقييم يظهر للمحددِين فقط</small></div>`;return;}
      [...group.options].forEach((option,index)=>{
        const matches=index===0||grade.value==='كل المسارات'||!option.dataset.grade||(typeof adminSameAcademic==='function'?adminSameAcademic(option.dataset.grade,grade.value):option.dataset.grade===grade.value);
        option.hidden=!matches;option.disabled=!matches;
      });
      if(group.selectedOptions[0]?.disabled)group.value='';
      const selected=group.selectedOptions[0],scheduleId=String(selected?.dataset?.scheduleId||''),groupName=String(group.value||''),gradeName=String(grade.value||'');
      const students=(adminData.students||[]).filter(student=>student.active!==false&&(gradeName==='كل المسارات'||!gradeName||(typeof adminSameAcademic==='function'?adminSameAcademic(student.grade||student.track,gradeName):String(student.grade||student.track)===gradeName))&&(!groupName||String(student.scheduleId||student.groupId||'')===scheduleId||String(student.group||'')===groupName));
      if(preview){preview.innerHTML=`<span data-icon="users"></span><div><b>طلاب مطابقون في البيانات المحمّلة: ${students.length}</b><small>${safe(gradeName||'كل المسارات')} · ${safe(groupName||'كل المجموعات')}</small></div>`;}
    };
    grade.addEventListener('change',refresh);group.addEventListener('change',refresh);form.addEventListener('change',event=>{if(event.target.name==='targetingMode'||event.target.closest('[data-exam-target-student],[data-homework-target-student]'))refresh();});form.addEventListener('click',event=>{if(event.target.closest('.homework-picker-actions'))queueMicrotask(refresh);});refresh();
  }

  async function uploadTeacherFile(file,acceptPdfOnly=false){
    if(!file)return null;
    if(file.size>fileLimit)throw new Error('حجم الملف أكبر من 15MB');
    if(acceptPdfOnly&&file.type!=='application/pdf'&&!String(file.name||'').toLowerCase().endsWith('.pdf'))throw new Error('اختر ملف PDF صحيحًا');
    if(!window.MFCloud?.uploadAttachment)throw new Error('خدمة رفع الملفات غير متاحة');
    const uploaded=await window.MFCloud.uploadAttachment(file,'teacher-uploads');
    if(!uploaded?.url)throw new Error('لم يتم تأكيد رفع الملف');
    return uploaded;
  }

  function examStatus(exam){
    if(exam.active===false)return ['متوقف','danger'];
    const now=Date.now(),open=exam.openAt?new Date(exam.openAt).getTime():0,close=exam.closeAt?new Date(exam.closeAt).getTime():0;
    if(open&&now<open)return ['لم يفتح بعد','warn'];
    if(close&&now>close)return ['مغلق','danger'];
    return ['متاح','good'];
  }

  function renderExamsV6061(){
    if(guard.active())return;
    fresh();
    const attempts=(adminData.examAttempts||[]).slice().reverse();
    const allPending=attempts.filter(row=>window.TMResults.isExamGradePending(row));
    const gradeRows=typeof examGradeRows==='function'?examGradeRows():[];
    const ctx=nowContext();
    const availableExams=(adminData.exams||[]).filter(exam=>exam.archived!==true).slice().reverse();
    const selectedId=sessionStorage.getItem('tm-admin-open-exam')||'';
    const currentExam=availableExams.find(exam=>exam.assessmentMode!=='paper'&&String(exam.id)===selectedId)||null;
    const currentAttempts=currentExam?attempts.filter(row=>String(row.examId)===String(currentExam.id)):[];
    const pending=currentAttempts.filter(row=>window.TMResults.isExamGradePending(row));
    const currentGradeRows=currentExam?gradeRows.filter(row=>String(row.examId)===String(currentExam.id)):[];
    window.__adminExamGradeRows=currentGradeRows;
    const examCards=availableExams.map(exam=>{const [label,badge]=examStatus(exam),examAttempts=attempts.filter(row=>String(row.examId)===String(exam.id)),paper=exam.assessmentMode==='paper';return `<article class="admin-exam-card ${String(exam.id)===selectedId?'selected':''}"><div class="admin-exam-card-head"><span class="iconbox" data-icon="clipboard"></span><span class="badge ${badge}">${label}</span></div><h3>${safe(exam.title)}</h3><p>${exam.targetStudentCodes?.length?`مخصص لـ ${exam.targetStudentCodes.length} طالب`:safe(exam.grade||'كل المسارات')+' · '+safe(exam.group||'كل المجموعات')} · ${paper?`ورقي · الدرجة النهائية ${safe(exam.totalScore||'—')}`:`${safe(exam.duration||20)} دقيقة`}</p><div class="admin-exam-meta">${paper?`<span>عدد النتائج: ${examAttempts.length}</span>`:`<span>${safe(exam.questionCount||0)} سؤال</span><span>${examAttempts.length} محاولة</span>`}</div>${paper?`<div class="admin-exam-actions"><button class="small-btn" type="button" ${renderActionAttrs("openPaperExamGrades",[String((exam.id)??'')])}>الدرجات / تعديل الدرجات</button><button class="small-btn danger" type="button" ${renderActionAttrs("deleteItem",["exams",String((exam.id)??'')])}>أرشفة</button></div>`:`<button class="btn ${String(exam.id)===selectedId?'ghost':'primary'} full-width" type="button" ${renderActionAttrs("openAdminExamDetails",[String((exam.id)??'')])}>${String(exam.id)===selectedId?'إغلاق التفاصيل':'فتح بيانات الامتحان'}</button><div class="admin-exam-actions"><button class="small-btn" type="button" ${renderActionAttrs("editLiveExam",[String((exam.id)??'')])}>تعديل</button><button class="small-btn" type="button" ${renderActionAttrs("toggleLiveExam",[String((exam.id)??'')])}>${exam.active===false?'تفعيل':'إيقاف'}</button><button class="small-btn danger" type="button" ${renderActionAttrs("deleteItem",["exams",String((exam.id)??'')])}>أرشفة</button></div>`}</article>`;}).join('');
    content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="clipboard"></span> الاختبارات</span><h2 class="section-title">إدارة الاختبارات</h2><p class="section-desc">إنشاء الامتحان، متابعة المحاولات، والتصحيح من شاشة واحدة منظمة.</p></div><div class="admin-exam-actions"><button class="btn primary" type="button" onclick="toggleExamCreator()"><span data-icon="plus"></span> إضافة اختبار إلكتروني</button><button class="btn ghost" type="button" onclick="openPaperExamGrades()">إضافة امتحان ورقي</button></div></div>
      ${window.renderPaperExamPanel?.(false)||''}
      <div class="admin-exam-kpis"><article><b>${availableExams.length}</b><small>اختبار محفوظ</small></article><article class="warn"><b>${allPending.length}</b><small>تصحيح منتظر</small></article><article><b>${availableExams.filter(exam=>exam.active!==false).length}</b><small>اختبار مفعّل</small></article></div>
      <section id="examCreatorPanel" class="card admin-exam-creator" hidden>
        <div class="admin-workflow-title"><div><span class="kicker">اختبار جديد</span><h3>البيانات والأسئلة</h3></div><button class="small-btn" type="button" onclick="toggleExamCreator(false)">إغلاق</button></div>
        <form id="examFormV6061" class="exam-builder-form"><input type="hidden" name="id">${examStudentPickerHTML()}
          <div class="exam-meta-grid"><div class="field"><label>اسم الاختبار</label><input name="title" required maxlength="200" placeholder="مثال: اختبار الوحدة الأولى"></div><div class="field"><label>الصف</label><select name="grade">${grades()}</select></div><div class="field"><label>المدة بالدقيقة</label><input name="duration" type="number" inputmode="numeric" min="1" max="300" value="20" required></div></div>
          <div class="exam-meta-grid"><div class="field"><label>العام الدراسي</label><input name="academicYear" value="${safe(ctx.academicYear||'')}" maxlength="20"></div><div class="field"><label>الترم</label><select name="term"><option ${ctx.term==='الترم الأول'?'selected':''}>الترم الأول</option><option ${ctx.term==='الترم الثاني'?'selected':''}>الترم الثاني</option></select></div><div class="field"><label>المجموعة</label><select name="group">${targetGroupOptions()}</select></div></div>
          <div class="exam-meta-grid"><div class="field"><label>موعد الفتح</label><input name="openAt" type="datetime-local"></div><div class="field"><label>موعد الإغلاق</label><input name="closeAt" type="datetime-local"></div><label class="option-card"><input type="checkbox" name="allowRetake" value="true"> السماح بإعادة التسليم</label></div>
          <div class="exam-message-grid"><div class="field"><label>تعليمات للطلاب</label><textarea name="instructions" rows="2" maxlength="2000" placeholder="مثال: اقرأ كل سؤال جيدًا قبل الإجابة"></textarea></div><div class="field exam-encouragement-field"><label>رسالة تشجيع تظهر للطالب</label><textarea name="encouragement" rows="2" maxlength="300" placeholder="مثال: حل يا بطل، ركّز في كل سؤال وأنا مستني تفرّحني"></textarea><small>تظهر بوضوح في بطاقة الامتحان وداخل شاشة الحل.</small></div></div>
          <div class="exam-builder-title"><div><h3>أسئلة الامتحان</h3><small>اختياري، صح وغلط، أكمل، مقالي، أو كتابة كود. المجموع: <b id="examCalculatedTotal">1</b> درجة.</small></div><button class="btn ghost" type="button" onclick="addExamQuestion()">+ إضافة سؤال</button></div>
          ${bulkQuestionsPanel('exam')}<div id="examQuestionsBuilder" class="exam-questions-builder">${typeof examBuilderCard==='function'?examBuilderCard(0):''}</div><button class="btn primary full-width" type="submit"><span data-icon="clipboard"></span> حفظ ونشر الاختبار</button>
        </form>
      </section>
      <div class="admin-workflow-title admin-list-title"><div><h3>ملفات الامتحانات</h3><p>افتح امتحانًا واحدًا لعرض بياناته وطلابه ومحاولاته فقط.</p></div></div><div class="admin-exam-grid">${examCards||empty('لا توجد اختبارات محفوظة.')}</div>
      ${currentExam?`<section class="admin-selected-exam" id="adminSelectedExam"><div class="admin-selected-exam-head card"><div><span class="kicker">الامتحان المفتوح الآن</span><h2>${safe(currentExam.title)}</h2><p>${safe(currentExam.grade||'كل المسارات')} · ${safe(currentExam.group||'كل المجموعات')} · ${safe(currentExam.questionCount||0)} سؤال · ${safe(currentExam.duration||20)} دقيقة</p></div><div><button class="btn ghost" type="button" ${renderActionAttrs("recoverExpiredExamSessions",[String(currentExam.id)])}>استعادة جلسات منتهية</button><button class="btn ghost" type="button" onclick="openAdminExamDetails('')">إغلاق الملف</button></div></div>
      <details class="card admin-collapsible" data-pending-exam-corrections ${pending.length?'open':''}><summary>يحتاج تصحيحًا <span class="badge warn">${pending.length}</span></summary><div class="admin-detail-body">${pending.map(examAttemptRowHTML).join('')||empty('لا توجد محاولات معلقة لهذا الامتحان.')}</div></details>
      <details class="card admin-collapsible" open><summary>مين امتحن ومين لسه</summary><div class="admin-detail-body"><div class="exam-attendance-filters"><input id="examAttendanceExam" type="hidden" value="${safe(currentExam.id)}"><label>الصف<select id="examAttendanceGrade"><option value="">كل الصفوف</option>${grades()}</select></label><label>المجموعة<select id="examAttendanceGroup"><option value="">كل المجموعات</option>${(adminData.groups||[]).map(group=>`<option>${safe(group.name||group.group||'')}</option>`).join('')}</select></label></div><div id="examAttendanceRows"></div></div></details>
      <details class="card admin-collapsible" open><summary>محاولات ${safe(currentExam.title)} <span class="badge">${currentAttempts.length}</span></summary><div class="admin-detail-body">${currentAttempts.map(examAttemptRowHTML).join('')||empty('لا توجد محاولات لهذا الامتحان حتى الآن.')}</div></details>
      <details class="card admin-collapsible"><summary>درجات الامتحان وإرسال واتساب <span class="badge">${currentGradeRows.length}</span></summary><div class="admin-detail-body">${currentGradeRows.map(examGradeRowHTML).join('')||empty('لا توجد درجات لهذا الامتحان بعد.')}</div></details></section>`:empty('اختر «فتح بيانات الامتحان» لعرض من امتحن والنتائج والتصحيح.')}`);
    mountExamListFilters(availableExams);
    document.getElementById('examFormV6061')?.addEventListener('submit',saveExamV6061);
    window.bindPaperExamPanel?.();
    bindAdminBuilderDraft(document.getElementById('examFormV6061'),'exam');
    bindBulkQuestions(document.getElementById('examFormV6061'),'exam');
    bindAcademicTarget('examFormV6061');
    document.getElementById('examFormV6061')?.addEventListener('change',updateExamTargetCount);
    document.getElementById('examStudentPicker')?.addEventListener('click',()=>queueMicrotask(updateExamTargetCount));
    updateExamTargetCount();
    ['examAttendanceGrade','examAttendanceGroup'].forEach(id=>document.getElementById(id)?.addEventListener('change',renderExamAttendanceRows));
    if(currentExam)renderExamAttendanceRows();
    hydrateIcons();
  }

  let examListFilters={query:'',grade:'',mode:''};
  function mountExamListFilters(exams){
    const grid=document.querySelector?.('.admin-exam-grid');if(!grid)return;
    const shell=document.createElement('div');shell.className='admin-assessment-picker';
    const controls=document.createElement('div');controls.className='assessment-picker-filters';
    const search=document.createElement('input');search.type='search';search.placeholder='ابحث عن امتحان';search.setAttribute('aria-label','البحث في الامتحانات');search.value=examListFilters.query;
    const grade=document.createElement('select');grade.setAttribute('aria-label','صف الامتحان');
    const mode=document.createElement('select');mode.setAttribute('aria-label','نوع الامتحان');
    const add=(el,value,label)=>{const option=document.createElement('option');option.value=value;option.textContent=label;el.append(option);};
    add(grade,'','كل الصفوف');for(const value of new Set(exams.map(e=>e.grade).filter(Boolean)))add(grade,value,value);
    add(mode,'','كل الأنواع');add(mode,'electronic','إلكتروني');add(mode,'paper','ورقي');
    grade.value=examListFilters.grade;mode.value=examListFilters.mode;
    const count=document.createElement('small');count.setAttribute('role','status');
    controls.append(search,grade,mode);shell.append(controls,count);grid.before(shell);
    const render=()=>{examListFilters={query:search.value,grade:grade.value,mode:mode.value};let visible=0;
      const q=search.value.trim().toLocaleLowerCase('ar');
      Array.from(grid.querySelectorAll('.admin-exam-card')).forEach((card,i)=>{const e=exams[i];const match=!!e&&(!q||[e.title,e.grade,e.group,e.lessonTitle].join(' ').toLocaleLowerCase('ar').includes(q))&&(!grade.value||e.grade===grade.value)&&(!mode.value||(e.assessmentMode==='paper'?'paper':'electronic')===mode.value);card.hidden=!match;if(match)visible++;});
      count.textContent=visible+' من '+exams.length+' امتحان';
    };
    controls.addEventListener('input',render);render();
  }
  function renderExamAttendanceRows(){
    const examId=document.getElementById('examAttendanceExam')?.value||'',grade=document.getElementById('examAttendanceGrade')?.value||'',group=document.getElementById('examAttendanceGroup')?.value||'',box=document.getElementById('examAttendanceRows');
    if(!box)return;
    const exam=adminData.exams.find(row=>String(row.id)===examId);
    if(!exam){box.innerHTML=empty('اختر الامتحان لعرض الطلاب.');return;}
    const same=(left,right)=>typeof adminSameAcademic==='function'?adminSameAcademic(left,right):String(left||'')===String(right||'');
    const targets=new Set((exam.targetStudentCodes||[]).map(String));
    const students=(adminData.students||[]).filter(student=>(!targets.size||targets.has(String(student.studentCode||student.code||student.id)))&&(!grade||same(student.grade||student.track,grade))&&(!group||same(student.group,group))&&(!exam.grade||same(exam.grade,'كل المسارات')||same(student.grade||student.track,exam.grade))&&(!exam.group||same(exam.group,'كل المجموعات')||same(student.group,exam.group)));
    const attempts=adminData.examAttempts||[];
    box.innerHTML=`<div class="exam-attendance-summary"><span class="badge good">امتحن ${students.filter(student=>attempts.some(row=>String(row.examId)===examId&&String(row.studentCode)===String(student.studentCode||student.code))).length}</span><span class="badge warn">لسه ${students.filter(student=>!attempts.some(row=>String(row.examId)===examId&&String(row.studentCode)===String(student.studentCode||student.code))).length}</span></div>${students.map(student=>{const code=student.studentCode||student.code,attempt=attempts.find(row=>String(row.examId)===examId&&String(row.studentCode)===String(code));return `<div class="mobile-row"><div><b>${safe(student.name||student.studentName||'طالب')}</b><small>${safe(code||'')} · ${safe(student.grade||'')} · ${safe(student.group||'')}</small></div><span class="badge ${attempt?'good':'warn'}">${attempt?examAttemptScoreText(attempt):'لم يمتحن'}</span></div>`;}).join('')||empty('لا يوجد طلاب مطابقون للفلاتر.')}`;
  }

  window.openAdminExamDetails=function(id){
    if(!canReplaceExamBuilder())return;
    const current=sessionStorage.getItem('tm-admin-open-exam')||'',next=String(id||'');
    if(next&&next!==current)sessionStorage.setItem('tm-admin-open-exam',next);else sessionStorage.removeItem('tm-admin-open-exam');
    renderExamsV6061();
    if(next&&next!==current)requestAnimationFrame(()=>document.getElementById('adminSelectedExam')?.scrollIntoView({behavior:'smooth',block:'start'}));
  };

  function resetExamCreatorMode(){const form=document.getElementById('examFormV6061');if(!form)return;form.reset();form.dataset.editorDirty='false';form.dataset.draftDirty='false';window.updateExamTargetMode?.('class');form.elements.id.value='';form.querySelector('[data-admin-draft-note]')?.remove();const list=document.getElementById('examQuestionsBuilder');if(list)list.innerHTML=typeof examBuilderCard==='function'?examBuilderCard(0):'';const kicker=document.querySelector('#examCreatorPanel .kicker');if(kicker)kicker.textContent='اختبار جديد';const title=document.querySelector('#examCreatorPanel h3');if(title)title.textContent='البيانات والأسئلة';const submit=form.querySelector('[type="submit"]');if(submit)submit.innerHTML='<span data-icon="clipboard"></span> حفظ ونشر الاختبار';if(typeof updateExamTotal==='function')updateExamTotal();restoreAdminBuilderDraft(form,'exam');}
  let examCreatorReturnFocus=null;
  window.toggleExamCreator=function(force,preserveMode=false){
    const panel=document.getElementById('examCreatorPanel');if(!panel)return;
    if(!panel.hidden&&!preserveMode&&force===true)return;
    if(!preserveMode&&!canReplaceExamBuilder())return;
    const wasHidden=panel.hidden;
    if(wasHidden&&force!==false)examCreatorReturnFocus=document.activeElement?.matches?.('button[onclick="toggleExamCreator()"]')?document.activeElement:document.querySelector('button[onclick="toggleExamCreator()"]');
    panel.hidden=typeof force==='boolean'?!force:!panel.hidden;
    if(!preserveMode)resetExamCreatorMode();
    if(!panel.hidden&&!preserveMode){const form=document.getElementById('examFormV6061');guard.begin(form,'exam');}
    // Let the opened editor paint before scrolling its potentially large question tree.
    if(!panel.hidden)requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(panel.isConnected&&!panel.hidden)panel.scrollIntoView({behavior:'smooth',block:'start'});
    }));
    if(!wasHidden&&panel.hidden){const target=examCreatorReturnFocus;examCreatorReturnFocus=null;requestAnimationFrame(()=>{if(target?.isConnected)target.focus({preventScroll:true});});}
  };

  async function saveExamV6061(event){
    event.preventDefault();
    const form=event.currentTarget,button=form.querySelector('[type="submit"]');
    if(button.disabled)return;
    const questionText=typeof serializeExamQuestions==='function'?serializeExamQuestions():'';
    const questionCount=document.querySelectorAll('#examQuestionsBuilder [data-exam-question]').length;
    if(questionCount&&(!questionText||questionText.split('\n\n').length!==questionCount))return aToast('كمّل كل سؤال والاختيارات وحدد الإجابة الصحيحة');
    if(!questionText)return aToast('أضف سؤالًا واحدًا على الأقل');
    const values=Object.fromEntries(new FormData(form).entries());
    const targetStudentCodes=values.targetingMode==='students'?[...form.querySelectorAll('[data-exam-target-student] input:checked')].map(input=>String(input.value)):[];
    if(values.targetingMode==='students'&&!targetStudentCodes.length)return aToast('اختر طالبًا واحدًا على الأقل للامتحان');
    if(targetStudentCodes.length>500)return aToast('الحد الأقصى 500 طالب للتخصيص');
    if(values.openAt&&values.closeAt&&new Date(values.closeAt)<=new Date(values.openAt))return aToast('موعد الإغلاق يجب أن يكون بعد موعد الفتح');
    button.disabled=true;button.classList.add('is-loading');guard.pending(form,true);
    let exam=null;
    try{
      if(!window.MFCloud?.saveContent)throw new Error('Content service unavailable');
      const parsed=questionText&&typeof parseExamQuestions==='function'?parseExamQuestions(questionText):[],existing=values.id?adminData.exams.find(row=>String(row.id)===String(values.id)):null;
      const individual=targetStudentCodes.length>0,scheduleId=individual?'':selectedScheduleId(form);
      exam={...existing,...values,id:values.id||`ex-${Date.now()}`,targetStudentCodes,grade:individual?'كل المسارات':values.grade,group:individual?'كل المجموعات':values.group,scheduleId,groupId:scheduleId,openAt:typeof localDateTimeToIso==='function'?localDateTimeToIso(values.openAt):values.openAt,closeAt:typeof localDateTimeToIso==='function'?localDateTimeToIso(values.closeAt):values.closeAt,text:questionText,duration:Math.max(1,Math.min(300,Number(values.duration)||20)),allowRetake:values.allowRetake==='true',active:existing?.active!==false,published:true,questionCount:parsed.length,totalScore:typeof updateExamTotal==='function'?updateExamTotal():parsed.length,mcqCount:parsed.filter(row=>row.type==='mcq'||row.type==='truefalse').length,fillCount:parsed.filter(row=>row.type==='fill').length,essayCount:parsed.filter(row=>row.type==='essay'||row.type==='code').length,createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
      if(window.confirmAdminContentRelease&&!await window.confirmAdminContentRelease(exam,{kind:'امتحان',form}))return;
      const saved=await window.MFCloud.saveContent('exams',exam),index=adminData.exams.findIndex(row=>String(row.id)===String(exam.id));
      if(index>=0)adminData.exams[index]={...exam,...saved};else adminData.exams.push({...exam,...saved});clearAdminBuilderDraft('exam',form);sessionStorage.setItem('tm-admin-open-exam',exam.id);saveData(adminData);window.MFCloud?.logActivity?.(existing?'تم تعديل اختبار':'تم نشر اختبار',{examId:exam.id,grade:exam.grade,group:exam.group}).catch(()=>{});aToast(existing?'تم حفظ كل تعديلات الاختبار':'تم حفظ ونشر الاختبار');renderExamsV6061();
    }catch(error){aToast(adminActionErrorMessage(error,error?.message||'تعذر حفظ الاختبار.'));}
    finally{guard.pending(form,false);button.disabled=false;button.classList.remove('is-loading');}
  }

  window.recoverExpiredExamSessions=async function(id){
    const exam=adminData.exams.find(row=>String(row.id)===String(id));if(!exam)return;
    const entered=prompt('أكواد الطلاب المطلوب تفويض محاولة جديدة لهم في هذا الامتحان فقط (حتى 25 كودًا، مفصولة بمسافات أو فواصل). الجلسات النشطة والنتائج المسلّمة لن تتغير.');
    if(!entered)return;
    const codes=[...new Set(entered.trim().split(/[\s,،]+/).filter(Boolean))];
    if(!codes.length||codes.length>25)return aToast('حدد من 1 إلى 25 كود طالب');
    if(!confirm('تفويض محاولة جديدة للجلسات المنتهية فقط؟ سيُحفظ تاريخ المحاولات والإجابات السابقة.'))return;
    if(window.__tmExamRecoveryPending)return;window.__tmExamRecoveryPending=true;
    try{const result=await window.MFCloud.saveContent('exams',{id:exam.id},codes);aToast(`تم تفويض الاستعادة لـ ${result.recoveryAuthorized} طالب. يفتح الطالب الامتحان من جديد.`);}catch(error){aToast(adminActionErrorMessage(error,'تعذر تفويض الاستعادة.'));}finally{window.__tmExamRecoveryPending=false;}
  };

  window.toggleLiveExam=async function(id){const exam=adminData.exams.find(row=>String(row.id)===String(id));if(!exam)return;const previous=exam.active;exam.active=exam.active===false;try{await window.MFCloud?.saveContent?.('exams',exam);saveData(adminData);aToast(exam.active?'تم تفعيل الامتحان':'تم إيقاف الامتحان');renderExamsV6061();}catch(error){exam.active=previous;aToast(adminActionErrorMessage(error,'تعذر تحديث حالة الامتحان.'));}};
  window.editLiveExam=function(id){
    const exam=adminData.exams.find(row=>String(row.id)===String(id));if(!exam)return;
    if(!canReplaceExamBuilder())return;
    window.toggleExamCreator(true,true);const form=document.getElementById('examFormV6061');if(!form)return;
    const kicker=document.querySelector('#examCreatorPanel .kicker');if(kicker)kicker.textContent='وضع التعديل';const heading=document.querySelector('#examCreatorPanel h3');if(heading)heading.textContent=`تعديل: ${exam.title||'اختبار'}`;
    ['id','title','grade','duration','academicYear','term','group','instructions','encouragement'].forEach(name=>{if(form.elements[name])form.elements[name].value=exam[name]??'';});
    form.elements.openAt.value=typeof isoToLocalDateTimeInput==='function'?isoToLocalDateTimeInput(exam.openAt):String(exam.openAt||'').slice(0,16);
    form.elements.closeAt.value=typeof isoToLocalDateTimeInput==='function'?isoToLocalDateTimeInput(exam.closeAt):String(exam.closeAt||'').slice(0,16);form.elements.allowRetake.checked=exam.allowRetake===true;
    const questions=typeof parseExamQuestions==='function'?parseExamQuestions(exam.text||''):[],list=document.getElementById('examQuestionsBuilder');
    list.innerHTML=(questions.length?questions:[{type:'mcq',question:'',options:['','','',''],mark:1}]).map((_,index)=>examBuilderCard(index)).join('');
    [...list.querySelectorAll('[data-exam-question]')].forEach((card,index)=>{const question=questions[index]||{};const type=question.type==='truefalse'?'truefalse':question.type==='code'?'code':question.type==='essay'?'essay':question.type==='fill'?'fill':'mcq';card.querySelector('[data-question-type]').value=type;updateExamQuestionType(card.querySelector('[data-question-type]'));card.querySelector('[data-question-text]').value=question.question||'';card.querySelector('[data-question-mark]').value=question.mark||1;[...card.querySelectorAll('[data-question-option]')].forEach((input,optionIndex)=>{input.value=question.options?.[optionIndex]||'';});const answer=card.querySelector('[data-correct-answer]');if(answer)answer.value=question.answer||question.optionLabels?.[question.options?.indexOf(question.answer)]||'';const model=card.querySelector('[data-question-model]');if(model)model.value=question.modelAnswer||'';});
    const targets=new Set((exam.targetStudentCodes||[]).map(String));form.elements.targetingMode.value=targets.size?'students':'class';restoreAssessmentTargets(form,'exam',[...targets]);window.updateExamTargetMode(form.elements.targetingMode.value);
    guard.begin(form,'exam');updateExamTotal();form.querySelector('[type="submit"]').innerHTML='<span data-icon="clipboard"></span> حفظ كل التعديلات';form.scrollIntoView({behavior:'smooth',block:'start'});hydrateIcons();
  };

  function assignmentTypeFields(){return `<div data-assignment-fields="mcq" class="assignment-type-fields"><div class="field"><label>الاختيارات</label><div class="assignment-choice-inputs">${[0,1,2,3].map(index=>`<input name="choice${index}" maxlength="700" placeholder="الاختيار ${index+1}" ${index<2?'required':''}>`).join('')}</div></div><div class="field"><label>الإجابة الصحيحة</label><select name="correctIndex"><option value="0">الاختيار 1</option><option value="1">الاختيار 2</option><option value="2">الاختيار 3</option><option value="3">الاختيار 4</option></select></div></div><div data-assignment-fields="truefalse" class="assignment-type-fields" hidden><input name="choice0" value="صح" disabled><input name="choice1" value="غلط" disabled><div class="field"><label>الإجابة الصحيحة</label><select name="correctIndex" disabled><option value="0">صح</option><option value="1">غلط</option></select></div></div><div data-assignment-fields="code" class="assignment-type-fields" hidden><div class="field"><label>لغة البرمجة</label><select name="language"><option value="python">Python</option><option value="javascript">JavaScript</option><option value="cpp">C++</option><option value="java">Java</option><option value="csharp">C#</option></select></div><div class="field"><label>كود البداية الاختياري</label><textarea name="starterCode" dir="ltr" rows="5" maxlength="12000" spellcheck="false" placeholder="# اكتب كود البداية هنا"></textarea></div></div>`;}

  function homeworkQuestionCard(index){return `<article class="exam-builder-question homework-builder-question" data-homework-question><div class="exam-question-head"><b>سؤال <span data-homework-number>${index+1}</span></b><button class="small-btn danger" type="button" onclick="removeHomeworkQuestion(this)">حذف</button></div><div class="exam-meta-grid"><div class="field"><label>نوع السؤال</label><select data-homework-type onchange="updateHomeworkQuestionType(this)"><option value="mcq">اختياري</option><option value="truefalse">صح أو غلط</option><option value="fill">أكمل</option><option value="text">مقالي/كتابي</option><option value="code">كتابة كود</option></select></div><div class="field"><label>درجة السؤال</label><input data-homework-mark type="number" min="0.25" step="0.25" value="1" required oninput="updateHomeworkTotal()"></div></div><div class="field"><label>نص السؤال</label><textarea data-homework-text rows="2" required></textarea></div><div data-homework-auto><div class="exam-options-grid">${['أ','ب','ج','د'].map((label,i)=>`<label><span>${label}</span><input data-homework-option="${i}" required placeholder="الاختيار ${label}"></label>`).join('')}</div><div class="field"><label>الإجابة الصحيحة</label><select data-homework-correct required><option value="">حدد الإجابة</option>${[0,1,2,3].map(i=>`<option value="${i}">الاختيار ${i+1}</option>`).join('')}</select></div></div><div data-homework-written hidden><div class="field"><label>الإجابة النموذجية الاختيارية</label><textarea data-homework-model rows="2"></textarea></div><div class="field" data-homework-language hidden><label>لغة البرمجة</label><select data-homework-code-language><option value="python">Python</option><option value="javascript">JavaScript</option><option value="cpp">C++</option><option value="java">Java</option><option value="csharp">C#</option></select></div></div><button class="btn ghost add-question-under" type="button" onclick="addHomeworkQuestionAfter(this)">+ إضافة سؤال تحته</button></article>`;}
  function renumberHomeworkQuestions(){document.querySelectorAll('[data-homework-question]').forEach((card,index)=>{const number=card.querySelector('[data-homework-number]');if(number)number.textContent=index+1;});updateHomeworkTotal();guard.changed(document.getElementById('assignmentFormV6061'));}
  window.addHomeworkQuestion=function(){const list=document.getElementById('homeworkQuestionsBuilder');if(!list)return;list.insertAdjacentHTML('beforeend',homeworkQuestionCard(list.children.length));renumberHomeworkQuestions();};
  window.addHomeworkQuestionAfter=function(button){const card=button.closest('[data-homework-question]');card?.insertAdjacentHTML('afterend',homeworkQuestionCard(0));renumberHomeworkQuestions();card?.nextElementSibling?.scrollIntoView({behavior:'smooth',block:'center'});};
  window.removeHomeworkQuestion=function(button){const list=document.getElementById('homeworkQuestionsBuilder');if(!list||list.children.length<=1)return aToast('لازم الواجب يحتوي على سؤال واحد على الأقل');button.closest('[data-homework-question]')?.remove();renumberHomeworkQuestions();};
  window.updateHomeworkTotal=function(){const total=[...document.querySelectorAll('[data-homework-mark]')].reduce((sum,input)=>sum+(Number(input.value)||0),0),output=document.getElementById('homeworkCalculatedTotal');if(output)output.textContent=total;return total;};
  window.updateHomeworkQuestionType=function(select){const card=select.closest('[data-homework-question]'),type=select.value,auto=card.querySelector('[data-homework-auto]'),written=card.querySelector('[data-homework-written]'),language=card.querySelector('[data-homework-language]'),options=[...card.querySelectorAll('[data-homework-option]')],correct=card.querySelector('[data-homework-correct]');const model=card.querySelector('[data-homework-model]');model.required=type==='fill';model.maxLength=2000;written.querySelector('label').textContent=type==='fill'?'الإجابات المقبولة (كل بديل في سطر أو افصل بـ |) — فراغ واحد لكل سؤال':'الإجابة النموذجية الاختيارية';const isAuto=type==='mcq'||type==='truefalse';auto.hidden=!isAuto;written.hidden=isAuto;language.hidden=type!=='code';options.forEach((input,index)=>{const hidden=type==='truefalse'&&index>1;input.closest('label').hidden=hidden;input.required=isAuto&&!hidden;if(type==='truefalse')input.value=index===0?'صح':index===1?'غلط':'';});correct.required=isAuto;if(type==='truefalse')correct.innerHTML='<option value="">حدد الإجابة</option><option value="0">صح</option><option value="1">غلط</option>';else correct.innerHTML='<option value="">حدد الإجابة</option>'+[0,1,2,3].map(i=>`<option value="${i}">الاختيار ${i+1}</option>`).join('');};
  function serializeHomeworkQuestions(){return [...document.querySelectorAll('[data-homework-question]')].map(card=>{const type=card.querySelector('[data-homework-type]').value,question=card.querySelector('[data-homework-text]').value.trim(),mark=Number(card.querySelector('[data-homework-mark]').value||1),choices=[...card.querySelectorAll('[data-homework-option]')].filter(input=>!input.closest('label').hidden).map(input=>input.value.trim()),correctRaw=card.querySelector('[data-homework-correct]').value,correctIndex=correctRaw===''?null:Number(correctRaw),modelAnswer=card.querySelector('[data-homework-model]')?.value.trim()||'',language=card.querySelector('[data-homework-code-language]')?.value||'';if(!question||!mark||type==='fill'&&(!modelAnswer||modelAnswer.length>2000||!modelAnswer.split(/[\n|]+/).some(value=>value.trim())))return null;if((type==='mcq'||type==='truefalse')&&(choices.length<2||choices.some(value=>!value)||!Number.isInteger(correctIndex)||correctIndex<0||correctIndex>=choices.length))return null;return {type,question,mark,choices:type==='mcq'||type==='truefalse'?choices:[],correctIndex:type==='mcq'||type==='truefalse'?correctIndex:null,modelAnswer,language};});}
  function homeworkSubmissionHTML(row,editingCorrection=false){const answers=Array.isArray(row.answers)?row.answers:[],ready=row.score!==null&&row.score!==undefined&&!row.needsManualReview;return `<details class="assignment-submission-row" data-homework-submission-id="${safe(row.id)}" data-homework-reviewed="${ready}" data-homework-percentage="${ready?Number(row.score)/Math.max(1,Number(row.maxScore||100))*100:0}"><summary><span><b>${safe(row.studentName||'طالب')}</b><small>${safe(row.studentCode||'')} · ${safe(row.homeworkTitle||row.title||'واجب')} · محاولة ${safe(row.attemptNumber||1)}</small></span><span class="badge ${ready?'good':'warn'}">${ready?`${safe(row.score)} من ${safe(row.maxScore||100)}`:'يحتاج تصحيحًا'}</span></summary>${row.method==='student_assignment_file'?`<button type="button" class="btn ghost" data-open-assignment-file="${safe(row.id)}">فتح ملف الإجابة</button>`:''}${answers.length?`<div class="homework-admin-answer-list">${answers.map((answer,index)=>`<div class="correction-question-v40"><b>${index+1}. ${safe(answer.question||'سؤال')} (${safe(answer.mark||1)} درجة)</b><p>إجابة الطالب: ${safe(answer.answer||'-')}</p><p>النموذج: ${safe(answer.correctAnswer||'تصحيح المدرس')}</p>${(row.needsManualReview||editingCorrection)?`<label>الدرجة المستحقة <input type="number" inputmode="decimal" data-homework-award="${index}" data-submission-id="${safe(row.id)}" min="0" max="${safe(answer.mark||1)}" step="0.25" value="${safe(answer.awardedMark??0)}"></label>`:`<span class="badge ${answer.correct?'good':'danger'}">${answer.correct?'صحيحة':'خاطئة'} · ${safe(answer.awardedMark||0)} من ${safe(answer.mark||1)}</span>`}</div>`).join('')}${(row.needsManualReview||editingCorrection)?`<button class="btn primary" type="button" ${renderActionAttrs("saveHomeworkCorrection",[String((row.id)??'')],true)}>حفظ تصحيح الواجب</button>`:''}</div>`:`<pre>${safe(String(row.answer||'').slice(0,3000)||'لا توجد إجابة نصية.')}</pre>`}${ready?`<button class="btn ghost" type="button" data-homework-edit-correction="${safe(row.id)}" data-homework-cancel="${editingCorrection}">${editingCorrection?'إلغاء التعديل':'تعديل التصحيح'}</button>`:''}<button class="btn ghost" type="button" ${renderActionAttrs("grantHomeworkRetakeAdmin",[String((row.assignmentId)??''),String((row.studentCode)??'')])}>فتح محاولة إضافية</button></details>`;}
  window.grantHomeworkRetakeAdmin=async function(assignmentId,studentCode){const reason=prompt('اكتب سبب فتح المحاولة الإضافية:','');if(!reason||reason.trim().length<3)return;try{const result=await window.MFCloud?.grantHomeworkRetake?.({assignmentId,studentCode,reason:reason.trim()});if(!result?.ok)throw new Error('لم يؤكد الخادم فتح المحاولة');aToast(`تم فتح المحاولة رقم ${result.attemptNumber}`);}catch(error){aToast(adminActionErrorMessage(error,error?.message||'تعذر فتح المحاولة الإضافية.'));}};
  window.saveHomeworkCorrection=async function(id,button){
    const activeButton=button instanceof HTMLButtonElement?button:null;
    const activeCard=activeButton?.closest('.assignment-submission-row')||null;
    if(activeButton?.disabled)return;
    try{
      if(!window.MFCloud?.reviewHomeworkSubmission)throw new Error('Homework review service unavailable');
      const inputs=[...(activeCard||document).querySelectorAll('[data-submission-id]')].filter(input=>input.dataset.submissionId===String(id)),awarded={};
      if(!inputs.length)throw new Error('لم يتم العثور على درجات التصحيح. افتح الواجب مرة أخرى.');
      inputs.forEach(input=>{const max=Math.max(.25,Number(input.max||1)),value=Number(input.value);if(!Number.isFinite(value)||value<0||value>max)throw new Error(`اكتب درجة صحيحة من 0 إلى ${max}`);awarded[input.dataset.homeworkAward]=value;});
      if(activeButton){activeButton.disabled=true;activeButton.setAttribute('aria-busy','true');activeButton.classList.add('is-loading');activeButton.textContent='جارٍ حفظ التصحيح…';}
      const result=await window.MFCloud.reviewHomeworkSubmission({submissionId:String(id),awarded});
      if(!result?.ok)throw new Error('الخادم لم يؤكد حفظ التصحيح');
      const applyCorrection=row=>{
        row.score=result.score;row.maxScore=result.maxScore;row.needsManualReview=false;row.approved=true;row.status='تم تصحيح الواجب';
        (row.answers||[]).forEach((answer,index)=>{answer.awardedMark=Number(awarded[index]??answer.awardedMark??0);answer.correct=answer.awardedMark===Number(answer.mark||1);answer.teacherReviewed=true;});
      };
      let correctedRow=null,owner=null;
      for(const report of homeworkWorkspaceReports.values()){
        for(const student of report.students||[]){
          if(String(student.submission?.id)!==String(id))continue;
          applyCorrection(student.submission);correctedRow=student.submission;owner=student;
        }
      }
      for(const student of adminData.students||[]){
        const row=(student.homeworks||[]).find(item=>String(item.id)===String(id));
        if(!row)continue;
        applyCorrection(row);
        correctedRow=row;owner=student;break;
      }
      saveData(adminData);
      const visibleCards=[...document.querySelectorAll('[data-homework-submission-id]')].filter(card=>card.dataset.homeworkSubmissionId===String(id));
      if(activeCard&&!visibleCards.includes(activeCard))visibleCards.push(activeCard);
      for(const card of visibleCards){
        if(!correctedRow)continue;
        const shell=document.createElement('div');
        shell.innerHTML=homeworkSubmissionHTML({...correctedRow,studentName:correctedRow.studentName||owner?.name||owner?.studentName,studentCode:correctedRow.studentCode||owner?.studentCode});
        const replacement=shell.firstElementChild;
        if(replacement){replacement.open=card.open===true;const activeCard=card;activeCard.replaceWith(replacement);}
      }
      const file=document.querySelector('#homeworkAttendanceRows .homework-admin-file');
      if(file){
        const graded=[...file.querySelectorAll('[data-homework-reviewed="true"]')];
        const count=file.querySelector('[data-homework-graded-count]'),average=file.querySelector('[data-homework-average]');
        if(count)count.textContent='المصحح '+graded.length;
        if(average)average.textContent='المتوسط '+(graded.length?Math.round(graded.reduce((sum,card)=>sum+Number(card.dataset.homeworkPercentage||0),0)/graded.length):0)+'%';
      }
      hydrateIcons();
      aToast(`تم حفظ التصحيح: ${result.score} من ${result.maxScore}`);
    }catch(error){aToast(adminActionErrorMessage(error,error?.message&&/درجة|درجات/.test(error.message)?error.message:'تعذر حفظ تصحيح الواجب. لم تتغير الدرجات؛ تحقق من الإنترنت وحاول مرة أخرى.'));}
    finally{if(activeButton?.isConnected){activeButton.disabled=false;activeButton.removeAttribute('aria-busy');activeButton.classList.remove('is-loading');activeButton.textContent='حفظ تصحيح الواجب';}}
  };

  // Reuse the existing individual-homework selector inside the exam editor.
  function examStudentPickerHTML(){return homeworkStudentPickerHTML().replaceAll('homework','exam').replaceAll('Homework','Exam').replace('إرسال الواجب إلى','إتاحة الامتحان إلى').replace('class="exam-targeting-card"','class="exam-targeting-card homework-targeting-card"').replace('class="exam-student-picker"','class="exam-student-picker homework-student-picker"').replace('class="exam-picker-actions"','class="exam-picker-actions homework-picker-actions"')+'<p class="section-desc" data-exam-target-count aria-live="polite"></p>';}
  function restoreAssessmentTargets(form,kind,codes){const wanted=new Set((codes||[]).map(String)),picker=form.querySelector(kind==='exam'?'#examStudentPicker':'#homeworkStudentPicker');for(const code of wanted){if([...picker.querySelectorAll('input')].some(input=>input.value===code))continue;const row=document.createElement('label');row.setAttribute(`data-${kind}-target-student`,'');row.dataset.search=code.toLowerCase();const input=document.createElement('input');input.type='checkbox';input.value=code;const span=document.createElement('span');span.textContent=code+' — طالب محدد سابقًا (بياناته غير محمّلة)';row.append(input,span);picker.append(row);}picker.querySelectorAll('input[type="checkbox"]').forEach(input=>{input.checked=wanted.has(input.value);});}
  function updateExamTargetCount(){const form=document.getElementById('examFormV6061'),count=form?.querySelectorAll('[data-exam-target-student] input:checked').length||0,out=form?.querySelector('[data-exam-target-count]');if(out)out.textContent=form.elements.targetingMode.value==='students'?`المحدد: ${count} طالب — يظهر الامتحان لهم فقط`:'الامتحان مخصص للصف والمجموعة المحددين';}
  window.updateExamTargetMode=function(mode){const individual=mode==='students',form=document.getElementById('examFormV6061');if(!form)return;form.querySelector('#examStudentPicker').hidden=!individual;form.querySelector('#examStudentSearchField').hidden=!individual;form.querySelectorAll('select[name="grade"],select[name="group"]').forEach(input=>{input.disabled=individual;input.closest('.field')?.classList.toggle('is-muted',individual);});updateExamTargetCount();};
  window.filterExamStudentPicker=function(value){const query=String(value||'').trim().toLowerCase();document.querySelectorAll('[data-exam-target-student]').forEach(row=>{row.hidden=!!query&&!String(row.dataset.search||'').includes(query);});};
  function homeworkStudentPickerHTML(){
    const students=(adminData.students||[]).filter(student=>student.active!==false).slice().sort((a,b)=>String(a.name||a.studentName||'').localeCompare(String(b.name||b.studentName||''),'ar'));
    return `<div class="homework-targeting-card"><div class="exam-meta-grid"><div class="field"><label>إرسال الواجب إلى</label><select name="targetingMode" onchange="updateHomeworkTargetMode(this.value)"><option value="class">صف أو مجموعة كاملة</option><option value="students">طلاب محددون فقط</option></select></div><div class="field" id="homeworkStudentSearchField" hidden><label>البحث عن طالب</label><input id="homeworkStudentSearch" type="search" placeholder="الاسم أو كود الطالب" oninput="filterHomeworkStudentPicker(this.value)"></div></div><div id="homeworkStudentPicker" class="homework-student-picker" hidden><div class="homework-picker-actions"><b>اختر الطلاب المطلوبين</b><button class="small-btn ghost" type="button" onclick="document.querySelectorAll('[data-homework-target-student]:not([hidden]) input').forEach(input=>input.checked=true)">اختيار الظاهر</button><button class="small-btn ghost" type="button" onclick="document.querySelectorAll('[data-homework-target-student] input').forEach(input=>input.checked=false)">إلغاء الكل</button></div>${students.map(student=>{const code=student.studentCode||student.code||student.id||'';return `<label data-homework-target-student data-search="${safe(`${student.name||student.studentName||''} ${code} ${student.grade||''} ${student.group||''}`.toLowerCase())}"><input type="checkbox" value="${safe(code)}"><span><b>${safe(student.name||student.studentName||'طالب')}</b><small>${safe(code)} · ${safe(student.grade||'')} · ${safe(student.group||'بدون مجموعة')}</small></span></label>`;}).join('')||empty('لا يوجد طلاب نشطون.')}</div></div>`;
  }
  window.updateHomeworkTargetMode=function(mode){const individual=mode==='students',picker=document.getElementById('homeworkStudentPicker'),search=document.getElementById('homeworkStudentSearchField'),form=document.getElementById('assignmentFormV6061');if(picker)picker.hidden=!individual;if(search)search.hidden=!individual;form?.querySelectorAll('select[name="grade"],select[name="group"]').forEach(input=>{input.disabled=individual;input.closest('.field')?.classList.toggle('is-muted',individual);});};
  window.filterHomeworkStudentPicker=function(value){const query=String(value||'').trim().toLowerCase();document.querySelectorAll('[data-homework-target-student]').forEach(row=>{row.hidden=!!query&&!String(row.dataset.search||'').includes(query);});};

  function renderMaterialsV6061(){
    fresh();
    const materials=(adminData.materials||[]).filter(row=>String(row.lectureCategory||row.materialType||'').toLowerCase()!=='theory').slice().reverse(),questions=(adminData.questions||[]).slice().reverse(),assignments=(adminData.assignments||[]).slice().reverse();
    const submissions=(adminData.students||[]).flatMap(student=>(student.homeworks||[]).filter(row=>row.assignmentId).map(row=>({...row,studentName:row.studentName||student.name||student.studentName,studentCode:row.studentCode||student.studentCode}))).sort((a,b)=>String(b.submittedAt||b.updatedAt||'').localeCompare(String(a.submittedAt||a.updatedAt||'')));
    const currentAssignment=assignments.find(row=>row.archived!==true&&row.active!==false)||assignments.find(row=>row.archived!==true)||null;
    const currentSubmissions=currentAssignment?submissions.filter(row=>String(row.assignmentId)===String(currentAssignment.id)):[];
    content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="book-open"></span> المحاضرات والواجبات</span><h2 class="section-title">محتوى الطلاب حسب الصف</h2><p class="section-desc">ارفع PDF الشرح أو أضف واجبًا اختياريًا أو برمجيًا؛ لن يظهر إلا لطلاب الصف المحدد بعد كتابة الكود.</p></div></div>
      <div class="admin-content-workflow-grid">
        <form id="materialFormV6061" class="card admin-workflow-form"><span class="iconbox" data-icon="upload"></span><h3>إضافة محاضرة عملي</h3><div class="field"><label>العنوان</label><input name="title" required maxlength="200" placeholder="مثال: تطبيق عملي على المتغيرات"></div><div class="exam-meta-grid"><div class="field"><label>الصف</label><select name="grade">${grades()}</select></div><div class="field"><label>المجموعة</label><select name="group">${targetGroupOptions()}</select></div><div class="field"><label>اسم المحاضرة</label><input name="lecture" maxlength="120" placeholder="المحاضرة الثالثة"></div></div><div class="field"><label>رابط المحاضرة على Google Drive</label><input name="linkUrl" type="url" inputmode="url" maxlength="2000" placeholder="https://drive.google.com/..."><small>يمكنك إضافة رابط Drive أو ملف أو الاثنين معًا.</small></div><div class="field"><label>وصف مختصر</label><textarea name="desc" rows="3" maxlength="1200"></textarea></div><label class="admin-file-drop"><span><b>PDF أو صورة (اختياري)</b><small>بحد أقصى 15MB — اتركه فارغًا لو أضفت رابط Drive</small></span><input name="file" type="file" accept="application/pdf,.pdf,image/*"></label><div class="theory-form-actions"><button class="btn primary" type="submit">حفظ ونشر المحاضرة</button><button class="btn ghost" type="button" data-practical-cancel onclick="cancelPracticalLectureEdit()" hidden>إلغاء التعديل</button></div></form>
        <form id="questionFormV6061" class="card admin-workflow-form"><span class="iconbox" data-icon="help-circle"></span><h3>إضافة سؤال شرح</h3><div class="field"><label>عنوان السؤال</label><input name="title" required maxlength="200"></div><div class="exam-meta-grid"><div class="field"><label>الصف</label><select name="grade">${grades()}</select></div><div class="field"><label>المجموعة</label><select name="group">${targetGroupOptions()}</select></div></div><div class="field"><label>نص السؤال</label><textarea name="content" required rows="3" maxlength="4000"></textarea></div><div class="field"><label>الإجابة النموذجية</label><textarea name="answer" rows="3" maxlength="4000"></textarea></div><button class="btn primary" type="submit">حفظ السؤال</button></form>
        <form id="assignmentFormV6061" class="card admin-workflow-form assignment-admin-form homework-full-builder"><span class="iconbox" data-icon="file-text"></span><h3>إنشاء واجب الحصة</h3><p class="section-desc">اعمل واجبًا كاملًا وحدد صفًا كاملًا أو طلابًا بأسمائهم.</p>${homeworkStudentPickerHTML()}<div class="exam-meta-grid"><div class="field"><label>عنوان الواجب</label><input name="title" required maxlength="200" placeholder="مثال: واجب الحصة الثالثة"></div><div class="field"><label>اسم الحصة</label><input name="lessonTitle" required maxlength="200" placeholder="مثال: المتغيرات في Python"></div><div class="field"><label>رقم الحصة</label><input name="lessonNumber" maxlength="30" placeholder="3"></div></div><div class="exam-meta-grid"><div class="field"><label>الصف</label><select name="grade">${grades()}</select></div><div class="field"><label>المجموعة</label><select name="group">${targetGroupOptions()}</select></div><div class="field"><label>وقت ظهور الواجب</label><input name="publishAt" type="datetime-local"></div><div class="field"><label>آخر موعد للتسليم</label><input name="dueDate" type="date"></div></div><div class="field"><label>تعليمات الواجب</label><textarea name="description" rows="2" maxlength="3000"></textarea></div><input type="hidden" name="revealCorrectAnswersAfterGrading" value="true"><input type="hidden" name="revealCorrectAnswersAfterClose" value="false"><div class="homework-solution-policy"><span data-icon="user-check"></span><div><b>نموذج الحل مفعّل تلقائيًا</b><small>بعد التصحيح يرى الطالب الإجابة الصحيحة للأسئلة التي أخطأ فيها فقط. الأسئلة الصحيحة لا يُعرض مفتاح إجابتها.</small></div></div><div class="exam-builder-title"><div><h3>أسئلة الواجب</h3><small>اختياري، صح وغلط، أكمل، مقالي أو كود. المجموع: <b id="homeworkCalculatedTotal">1</b> درجة.</small></div><button class="btn ghost" type="button" onclick="addHomeworkQuestion()">+ إضافة سؤال</button></div>${bulkQuestionsPanel('homework')}<div id="homeworkQuestionsBuilder" class="exam-questions-builder">${homeworkQuestionCard(0)}</div><button class="btn primary" type="submit">حفظ ونشر واجب الحصة</button></form>
      </div>
      <div class="admin-content-lists"><section class="card"><div class="admin-workflow-title"><h3>محاضرات العملي وملفاتها</h3><span class="badge">${materials.length}</span></div>${materials.map(row=>{const driveUrl=normalizeDriveUrl(row.linkUrl||'');return `<div class="admin-content-row"><div><b>${safe(row.title)}</b><small>${safe(row.grade||'')} ${row.fileName?`· ${safe(row.fileName)}`:''}${driveUrl?' · رابط Drive':''}</small></div>${driveUrl?`<a class="small-btn primary" href="${safe(googleDriveUrl(driveUrl))}" target="_blank" rel="noopener noreferrer">Drive</a>`:''}${row.fileUrl?`<a class="small-btn" href="${safe(httpsFileUrl(row.fileUrl))}" target="_blank" rel="noopener noreferrer">الملف</a>`:''}${(['theory','practical'].includes(row.lectureCategory)||['theory','practical'].includes(row.materialType)||['class-link','theory-lecture','practical-lecture'].includes(row.resourceType))?`<button class="small-btn" type="button" data-summary-manage data-summary-collection="materials" data-summary-id="${safe(row.id)}">صورة الملخص</button>`:''}<button class="small-btn" type="button" ${renderActionAttrs("editPracticalLecture",[String((row.id)??'')])}>تعديل</button><button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["materials",String((row.id)??'')])}>حذف</button></div>`;}).join('')||empty('لا توجد محاضرات عملي بعد.')}</section>
      <section class="card"><div class="admin-workflow-title"><div><h3>كل واجبات الحصص</h3><p>الحالية والقديمة والمؤرشفة.</p></div><span class="badge good">${assignments.length}</span></div>${assignments.map(row=>{const status=row.archived===true?'مؤرشف':row.lifecycleStatus==='scheduled'?'مجدول':row.lifecycleStatus==='ended'?'انتهى':row.active===false?'متوقف':'منشور';return `<div class="admin-content-row"><div><b>${safe(row.title)}</b><small>${safe(row.lessonTitle||'بدون اسم حصة')} ${row.lessonNumber?`· الحصة ${safe(row.lessonNumber)}`:''} · ${Array.isArray(row.targetStudentCodes)&&row.targetStudentCodes.length?`${safe(row.targetStudentCodes.length)} طلاب محددين`:safe(row.grade||'')} · ${safe(row.questionCount||1)} سؤال · من ${safe(row.totalScore||1)}${row.dueDate?` · حتى ${safe(row.dueDate)}`:''}</small></div><span class="badge ${status==='منشور'?'good':'warn'}">${status}</span><button class="small-btn primary" type="button" ${renderActionAttrs("openHomeworkAdminFile",[String((row.id)??'')])}>فتح الملف</button>${row.archived===true?'':`<button type="button" class="small-btn" ${renderActionAttrs("toggleLiveHomework",[String((row.id)??'')])}>${row.active===false?'تفعيل':'إيقاف'}</button><button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["assignments",String((row.id)??'')])}>أرشفة</button>`}</div>`;}).join('')||empty('لا توجد واجبات بعد.')}</section>
      <section class="card"><div class="admin-workflow-title"><h3>أسئلة الشرح</h3><span class="badge">${questions.length}</span></div>${questions.map(row=>`<div class="admin-content-row"><div><b>${safe(row.title)}</b><small>${safe(row.grade||'')}</small></div><button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["questions",String((row.id)??'')])}>حذف</button></div>`).join('')||empty('لا توجد أسئلة شرح.')}</section>
      <section class="card admin-content-full"><div class="admin-workflow-title"><div><h3>تسليمات الواجب الحالي</h3><p>${currentAssignment?`الواجب: ${safe(currentAssignment.title||'بدون عنوان')} — تظهر هنا تسليماته فقط، والسجلات السابقة محفوظة في فلتر المتابعة.`:'انشر واجبًا لعرض تسليماته هنا.'}</p></div><span class="badge good">${currentSubmissions.length}</span></div><div class="assignment-submission-list">${currentSubmissions.map(homeworkSubmissionHTML).join('')||empty(currentAssignment?'لم يسلّم أحد هذا الواجب حتى الآن.':'لا يوجد واجب حالي.')}</div></section></div>`);
    const homeworkOnly=typeof currentSection!=='undefined'&&currentSection==='assignments';
    if(homeworkOnly){document.getElementById('materialFormV6061')?.remove();document.getElementById('questionFormV6061')?.remove();document.querySelectorAll('.admin-content-lists > section').forEach(section=>{const title=section.querySelector('h3')?.textContent||'';if(title.includes('المحاضرات')||title.includes('أسئلة الشرح'))section.remove();});}
    if(!homeworkOnly)document.getElementById('materialFormV6061')?.addEventListener('submit',saveMaterialV6061);
    if(!homeworkOnly)document.getElementById('questionFormV6061')?.addEventListener('submit',saveQuestionV6061);
    const homeworkForm=document.getElementById('assignmentFormV6061');
    if(homeworkForm){
      homeworkForm.querySelector('.exam-builder-title')?.insertAdjacentHTML('beforebegin',`
        <div class="field"><label for="homeworkSubmissionMode">طريقة الواجب</label>
          <select id="homeworkSubmissionMode" name="submissionMode">
            <option value="questions">إجابة عن الأسئلة</option>
            <option value="download">ملف للتحميل فقط</option>
            <option value="file">رفع ملف إجابة من الطالب</option>
          </select>
          <small>الملفات القديمة للتحميل فقط ما لم تختَر رفع إجابة الطالب صراحةً.</small>
        </div>
        <div data-homework-file-settings hidden>
          <div class="field" data-homework-file-mark hidden><label>الدرجة الكلية</label><input name="fileMaxScore" type="number" min="0.25" max="10000" step="0.25" value="1"></div>
          <div class="field"><label>ملف للطالب (اختياري عند وجود ملف سابق)</label><input name="teacherAttachment" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"></div>
        </div>`);
      const mode=homeworkForm.elements.submissionMode;
      const update=()=>{
        const fileMode=mode.value!=='questions';
        homeworkForm.querySelector('[data-homework-file-settings]').hidden=!fileMode;
        homeworkForm.querySelector('[data-homework-file-mark]').hidden=mode.value!=='file';
        homeworkForm.querySelectorAll('.exam-builder-title, #homeworkQuestionsBuilder').forEach(node=>{node.hidden=fileMode;node.querySelectorAll('input,select,textarea,button').forEach(control=>control.disabled=fileMode);});
        const bulk=homeworkForm.querySelector('[data-bulk-import]');if(bulk){bulk.hidden=fileMode;bulk.querySelectorAll('input,select,textarea,button').forEach(control=>control.disabled=fileMode);}
        homeworkForm.elements.fileMaxScore.disabled=mode.value!=='file';
        homeworkForm.elements.teacherAttachment.disabled=!fileMode;
      };
      mode.addEventListener('change',update);homeworkForm.__updateSubmissionMode=update;update();
    }
    homeworkForm?.addEventListener('submit',saveAssignmentV6061);
    bindAdminBuilderDraft(document.getElementById('assignmentFormV6061'),'homework');
    bindBulkQuestions(document.getElementById('assignmentFormV6061'),'homework');
    if(!homeworkOnly)bindAcademicTarget('materialFormV6061');
    if(!homeworkOnly)bindAcademicTarget('questionFormV6061');
    bindAcademicTarget('assignmentFormV6061');
    hydrateIcons();
  }

  window.toggleAssignmentTypeFields=function(type){document.querySelectorAll('[data-assignment-fields]').forEach(box=>{box.hidden=box.dataset.assignmentFields!==type;box.querySelectorAll('input,select,textarea').forEach(input=>input.disabled=box.hidden);});};

  async function saveMaterialV6061(event){
    event.preventDefault();
    const form=event.currentTarget,button=form.querySelector('[type="submit"]'),file=form.elements.file.files?.[0],values=Object.fromEntries(new FormData(form).entries()),editingId=String(form.dataset.editingId||''),existing=(adminData.materials||[]).find(row=>String(row.id)===editingId)||null,rawLink=String(values.linkUrl||'').trim(),linkUrl=rawLink?normalizeDriveUrl(rawLink):'';
    if(rawLink&&!linkUrl)return aToast('اكتب رابط Google Drive صحيحًا من drive.google.com أو docs.google.com');
    if(!file&&!linkUrl&&!existing?.fileUrl)return aToast('أضف رابط Google Drive أو ارفع ملف المحاضرة');
    if(window.confirmAdminContentRelease&&!await window.confirmAdminContentRelease({...nowContext(),...existing,...values,linkUrl,published:existing?.published!==false},{kind:'محاضرة عملي',form,fileNames:file?[file.name]:[existing?.fileName||(existing?.fileUrl?'الملف الحالي محفوظ':'')].filter(Boolean)}))return;
    button.disabled=true;button.classList.add('is-loading');let item=null;
    try{
      const uploaded=file?await uploadTeacherFile(file):null,ctx=nowContext(),scheduleId=selectedScheduleId(form)||(existing&&String(values.group||'')===String(existing.group||'')?String(existing.scheduleId||existing.groupId||''):'');delete values.file;delete values.linkUrl;
      item={...(existing||{}),...values,id:editingId||`mat-${Date.now()}`,academicYear:existing?.academicYear||ctx.academicYear,term:existing?.term||ctx.term,scheduleId,groupId:scheduleId,lectureCategory:'practical',materialType:'practical',resourceType:'practical-lecture',linkUrl,fileUrl:uploaded?.url||existing?.fileUrl||'',fileName:uploaded?.fileName||file?.name||existing?.fileName||'',filePath:uploaded?.path||existing?.filePath||'',fileType:file?.type||existing?.fileType||'',active:existing?existing.active!==false:true,published:existing?existing.published!==false:true,createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
      if(!window.MFCloud?.saveContent)throw new Error('Content service unavailable');const saved=await window.MFCloud.saveContent('materials',item),savedItem={...item,...saved},existingIndex=(adminData.materials||[]).findIndex(row=>String(row.id)===String(item.id));if(existingIndex>=0)adminData.materials[existingIndex]=savedItem;else adminData.materials.push(savedItem);saveData(adminData);window.MFCloud?.logActivity?.(editingId?'تم تعديل محاضرة عملي':'تم نشر محاضرة عملي',{materialId:item.id,grade:item.grade,group:item.group,scheduleId:item.scheduleId,academicYear:item.academicYear,term:item.term,hasDriveLink:Boolean(linkUrl),hasFile:Boolean(item.fileUrl)}).catch(()=>{});aToast(editingId?'تم حفظ تعديلات المحاضرة ورابطها':'تم نشر المحاضرة وستظهر لطلاب الصف والمجموعة المحددين');renderLecturesV623();
    }catch(error){aToast(adminActionErrorMessage(error,error?.message||'تعذر حفظ المحاضرة.'));}
    finally{button.disabled=false;button.classList.remove('is-loading');}
  }

  window.editPracticalLecture=function(id){
    const row=(adminData.materials||[]).find(item=>String(item.id)===String(id));const form=document.getElementById('materialFormV6061');if(!row||!form)return aToast('تعذر فتح المحاضرة للتعديل');form.dataset.editingId=String(row.id);['title','grade','lecture','linkUrl','desc'].forEach(name=>{if(form.elements[name])form.elements[name].value=row[name]??'';});form.elements.grade?.dispatchEvent(new Event('change'));if(form.elements.group)form.elements.group.value=row.group||'';form.elements.group?.dispatchEvent(new Event('change'));form.querySelector('h3').textContent='تعديل محاضرة عملي';form.querySelector('[type="submit"]').textContent='حفظ تعديلات المحاضرة';form.querySelector('[data-practical-cancel]').hidden=false;form.scrollIntoView({behavior:'smooth',block:'start'});
  };
  window.cancelPracticalLectureEdit=function(){const form=document.getElementById('materialFormV6061');if(!form)return;form.reset();delete form.dataset.editingId;form.querySelector('h3').textContent='إضافة محاضرة عملي';form.querySelector('[type="submit"]').textContent='حفظ ونشر المحاضرة';form.querySelector('[data-practical-cancel]').hidden=true;};

  async function saveQuestionV6061(event){
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]'),values=Object.fromEntries(new FormData(form).entries()),ctx=nowContext(),item={...values,id:`q-${Date.now()}`,academicYear:ctx.academicYear,term:ctx.term,scheduleId:selectedScheduleId(form),groupId:selectedScheduleId(form),active:true,published:true,createdAt:new Date().toISOString()};button.disabled=true;
    try{if(!window.MFCloud?.saveContent)throw new Error('Content service unavailable');const saved=await window.MFCloud.saveContent('questions',item);adminData.questions.push({...item,...saved});saveData(adminData);aToast('تم حفظ السؤال وسيظهر للفئة المحددة');renderMaterialsV6061();}catch(error){aToast(adminActionErrorMessage(error,'تعذر حفظ السؤال.'));}finally{button.disabled=false;}
  }

  async function saveAssignmentV6061(event){
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]'),values=Object.fromEntries(new FormData(form).entries());
    if(button.disabled)return;
    const mode=values.submissionMode||'questions',questions=mode==='questions'?serializeHomeworkQuestions():[];
    const editingId=String(form.dataset.editingId||''),existing=(adminData.assignments||[]).find(row=>String(row.id)===editingId)||null,audienceLocked=form.dataset.audienceLocked==='true';
    const targetStudentCodes=audienceLocked?(Array.isArray(existing?.targetStudentCodes)?existing.targetStudentCodes.map(String):[]):values.targetingMode==='students'?[...form.querySelectorAll('[data-homework-target-student] input:checked')].map(input=>String(input.value||'').trim()).filter(Boolean):[];
    if(values.targetingMode==='students'&&!targetStudentCodes.length)return aToast('اختر طالبًا واحدًا على الأقل لهذا الواجب');
    if(mode==='questions'&&(!questions.length||questions.some(question=>!question)))return aToast('كمّل كل أسئلة الواجب وحدد الإجابات الصحيحة والدرجات');
    if(mode==='file'&&(!Number.isFinite(Number(values.fileMaxScore))||Number(values.fileMaxScore)<0.25||Number(values.fileMaxScore)>10000))return aToast('حدد درجة صحيحة لملف الإجابة');
    if(mode==='download'&&!form.elements.teacherAttachment.files?.length&&!((adminData.assignments||[]).find(row=>String(row.id)===String(form.dataset.editingId))?.fileUrl))return aToast('ارفع ملفًا للتحميل أولًا');
    if(values.publishAt&&values.dueDate&&values.dueDate<values.publishAt.slice(0,10))return aToast('آخر موعد للتسليم يجب أن يكون بعد وقت ظهور الواجب');
    button.disabled=true;button.classList.add('is-loading');guard.pending(form,true);let assignment=null;
    try{
      const ctx=nowContext(),individual=targetStudentCodes.length>0,scheduleId=audienceLocked?String(existing?.scheduleId||existing?.groupId||''):individual?'':selectedScheduleId(form);assignment={...(existing||{}),id:editingId||`hw-${Date.now()}`,title:String(values.title||'').trim(),lessonTitle:String(values.lessonTitle||'').trim(),lessonNumber:String(values.lessonNumber||'').trim(),academicYear:existing?.academicYear||ctx.academicYear,term:existing?.term||ctx.term,grade:audienceLocked?String(existing?.grade||''):individual?'كل المسارات':String(values.grade||'').trim(),group:audienceLocked?String(existing?.group||''):individual?'كل المجموعات':String(values.group||'').trim(),scheduleId,groupId:scheduleId,targetStudentCodes,targetingMode:individual?'students':'class',type:'multi',description:String(values.description||'').trim(),publishAt:values.publishAt?(typeof localDateTimeToIso==='function'?localDateTimeToIso(values.publishAt):new Date(values.publishAt).toISOString()):(existing?.publishAt||new Date().toISOString()),dueDate:values.dueDate||'',revealCorrectAnswersAfterGrading:true,revealCorrectAnswersAfterClose:false,questions:questions.filter(Boolean),questionCount:questions.length,totalScore:questions.reduce((sum,question)=>sum+Number(question.mark||1),0),active:existing?existing.active!==false:true,published:existing?existing.published!==false:true,createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
      if(mode!=='questions'){
        Object.assign(assignment,{type:'file',submissionMode:mode==='file'?'file':'download',questions:[],questionCount:0,totalScore:mode==='file'?Number(values.fileMaxScore):Number(existing?.totalScore||1)});
      }else assignment.submissionMode='questions';
      if(window.confirmAdminContentRelease&&!await window.confirmAdminContentRelease(assignment,{kind:'واجب',form}))return;
      const file=mode!=='questions'?form.elements.teacherAttachment.files?.[0]:null;
      if(file){const uploaded=await uploadTeacherFile(file);Object.assign(assignment,{fileUrl:uploaded.url,filePath:uploaded.path,fileName:uploaded.fileName||file.name});}
      if(!window.MFCloud?.saveContent)throw new Error('Content service unavailable');const saved=await window.MFCloud.saveContent('assignments',assignment),savedAssignment={...assignment,...saved};if(existing){const index=adminData.assignments.findIndex(row=>String(row.id)===editingId);adminData.assignments[index]=savedAssignment;}else adminData.assignments.push(savedAssignment);clearAdminBuilderDraft('homework',form);saveData(adminData);window.MFCloud?.logActivity?.(existing?'تم تعديل واجب':'تم نشر واجب',{assignmentId:assignment.id,grade:assignment.grade,group:assignment.group,targetStudentCount:targetStudentCodes.length,type:assignment.type}).catch(()=>{});sessionStorage.setItem('tm-admin-current-homework',assignment.id);aToast(existing?'تم حفظ تعديلات الواجب مع الاحتفاظ بالتسليمات والدرجات':individual?`تم نشر الواجب إلى ${targetStudentCodes.length} طالب`:'تم نشر الواجب وسيظهر للصف والمجموعة المحددين');window.renderAssignments?.();
    }catch(error){aToast(adminActionErrorMessage(error,error?.message||'تعذر نشر الواجب.'));}finally{guard.pending(form,false);button.disabled=false;button.classList.remove('is-loading');}
  }
  window.toggleLiveHomework=async function(id){const assignment=adminData.assignments.find(row=>String(row.id)===String(id));if(!assignment)return;const previous=assignment.active;assignment.active=assignment.active===false;assignment.updatedAt=new Date().toISOString();try{await window.MFCloud?.saveContent?.('assignments',assignment);saveData(adminData);aToast(assignment.active?'تم تفعيل الواجب':'تم إيقاف الواجب');window.renderAssignments?.();}catch(error){assignment.active=previous;aToast(adminActionErrorMessage(error,'تعذر تحديث حالة الواجب.'));}};

  function canReplaceHomeworkBuilder(){return guard.request();}
  function canReplaceExamBuilder(){return guard.request();}
  function setHomeworkBuilderMode(form,assignment=null){
    if(!form)return;
    form.reset();form.dataset.editorDirty='false';form.dataset.draftDirty='false';delete form.dataset.editingId;delete form.dataset.audienceLocked;
    form.elements.submissionMode.value=assignment?.type==='file'?(assignment.submissionMode==='file'?'file':'download'):'questions';
    form.elements.fileMaxScore.value=assignment?.totalScore||1;form.__updateSubmissionMode?.();
    form.querySelector('h3').textContent=assignment?'تعديل واجب الحصة':'إنشاء واجب الحصة';
    form.querySelector('.section-desc').textContent=assignment?'حدّث بيانات الواجب نفسه دون إنشاء نسخة جديدة أو فقد التسليمات.':'اعمل واجبًا كاملًا وحدد صفًا كاملًا أو طلابًا بأسمائهم.';
    const submit=form.querySelector('[type="submit"]');if(submit)submit.textContent=assignment?'حفظ تعديلات الواجب':'حفظ ونشر واجب الحصة';
    const list=document.getElementById('homeworkQuestionsBuilder'),questions=Array.isArray(assignment?.questions)&&assignment.questions.length?assignment.questions:[{type:'mcq',question:'',mark:1,choices:['','','',''],correctIndex:null}];
    if(list){list.innerHTML=questions.map((_,index)=>homeworkQuestionCard(index)).join('');[...list.querySelectorAll('[data-homework-question]')].forEach((card,index)=>{const question=questions[index]||{},type=['mcq','truefalse','text','code','fill'].includes(question.type)?question.type:'mcq',typeSelect=card.querySelector('[data-homework-type]');typeSelect.value=type;updateHomeworkQuestionType(typeSelect);card.querySelector('[data-homework-text]').value=question.question||'';card.querySelector('[data-homework-mark]').value=question.mark||1;[...card.querySelectorAll('[data-homework-option]')].forEach((input,choiceIndex)=>{input.value=question.choices?.[choiceIndex]||'';});const correct=card.querySelector('[data-homework-correct]');if(correct&&question.correctIndex!==null&&question.correctIndex!==undefined)correct.value=String(question.correctIndex);const model=card.querySelector('[data-homework-model]');if(model)model.value=question.modelAnswer||'';const language=card.querySelector('[data-homework-code-language]');if(language&&question.language)language.value=question.language;});}
    form.elements.targetingMode.disabled=false;form.querySelectorAll('[data-homework-target-student] input,select[name="grade"],select[name="group"]').forEach(input=>input.disabled=false);form.querySelector('[data-homework-audience-lock]')?.remove();
    if(!assignment){updateHomeworkTargetMode('class');updateHomeworkTotal();return;}
    form.dataset.editingId=String(assignment.id);['title','lessonTitle','lessonNumber','grade','group','description','dueDate'].forEach(name=>{if(form.elements[name])form.elements[name].value=assignment[name]??'';});
    if(form.elements.publishAt)form.elements.publishAt.value=typeof isoToLocalDateTimeInput==='function'?isoToLocalDateTimeInput(assignment.publishAt):String(assignment.publishAt||'').slice(0,16);
    if(form.elements.revealCorrectAnswersAfterGrading?.type==='checkbox')form.elements.revealCorrectAnswersAfterGrading.checked=true;if(form.elements.revealCorrectAnswersAfterClose?.type==='checkbox')form.elements.revealCorrectAnswersAfterClose.checked=false;
    const targets=Array.isArray(assignment.targetStudentCodes)?assignment.targetStudentCodes.map(String):[],mode=targets.length?'students':'class';form.elements.targetingMode.value=mode;updateHomeworkTargetMode(mode);restoreAssessmentTargets(form,'homework',targets);
    const hasSubmissions=(adminData.students||[]).some(student=>(student.homeworks||[]).some(row=>String(row.assignmentId)===String(assignment.id)));if(hasSubmissions){form.dataset.audienceLocked='true';form.elements.targetingMode.disabled=true;form.querySelectorAll('[data-homework-target-student] input,select[name="grade"],select[name="group"]').forEach(input=>input.disabled=true);const note=document.createElement('p');note.dataset.homeworkAudienceLock='true';note.className='homework-audience-lock';note.textContent='تم قفل الطلاب المستهدفين لأن الواجب يحتوي على تسليمات؛ باقي البيانات والأسئلة قابلة للتعديل.';form.querySelector('.homework-targeting-card')?.append(note);}
    updateHomeworkTotal();
  }
  window.startNewHomeworkAssignment=function(){const form=document.getElementById('assignmentFormV6061');if(!form||!canReplaceHomeworkBuilder(form))return;setHomeworkBuilderMode(form);form.hidden=false;restoreAdminBuilderDraft(form,'homework');guard.begin(form,'homework');form.scrollIntoView({behavior:'smooth',block:'start'});};
  window.editHomeworkAssignment=function(id){const assignment=(adminData.assignments||[]).find(row=>String(row.id)===String(id));if(!assignment||assignment.archived===true)return aToast('لا يمكن تعديل واجب مؤرشف');const form=document.getElementById('assignmentFormV6061');if(!form)return aToast('تعذر فتح نموذج تعديل الواجب');if(!canReplaceHomeworkBuilder(form))return;setHomeworkBuilderMode(form,assignment);form.hidden=false;guard.begin(form,'homework');form.scrollIntoView({behavior:'smooth',block:'start'});hydrateIcons();};
  window.toggleHomeworkCreator=function(force){
    const form=document.getElementById('assignmentFormV6061');
    if(!form)return;
    if(!form.hidden&&(force===false||force===undefined)&&!canReplaceHomeworkBuilder(form))return;
    if(!form.hidden&&force===true)return;
    if(form.hidden){setHomeworkBuilderMode(form);restoreAdminBuilderDraft(form,'homework');}
    form.hidden=typeof force==='boolean'?!force:!form.hidden;
    if(!form.hidden){guard.begin(form,'homework');form.scrollIntoView({behavior:'smooth',block:'start'});}
    else if(homeworkArchiveRefreshPending)window.renderAssignments?.();
  };
  window.openHomeworkAdminFile=function(id){sessionStorage.setItem('tm-admin-current-homework',String(id||''));const select=document.getElementById('homeworkAttendanceAssignment');if(select){select.value=String(id||'');select.dispatchEvent(new Event('tm-picker-refresh'));}renderHomeworkAttendanceRows();document.getElementById('homeworkAttendanceRows')?.scrollIntoView({behavior:'smooth',block:'start'});};
  function renderHomeworkAttendanceRows(){
    const assignmentId=document.getElementById('homeworkAttendanceAssignment')?.value||'',grade=document.getElementById('homeworkAttendanceGrade')?.value||'',group=document.getElementById('homeworkAttendanceGroup')?.value||'',box=document.getElementById('homeworkAttendanceRows');
    if(!box)return;
    const assignment=(adminData.assignments||[]).find(row=>String(row.id)===assignmentId);
    if(!assignment){box.innerHTML=empty('اختر الواجب لعرض الطلاب.');return;}
    const remote=homeworkWorkspaceReports.get(assignmentId);
    if(!remote&&window.MFCloud?.getHomeworkAdminWorkspace){if(homeworkWorkspacePending.has(assignmentId))return;homeworkWorkspacePending.add(assignmentId);box.innerHTML=empty('جارٍ تحميل ملف الواجب وكل التسليمات…');window.MFCloud.getHomeworkAdminWorkspace({assignmentId}).then(result=>{homeworkWorkspacePending.delete(assignmentId);homeworkWorkspaceReports.set(assignmentId,result||{});const index=(adminData.assignments||[]).findIndex(row=>String(row.id)===assignmentId);if(index>=0&&result?.assignment)adminData.assignments[index]={...adminData.assignments[index],...result.assignment};renderHomeworkAttendanceRows();}).catch(error=>{homeworkWorkspacePending.delete(assignmentId);console.warn('homework-workspace-fallback',error);homeworkWorkspaceReports.set(assignmentId,{fallback:true});renderHomeworkAttendanceRows();aToast('تم فتح البيانات المحفوظة محليًا؛ انشر Functions الجديدة لجلب السجل الكامل.');});return;}
    const same=(left,right)=>typeof adminSameAcademic==='function'?adminSameAcademic(left,right):String(left||'')===String(right||'');
    const targets=Array.isArray(assignment.targetStudentCodes)?assignment.targetStudentCodes.map(String):[];
    const sourceStudents=Array.isArray(remote?.students)?remote.students.map(item=>({studentCode:item.studentCode,name:item.name,grade:item.grade,group:item.group,active:true,homeworks:item.submission?[item.submission]:[]})):(adminData.students||[]);
    const students=sourceStudents.filter(student=>{const code=String(student.studentCode||student.code||student.id||'');return student.active!==false&&(!targets.length||targets.includes(code))&&(!grade||same(student.grade||student.track,grade))&&(!group||same(student.group,group))&&(!assignment.grade||same(assignment.grade,'كل المسارات')||same(student.grade||student.track,assignment.grade))&&(!assignment.group||same(assignment.group,'كل المجموعات')||same(student.group,assignment.group));});
    const submissions=students.map(student=>{const code=student.studentCode||student.code,row=(student.homeworks||[]).find(item=>String(item.assignmentId)===assignmentId);return {student,code,row};});
    const delivered=submissions.filter(item=>item.row),missing=submissions.filter(item=>!item.row),graded=delivered.filter(item=>item.row.score!==null&&item.row.score!==undefined&&!item.row.needsManualReview),average=graded.length?Math.round(graded.reduce((sum,item)=>sum+(Number(item.row.score||0)/Math.max(1,Number(item.row.maxScore||assignment.totalScore||1))*100),0)/graded.length):0;
    const questions=Array.isArray(assignment.questions)?assignment.questions:[];
    box.innerHTML=`<section class="homework-admin-file"><div class="admin-workflow-title"><div><span class="kicker">ملف الواجب</span><h3>${safe(assignment.title||'واجب')}</h3><p>${safe(assignment.lessonTitle||'بدون اسم حصة')} ${assignment.lessonNumber?`· الحصة ${safe(assignment.lessonNumber)}`:''} · ${targets.length?`${targets.length} طلاب محددين`:`${safe(assignment.grade||'كل الصفوف')} · ${safe(assignment.group||'كل المجموعات')}`}</p></div><span class="badge ${assignment.archived===true?'warn':'good'}">${assignment.archived===true?'مؤرشف':assignment.active===false?'متوقف':'متاح'}</span></div><div class="exam-attendance-summary"><span class="badge">المطلوب ${submissions.length}</span><span class="badge good">سلّم ${delivered.length}</span><span class="badge warn">لم يسلّم ${missing.length}</span><span class="badge" data-homework-graded-count>المصحح ${graded.length}</span><span class="badge" data-homework-average>المتوسط ${average}%</span></div><div class="homework-file-meta"><p><b>التعليمات:</b> ${safe(assignment.description||'لا توجد تعليمات إضافية.')}</p><p><b>وقت النشر:</b> ${safe(assignment.publishAt||'-')} · <b>آخر موعد:</b> ${safe(assignment.dueDate||'مفتوح')}</p><p><b>الأسئلة:</b> ${safe(assignment.questionCount||questions.length||1)} · <b>الدرجة:</b> ${safe(assignment.totalScore||1)}</p>${questions.length?`<details><summary>عرض أسئلة الواجب</summary><ol>${questions.map(question=>`<li>${safe(question.question||'سؤال')} <small>(${safe(question.mark||1)} درجة)</small></li>`).join('')}</ol></details>`:''}</div><div class="homework-report-columns"><section><h4>التسليمات والدرجات</h4><div class="assignment-submission-list">${delivered.map(({student,code,row})=>homeworkSubmissionHTML({...row,studentName:row.studentName||student.name||student.studentName,studentCode:row.studentCode||code,homeworkTitle:assignment.title})).join('')||empty('لم يسلّم أحد هذا الواجب.')}</div></section><section><h4>طلاب لم يسلّموا</h4>${missing.map(({student,code})=>`<div class="mobile-row"><div><b>${safe(student.name||student.studentName||'طالب')}</b><small>${safe(code||'')} · ${safe(student.grade||'')} · ${safe(student.group||'')}</small></div><span class="badge warn">لم يسلّم</span></div>`).join('')||empty('كل الطلاب سلّموا الواجب.')}</section></div></section>`;
  }
  function renderAssignmentsV622(){if(guard.active())return;renderMaterialsV6061();const form=document.getElementById('assignmentFormV6061');if(form)form.hidden=true;const head=document.querySelector('.compact-admin-head');if(head)head.innerHTML='<div><span class="kicker"><span data-icon="file-text"></span> واجبات الحصص</span><h2 class="section-title">إنشاء وإدارة الواجبات</h2><p class="section-desc">استهدف صفًا كاملًا أو طلابًا محددين، وافتح ملف أي واجب قديم لمراجعة التسليم والدرجات.</p></div><button class="btn primary" type="button" onclick="toggleHomeworkCreator()"><span data-icon="plus"></span> إضافة واجب</button>';const lists=document.querySelector('.admin-content-lists');if(lists)lists.insertAdjacentHTML('beforeend',`<section class="card admin-content-full"><div class="admin-workflow-title"><div><h3>ملفات الواجبات والمتابعة</h3><p>اختر أي واجب حالي أو قديم أو مؤرشف لعرض كل تفاصيله.</p></div></div><div class="exam-attendance-filters"><label>الواجب<select id="homeworkAttendanceAssignment"><option value="">اختر واجبًا</option>${(adminData.assignments||[]).slice().reverse().map(row=>`<option value="${safe(row.id)}">${row.archived===true?'[مؤرشف] ':''}${safe(row.title)}</option>`).join('')}</select></label><label>الصف<select id="homeworkAttendanceGrade"><option value="">كل الصفوف</option>${grades()}</select></label><label>المجموعة<select id="homeworkAttendanceGroup"><option value="">كل المجموعات</option>${(adminData.groups||[]).map(group=>`<option>${safe(group.name||group.group||'')}</option>`).join('')}</select></label></div><div id="homeworkAttendanceRows">${empty('اختر الواجب لعرض الطلاب.')}</div></section>`);['homeworkAttendanceAssignment','homeworkAttendanceGrade','homeworkAttendanceGroup'].forEach(id=>document.getElementById(id)?.addEventListener('change',()=>{const select=document.getElementById('homeworkAttendanceAssignment');if(select?.value)sessionStorage.setItem('tm-admin-current-homework',select.value);renderHomeworkAttendanceRows();}));const select=document.getElementById('homeworkAttendanceAssignment');if(select){const saved=sessionStorage.getItem('tm-admin-current-homework');select.value=(adminData.assignments||[]).some(row=>String(row.id)===saved&&row.archived!==true&&row.active!==false)?saved:'';if(select.value)renderHomeworkAttendanceRows();window.TMAdminAssessmentPicker?.mount(select,adminData.assignments||[]);}hydrateIcons();}
  function renderLecturesV623(){renderMaterialsV6061();document.getElementById('questionFormV6061')?.remove();document.getElementById('assignmentFormV6061')?.remove();document.querySelectorAll('.admin-content-lists > section').forEach(section=>{const title=section.querySelector('h3')?.textContent||'';if(title.includes('واجبات')||title.includes('تسليمات')||title.includes('أسئلة الشرح'))section.remove();});const head=document.querySelector('.compact-admin-head');if(head)head.innerHTML='<div><span class="kicker"><span data-icon="book-open"></span> محاضرات العملي</span><h2 class="section-title">رفع محاضرات العملي وروابطها</h2><p class="section-desc">أضف لكل محاضرة رابط Google Drive أو ملف PDF أو صورة أو الاثنين، وستظهر للصف والمجموعة المحددين بعد الدخول بالكود.</p></div>';hydrateIcons();}

  let theoryLecturePageSize=24;
  const theoryLectureSelection=new Set();
  const isLegacyClassLink=row=>row.resourceType==='class-link'||row.materialType==='class-link';
  const isTheoryLecture=row=>String(row.lectureCategory||row.materialType||'').toLowerCase()==='theory'||isLegacyClassLink(row);
  const theoryLectureNumber=row=>Math.max(0,Number(row.order||row.lectureNumber||String(row.lecture||'').match(/\d+/)?.[0]||0));
  const theoryLectureState=row=>row.archived===true?'archived':row.status==='مسودة'||row.lifecycleStatus==='draft'&&row.published!==true?'draft':row.status==='مخفي'||row.status==='hidden'||row.active===false||row.published===false?'hidden':'published';
  const theoryStateLabel=state=>({published:'منشور',draft:'مسودة',hidden:'مخفي',archived:'مؤرشف'})[state]||'منشور';
  function withTheoryState(row,state){return {...row,status:state==='published'?'منشور':state==='draft'?'مسودة':'مخفي',active:state==='published',published:state==='published',lifecycleStatus:state==='published'?'published':'draft',updatedAt:new Date().toISOString()};}
  function theoryRelationOptions(rows,selected,emptyLabel){return `<option value="">${emptyLabel}</option>${rows.filter(row=>row.archived!==true).slice().sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''))).map(row=>`<option value="${safe(row.id)}" ${String(row.id)===String(selected||'')?'selected':''}>${safe(row.title||row.id)}</option>`).join('')}`;}
  function theoryLectureRows(){return (adminData.materials||[]).filter(isTheoryLecture);}
  function theoryLectureCard(row){
    const driveUrl=row.linkUrl||(isLegacyClassLink(row)?row.fileUrl:'')||'',fileUrl=row.fileUrl&&row.fileUrl!==driveUrl?row.fileUrl:'',state=theoryLectureState(row),number=theoryLectureNumber(row),selected=theoryLectureSelection.has(String(row.id));
    return `<article class="theory-manager-card" data-theory-id="${safe(row.id)}"><label class="theory-select" title="تحديد"><input type="checkbox" data-theory-select="${safe(row.id)}" ${selected?'checked':''}><span></span></label><div class="theory-manager-main"><div class="theory-manager-heading"><span class="lecture-order-chip">${number||'—'}</span><div><small>${safe(row.unit||'بدون وحدة')} · ${safe(row.grade||'كل المسارات')}${row.group?` · ${safe(row.group)}`:''}</small><h3>${safe(row.title||'محاضرة بدون عنوان')}</h3><p>${safe(row.desc||'لا يوجد وصف مختصر.')}</p></div><span class="badge ${state==='published'?'good':state==='hidden'||state==='archived'?'danger':'warn'}">${theoryStateLabel(state)}</span></div><div class="theory-manager-meta"><span>${driveUrl?'✓ رابط Drive سليم':'بدون رابط Drive'}</span><span>${fileUrl?'✓ ملف مرفق':'بدون ملف'}</span><span>${row.linkedAssignmentId?'✓ واجب مرتبط':'بدون واجب'}</span><span>${row.linkedExamId?'✓ اختبار مرتبط':'بدون اختبار'}</span></div></div><div class="theory-lecture-actions">${driveUrl?`<a class="small-btn primary" href="${safe(googleDriveUrl(driveUrl))}" target="_blank" rel="noopener noreferrer">Drive</a>`:''}${fileUrl?`<a class="small-btn" href="${safe(httpsFileUrl(fileUrl))}" target="_blank" rel="noopener noreferrer">الملف</a>`:''}<button class="small-btn" type="button" data-theory-preview="${safe(row.id)}">معاينة</button><button class="small-btn" type="button" data-theory-analytics="${safe(row.id)}">المتابعة</button><button class="small-btn" type="button" data-theory-bank="${safe(row.id)}">بنك الأسئلة</button>${['theory','practical'].includes(row.lectureCategory||row.materialType)||['class-link','theory-lecture','practical-lecture'].includes(row.resourceType)?`<button class="small-btn" type="button" data-summary-manage data-summary-collection="materials" data-summary-id="${safe(row.id)}">صورة الملخص</button>`:''}<button class="small-btn" type="button" data-theory-edit="${safe(row.id)}">تعديل</button><button class="small-btn" type="button" data-theory-copy="${safe(row.id)}">نسخ</button><button class="small-btn" type="button" data-theory-toggle="${safe(row.id)}">${state==='published'?'إخفاء':'نشر'}</button><button class="small-btn danger" type="button" data-theory-archive="${safe(row.id)}">أرشفة</button></div></article>`;
  }
  function paintTheoryLectureList(){
    const box=document.getElementById('theoryLectureManagerList');if(!box)return;
    const search=String(document.getElementById('theoryLectureSearch')?.value||'').trim().toLowerCase(),grade=document.getElementById('theoryLectureGradeFilter')?.value||'',group=document.getElementById('theoryLectureGroupFilter')?.value||'',unit=String(document.getElementById('theoryLectureUnitFilter')?.value||'').trim().toLowerCase(),status=document.getElementById('theoryLectureStatusFilter')?.value||'',direction=document.getElementById('theoryLectureDirection')?.value||'asc';
    let rows=theoryLectureRows().filter(row=>(!search||`${row.title||''} ${row.desc||''} ${row.lecture||''}`.toLowerCase().includes(search))&&(!grade||String(row.grade||'')===grade)&&(!group||String(row.group||'')===group)&&(!unit||String(row.unit||'').toLowerCase().includes(unit))&&(!status||theoryLectureState(row)===status));
    rows.sort((a,b)=>{const numeric=theoryLectureNumber(a)-theoryLectureNumber(b);return (direction==='desc'?-1:1)*(numeric||String(a.title||'').localeCompare(String(b.title||''),'ar',{numeric:true}));});
    const shown=rows.slice(0,theoryLecturePageSize),count=document.getElementById('theoryLectureVisibleCount'),more=document.getElementById('theoryLectureLoadMore');if(count)count.textContent=`${shown.length} من ${rows.length}`;if(more)more.hidden=shown.length>=rows.length;
    box.innerHTML=shown.length?shown.map(theoryLectureCard).join(''):empty('لا توجد محاضرات مطابقة للفلاتر الحالية.');bindTheoryLectureRows();hydrateIcons();
  }
  function bindTheoryLectureRows(){
    document.querySelectorAll('[data-theory-select]').forEach(input=>input.onchange=()=>{const id=String(input.dataset.theorySelect);if(input.checked)theoryLectureSelection.add(id);else theoryLectureSelection.delete(id);document.getElementById('theorySelectedCount').textContent=String(theoryLectureSelection.size);});
    document.querySelectorAll('[data-theory-preview]').forEach(button=>button.onclick=()=>previewTheoryLecture(button.dataset.theoryPreview));
    document.querySelectorAll('[data-theory-analytics]').forEach(button=>button.onclick=()=>openTheoryLectureAnalytics(button.dataset.theoryAnalytics));
    document.querySelectorAll('[data-theory-bank]').forEach(button=>button.onclick=()=>window.showTheoryQuestionBanks(button.dataset.theoryBank));
    document.querySelectorAll('[data-theory-edit]').forEach(button=>button.onclick=()=>editTheoryLecture(button.dataset.theoryEdit));
    document.querySelectorAll('[data-theory-copy]').forEach(button=>button.onclick=()=>duplicateTheoryLecture(button.dataset.theoryCopy));
    document.querySelectorAll('[data-theory-toggle]').forEach(button=>button.onclick=()=>toggleTheoryLecture(button.dataset.theoryToggle,button));
    document.querySelectorAll('[data-theory-archive]').forEach(button=>button.onclick=()=>deleteItem('materials',button.dataset.theoryArchive));
  }
  function setTheoryLectureForm(row={},copy=false){
    const form=document.getElementById('theoryLectureFormV640');if(!form)return;form.reset();form.dataset.editingId=copy?'':String(row.id||'');form.dataset.copySourceId=copy?String(row.id||''):'';
    ['title','grade','group','lecture','unit','linkUrl','desc','order','status','linkedAssignmentId','linkedExamId'].forEach(name=>{if(form.elements[name])form.elements[name].value=name==='status'?theoryLectureState(row):(name==='order'?theoryLectureNumber(row):row[name]??'');});
    form.querySelector('h3').textContent=copy?'نسخ المحاضرة كمسودة':row.id?'تعديل المحاضرة':'إضافة محاضرة نظري';form.querySelector('[type="submit"]').textContent=copy?'حفظ النسخة كمسودة':row.id?'حفظ التعديلات':'حفظ المحاضرة';form.querySelector('[data-theory-cancel]').hidden=!row.id;bindAcademicTarget('theoryLectureFormV640');form.closest('.reference-content-creator')?.setAttribute('open','');form.scrollIntoView({behavior:'smooth',block:'start'});
  }
  window.editTheoryLecture=id=>setTheoryLectureForm(theoryLectureRows().find(row=>String(row.id)===String(id))||{});
  window.duplicateTheoryLecture=id=>{const row=theoryLectureRows().find(item=>String(item.id)===String(id));if(!row)return;setTheoryLectureForm({...row,title:`نسخة من ${row.title||'المحاضرة'}`,status:'مسودة',active:false,published:false},true);};
  window.cancelTheoryLectureEdit=()=>setTheoryLectureForm();
  window.previewTheoryLecture=function(id){const row=theoryLectureRows().find(item=>String(item.id)===String(id));if(!row)return;const drive=row.linkUrl||(isLegacyClassLink(row)?row.fileUrl:'')||'',file=row.fileUrl&&row.fileUrl!==drive?row.fileUrl:'';document.getElementById('theoryPreviewModal')?.remove();document.body.insertAdjacentHTML('beforeend',`<div class="curriculum-modal" id="theoryPreviewModal" role="dialog" aria-modal="true"><article class="card theory-student-preview"><button class="curriculum-modal-close" type="button">×</button><small>${safe(row.unit||'محاضرة نظري')} · المحاضرة ${theoryLectureNumber(row)||'—'}</small><h2>${safe(row.title)}</h2><p>${safe(row.desc||'')}</p><div class="resource-actions">${drive?'<span class="btn primary">فتح Google Drive</span>':''}${file?'<span class="btn ghost">فتح ملف الشرح</span>':''}${row.linkedAssignmentId?'<span class="btn ghost">حل الواجب</span>':''}${row.linkedExamId?'<span class="btn ghost">بدء الاختبار</span>':''}</div></article></div>`);const modal=document.getElementById('theoryPreviewModal');modal.querySelector('button').onclick=()=>modal.remove();modal.onclick=event=>{if(event.target===modal)modal.remove();};};
  window.openTheoryLectureAnalytics=async function(id){const row=theoryLectureRows().find(item=>String(item.id)===String(id));if(!row)return;document.getElementById('theoryAnalyticsModal')?.remove();document.body.insertAdjacentHTML('beforeend',`<div class="curriculum-modal" id="theoryAnalyticsModal" role="dialog" aria-modal="true"><div class="card theory-analytics-card"><button class="curriculum-modal-close" type="button">×</button><h2>متابعة ${safe(row.title)}</h2><div class="portal-loading"><b>جاري تحميل المتابعة…</b></div></div></div>`);const modal=document.getElementById('theoryAnalyticsModal');modal.querySelector('button').onclick=()=>modal.remove();try{const result=await window.MFCloud.getTheoryLectureAnalytics(id),students=Array.isArray(result.students)?result.students:[];modal.querySelector('.portal-loading').outerHTML=`<div class="theory-analytics-kpis"><span><b>${Number(result.opened||0)}</b> فتح المحاضرة</span><span><b>${Number(result.completed||0)}</b> أكملها</span><span><b>${Number(result.notOpened||0)}</b> لم يفتح</span></div><div class="theory-analytics-students">${students.map(student=>`<div class="mobile-row"><div><b>${safe(student.studentName||student.studentCode)}</b><small>${safe(student.studentCode)} · ${safe(student.group||'')}</small></div><span class="badge ${student.percent>=100?'good':student.percent>0?'warn':'danger'}">${Number(student.percent||0)}%</span></div>`).join('')||empty('لا توجد بيانات متابعة بعد.')}</div>`;}catch(error){modal.querySelector('.portal-loading').innerHTML=`<b>تعذر تحميل المتابعة</b><small>${safe(error?.message||'انشر Functions الجديدة أولًا.')}</small>`;}};
  window.toggleTheoryLecture=async function(id,button){const row=theoryLectureRows().find(item=>String(item.id)===String(id));if(!row)return;const previous={...row},next=withTheoryState(row,theoryLectureState(row)==='published'?'hidden':'published');if(button)button.disabled=true;try{const saved=await window.MFCloud.saveContent('materials',next);Object.assign(row,next,saved);saveData(adminData);aToast(next.published?'تم نشر المحاضرة':'تم إخفاء المحاضرة');paintTheoryLectureList();}catch(error){Object.assign(row,previous);aToast(adminActionErrorMessage(error,'تعذر تحديث حالة المحاضرة.'));if(button)button.disabled=false;}};
  window.bulkTheoryLectureState=async function(state,button){const rows=theoryLectureRows().filter(row=>theoryLectureSelection.has(String(row.id)));if(!rows.length)return aToast('حدد محاضرة واحدة على الأقل');if(button)button.disabled=true;let saved=0;for(const row of rows){try{const next=withTheoryState(row,state),result=await window.MFCloud.saveContent('materials',next);Object.assign(row,next,result);saved+=1;}catch(error){console.warn('theory-bulk-state',error);}}saveData(adminData);theoryLectureSelection.clear();if(button)button.disabled=false;aToast(`تم تحديث ${saved} محاضرة`);paintTheoryLectureList();};
  function renderTheoryLecturesV640(){
    fresh();theoryLecturePageSize=24;theoryLectureSelection.clear();const total=theoryLectureRows().length;
    content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="book-open"></span> محاضرات النظري</span><h2 class="section-title">إدارة المحاضرة المتكاملة</h2><p class="section-desc">التسجيل والملف والواجب والاختبار والترتيب والحالة في بطاقة واحدة، مع توافق كامل مع المحاضرات القديمة.</p></div></div><details class="reference-content-creator"><summary>+ إضافة محاضرة نظري</summary><div class="admin-content-workflow-grid theory-workflow-grid"><form id="theoryLectureFormV640" class="card admin-workflow-form"><span class="iconbox" data-icon="upload"></span><h3>إضافة محاضرة نظري</h3><div class="field"><label>عنوان المحاضرة</label><input name="title" required maxlength="180" placeholder="مثال: المحاضرة الثالثة — الشروط"></div><div class="exam-meta-grid"><div class="field"><label>الصف</label><select name="grade">${grades()}</select></div><div class="field"><label>المجموعة</label><select name="group">${targetGroupOptions()}</select></div><div class="field"><label>اسم المحاضرة</label><input name="lecture" required maxlength="120" placeholder="المحاضرة الثالثة"></div></div><div class="exam-meta-grid"><div class="field"><label>الوحدة</label><input name="unit" maxlength="120" placeholder="الوحدة الأولى"></div><div class="field"><label>الترتيب الرقمي</label><input name="order" type="number" min="0" max="10000" value="1" required></div><div class="field"><label>الحالة</label><select name="status"><option value="published">منشور</option><option value="draft">مسودة</option><option value="hidden">مخفي</option></select></div></div><div class="field"><label>رابط المحاضرة على Google Drive</label><input name="linkUrl" type="url" inputmode="url" placeholder="https://drive.google.com/..."><small>اختياري عند رفع ملف، ومطلوب إذا كانت المحاضرة رابطًا فقط.</small></div><div class="field"><label>وصف وملاحظات المحاضرة</label><textarea name="desc" rows="3" maxlength="1200" placeholder="ملخص ما تم شرحه في المحاضرة"></textarea></div><div class="exam-meta-grid"><div class="field"><label>الواجب المرتبط</label><select name="linkedAssignmentId">${theoryRelationOptions(adminData.assignments||[],null,'بدون واجب')}</select></div><div class="field"><label>الاختبار المرتبط</label><select name="linkedExamId">${theoryRelationOptions(adminData.exams||[],null,'بدون اختبار')}</select></div></div><label class="admin-file-drop"><span><b>ملف الشرح (اختياري)</b><small>PDF أو صور، حتى 10 ملفات وبحد أقصى 15MB لكل ملف</small></span><input name="file" type="file" accept="application/pdf,.pdf,image/*" multiple></label><div class="theory-form-actions"><button class="btn primary" type="submit">حفظ المحاضرة</button><button class="btn ghost" type="button" data-theory-cancel onclick="cancelTheoryLectureEdit()" hidden>إلغاء التعديل</button></div></form></div></details><section class="card theory-manager-section"><div class="admin-workflow-title"><div><h3>كل محاضرات النظري</h3><p>ابحث ورتّب وعدّل أو أخفِ المحاضرات بدون حذف بيانات الطلاب.</p></div><span class="badge" id="theoryLectureVisibleCount">0 من ${total}</span></div><div class="theory-manager-toolbar"><input id="theoryLectureSearch" type="search" placeholder="بحث بالعنوان أو الوصف"><select id="theoryLectureGradeFilter"><option value="">كل الصفوف</option>${GRADES.map(grade=>`<option>${safe(grade)}</option>`).join('')}</select><select id="theoryLectureGroupFilter"><option value="">كل المجموعات</option>${[...new Set((adminData.groups||[]).map(row=>row.name||row.group).filter(Boolean))].map(group=>`<option>${safe(group)}</option>`).join('')}</select><input id="theoryLectureUnitFilter" placeholder="فلترة بالوحدة"><select id="theoryLectureStatusFilter"><option value="">كل الحالات</option><option value="published">منشور</option><option value="draft">مسودة</option><option value="hidden">مخفي</option></select><select id="theoryLectureDirection"><option value="asc">الأقدم ترتيبًا أولًا</option><option value="desc">الأحدث ترتيبًا أولًا</option></select></div><div class="theory-bulk-actions"><b>المحدد: <span id="theorySelectedCount">0</span></b><button class="small-btn primary" type="button" onclick="bulkTheoryLectureState('published',this)">نشر المحدد</button><button class="small-btn" type="button" onclick="bulkTheoryLectureState('hidden',this)">إخفاء المحدد</button></div><div id="theoryLectureManagerList" class="theory-manager-list"></div><button class="btn ghost full-width" id="theoryLectureLoadMore" type="button">عرض المزيد</button></section><div id="theoryBanksMount"></div>`);
    window.mountTheoryQuestionBanks?.();
    document.getElementById('theoryLectureFormV640')?.addEventListener('submit',saveTheoryLecturesV640);bindAcademicTarget('theoryLectureFormV640');['theoryLectureSearch','theoryLectureGradeFilter','theoryLectureGroupFilter','theoryLectureUnitFilter','theoryLectureStatusFilter','theoryLectureDirection'].forEach(id=>document.getElementById(id)?.addEventListener(id.includes('Search')||id.includes('Unit')?'input':'change',()=>{theoryLecturePageSize=24;paintTheoryLectureList();}));document.getElementById('theoryLectureLoadMore').onclick=()=>{theoryLecturePageSize+=24;paintTheoryLectureList();};paintTheoryLectureList();hydrateIcons();
  }
  async function saveTheoryLecturesV640(event){
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]'),files=[...(form.elements.file.files||[])],values=Object.fromEntries(new FormData(form).entries()),editingId=String(form.dataset.editingId||''),copySourceId=String(form.dataset.copySourceId||''),base=theoryLectureRows().find(row=>String(row.id)===String(editingId||copySourceId))||null,rawLink=String(values.linkUrl||'').trim(),linkUrl=rawLink?normalizeDriveUrl(rawLink):'';
    if(rawLink&&!linkUrl)return aToast('اكتب رابط Google Drive صحيحًا من drive.google.com');if(!files.length&&!linkUrl&&!base?.fileUrl)return aToast('أضف رابط Google Drive أو ارفع ملف المحاضرة');if((editingId||copySourceId)&&files.length>1)return aToast('يمكن استبدال ملف واحد فقط عند التعديل أو النسخ');if(files.length>10)return aToast('يمكن رفع 10 ملفات كحد أقصى في المرة الواحدة');if(linkUrl&&files.length>1)return aToast('أضف ملفًا واحدًا فقط عند ربط المحاضرة برابط Drive واحد');if(files.reduce((sum,file)=>sum+Number(file.size||0),0)>100*1024*1024)return aToast('إجمالي الملفات أكبر من 100MB');
    if(window.confirmAdminContentRelease&&!await window.confirmAdminContentRelease({...nowContext(),...base,...values,...withTheoryState({},copySourceId?'draft':String(values.status||'published')),linkUrl},{kind:'محاضرة نظري',form,fileNames:files.length?files.map(file=>file.name):[base?.fileName||(base?.fileUrl?'الملف الحالي محفوظ':'')].filter(Boolean)}))return;
    const ctx=nowContext(),scheduleId=selectedScheduleId(form),baseTitle=String(values.title||'').trim(),items=files.length?files:[null],desiredState=copySourceId?'draft':String(values.status||'published');delete values.file;delete values.linkUrl;button.disabled=true;button.classList.add('is-loading');let savedCount=0,firstError=null;
    for(let index=0;index<items.length;index+=1){const file=items[index];button.textContent=file?`جاري رفع ${index+1} من ${items.length}…`:'جاري حفظ المحاضرة…';try{const uploaded=file?await uploadTeacherFile(file):null,fileTitle=file?String(file.name||'محاضرة نظري').replace(/\.[^.]+$/,'').slice(0,180):'',title=files.length>1?`${baseTitle} — ${fileTitle}`:baseTitle,id=editingId||`theory-${Date.now()}-${index}`,statePatch=withTheoryState({},desiredState),item={...(base||{}),...values,...statePatch,title,id,order:Math.max(0,Number(values.order||0))+index,lectureNumber:Math.max(0,Number(values.order||0))+index,lectureCategory:'theory',materialType:'theory',resourceType:'theory-lecture',academicYear:base?.academicYear||ctx.academicYear,term:base?.term||ctx.term,scheduleId,groupId:scheduleId,linkUrl,fileUrl:uploaded?.url||base?.fileUrl||'',fileName:uploaded?.fileName||file?.name||base?.fileName||'',filePath:uploaded?.path||base?.filePath||'',fileType:file?.type||base?.fileType||'',linkedAssignmentId:String(values.linkedAssignmentId||''),linkedExamId:String(values.linkedExamId||''),createdAt:editingId?(base?.createdAt||new Date().toISOString()):new Date().toISOString()};if(!window.MFCloud?.saveContent)throw new Error('Content service unavailable');const saved=await window.MFCloud.saveContent('materials',item),savedItem={...item,...saved},existingIndex=(adminData.materials||[]).findIndex(row=>String(row.id)===String(id));if(existingIndex>=0)adminData.materials[existingIndex]=savedItem;else adminData.materials.push(savedItem);savedCount+=1;window.MFCloud?.logActivity?.(editingId?'تم تعديل محاضرة نظري':'تم حفظ محاضرة نظري',{materialId:id,grade:item.grade,group:item.group,scheduleId:item.scheduleId,status:desiredState,hasDriveLink:Boolean(linkUrl),hasFile:Boolean(item.fileUrl),linkedAssignmentId:item.linkedAssignmentId,linkedExamId:item.linkedExamId}).catch(()=>{});}catch(error){firstError=firstError||error;break;}}
    saveData(adminData);button.disabled=false;button.classList.remove('is-loading');button.textContent=editingId?'حفظ التعديلات':'حفظ المحاضرة';if(savedCount===items.length){form.reset();delete form.dataset.editingId;delete form.dataset.copySourceId;aToast(editingId?'تم حفظ تعديلات المحاضرة':desiredState==='published'?'تم نشر المحاضرة بنجاح':'تم حفظ المحاضرة بدون نشر');renderTheoryLecturesV640();return;}aToast(savedCount?`تم حفظ ${savedCount} ملف، وتعذر إكمال الباقي`:adminActionErrorMessage(firstError,firstError?.message||'تعذر حفظ المحاضرة.'));if(savedCount)renderTheoryLecturesV640();
  }
  function compactHomeworkWorkspace(){const lists=document.querySelector('.admin-content-lists');if(!lists)return;lists.classList.add('homework-workspace-list');lists.querySelectorAll(':scope > section').forEach(section=>{const title=section.querySelector('h3')?.textContent||'';if(title.includes('كل واجبات الحصص')||title.includes('تسليمات الواجب الحالي'))section.remove();});const select=document.getElementById('homeworkAttendanceAssignment'),saved=sessionStorage.getItem('tm-admin-current-homework')||'';if(select&&!saved){select.value='';const box=document.getElementById('homeworkAttendanceRows');if(box)box.innerHTML='<div class="homework-compact-hint"><span data-icon="clipboard"></span><span>اختر واجبًا لفتح ملفه وتفاصيل التسليم.</span></div>';}}
  document.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-homework-edit-correction]');if(!button)return;
    const id=button.dataset.homeworkEditCorrection,card=button.closest('.assignment-submission-row');if(!card||card.querySelector('[aria-busy="true"]'))return;
    let row=null,owner=null;
    for(const report of homeworkWorkspaceReports.values())for(const student of report.students||[]){if(String(student.submission?.id)===id){row=student.submission;owner=student;}}
    if(!row)for(const student of adminData.students||[]){const found=(student.homeworks||[]).find(item=>String(item.id)===id);if(found){row=found;owner=student;break;}}
    if(!row)return aToast('افتح ملف الواجب تاني لتحميل درجات الطالب.');
    const shell=document.createElement('div');shell.innerHTML=homeworkSubmissionHTML({...row,studentName:row.studentName||owner?.name||owner?.studentName,studentCode:row.studentCode||owner?.studentCode},button.dataset.homeworkCancel!=='true');
    const replacement=shell.firstElementChild;if(replacement){replacement.open=true;card.replaceWith(replacement);hydrateIcons();}
  });
  function confirmHomeworkReminder(){
    const dialog=document.createElement('dialog');
    if(typeof dialog.showModal!=='function')return Promise.resolve(window.confirm('إرسال تنبيه للطلاب المستهدفين بالواجب اللي لسه مسلّموش؟ لن يتكرر لنفس الطالب والواجب في نفس اليوم.'));
    if(document.getElementById('homeworkReminderConfirm'))return Promise.resolve(false);
    dialog.id='homeworkReminderConfirm';dialog.className='account-admin-dialog';dialog.setAttribute('aria-labelledby','homeworkReminderTitle');
    dialog.innerHTML='<h2 id="homeworkReminderTitle">تنبيه الطلاب اللي مسلّموش</h2><p>هنراجع التسليمات على الخادم وننبّه الطلاب المستهدفين بالواجب فقط. التنبيه يظهر داخل الحساب وعلى الأجهزة المفعّل عليها الإشعارات، ومش هيتكرر لنفس الطالب والواجب النهارده.</p><div class="mobile-actions"><button type="button" class="btn ghost" data-reminder-cancel autofocus>إلغاء</button><button type="button" class="btn primary" data-reminder-confirm>إرسال التنبيه</button></div>';
    const previous=document.activeElement;document.body.append(dialog);
    return new Promise(resolve=>{
      dialog.querySelector('[data-reminder-cancel]').onclick=()=>dialog.close('cancel');
      dialog.querySelector('[data-reminder-confirm]').onclick=()=>dialog.close('send');
      dialog.addEventListener('close',()=>{const accepted=dialog.returnValue==='send';dialog.remove();if(previous?.isConnected)previous.focus({preventScroll:true});resolve(accepted);},{once:true});
      try{dialog.showModal();}catch(_){dialog.remove();resolve(false);}
    });
  }
  async function remindMissingHomework(assignmentId,button){
    if(button.disabled)return;
    button.disabled=true;const label=button.textContent;
    try{
      if(!await confirmHomeworkReminder())return;
      button.setAttribute('aria-busy','true');button.textContent='جارٍ تجهيز التنبيهات…';
      if(!window.MFCloud?.remindMissingHomeworkAdmin)throw new Error('خدمة التنبيه تحتاج تحديث الباك إند.');
      const result=await window.MFCloud.remindMissingHomeworkAdmin({assignmentId:String(assignmentId)});
      if(!result?.ok)throw new Error('لم يؤكد الخادم حفظ التنبيهات.');
      aToast(`تم إنشاء ${result.created} تنبيه · سبق تنبيه ${result.duplicate} النهارده · الإشعارات تظهر داخل الحساب، وعلى الأجهزة المفعّل عليها الإشعارات.`);
    }catch(error){aToast(adminActionErrorMessage(error,'تعذر تأكيد التنبيهات. تقدر تحاول تاني بأمان؛ نفس التنبيه مش هيتكرر النهارده.'));}
    finally{if(button.isConnected){button.disabled=false;button.removeAttribute('aria-busy');button.textContent=label;}}
  }
  function installHomeworkFileControls(){
    const box=document.getElementById('homeworkAttendanceRows');if(!box||box.dataset.controlsObserver==='true')return;box.dataset.controlsObserver='true';
    const enhance=()=>{const file=box.querySelector('.homework-admin-file'),heading=file?.querySelector('.admin-workflow-title'),assignmentId=document.getElementById('homeworkAttendanceAssignment')?.value||'',assignment=(adminData.assignments||[]).find(row=>String(row.id)===String(assignmentId));if(!file||!heading||!assignment||file.querySelector('.homework-file-actions,.homework-archive-note'))return;const controls=document.createElement(assignment.archived===true?'p':'div');if(assignment.archived===true){controls.className='homework-archive-note';controls.textContent='هذا الواجب مؤرشف للقراءة والمتابعة فقط.';}else{controls.className='homework-file-actions';controls.innerHTML='<button class="small-btn primary" type="button" data-homework-edit>تعديل الواجب</button><button class="small-btn" type="button" data-homework-toggle></button><button class="small-btn" type="button" data-homework-remind>تنبيه الطلاب اللي مسلّموش</button><button class="small-btn danger" type="button" data-homework-archive>أرشفة</button>';controls.querySelector('[data-homework-remind]').addEventListener('click',event=>remindMissingHomework(assignment.id,event.currentTarget));const toggle=controls.querySelector('[data-homework-toggle]');toggle.textContent=assignment.active===false?'نشر الواجب':'إيقاف الواجب';controls.querySelector('[data-homework-edit]').addEventListener('click',()=>editHomeworkAssignment(assignment.id));toggle.addEventListener('click',()=>toggleLiveHomework(assignment.id));controls.querySelector('[data-homework-archive]').addEventListener('click',()=>deleteItem('assignments',assignment.id));}heading.insertAdjacentElement('afterend',controls);};
    new MutationObserver(enhance).observe(box,{childList:true,subtree:true});enhance();
  }
  function removePracticalLecturesFromHomework(){document.getElementById('materialFormV6061')?.remove();document.querySelectorAll('.admin-content-lists > section').forEach(section=>{if((section.querySelector('h3')?.textContent||'').includes('محاضرات العملي'))section.remove();});}
  const install=()=>{window.renderExams=()=>{if(guard.request())renderExamsV6061();};window.renderMaterials=renderLecturesV623;window.renderTheoryLectures=renderTheoryLecturesV640;window.renderAssignments=()=>{if(!guard.request())return;homeworkArchiveRefreshPending=false;ensureHomeworkArchiveLoaded();renderAssignmentsV622();removePracticalLecturesFromHomework();compactHomeworkWorkspace();installHomeworkFileControls();};};
  install();
  document.addEventListener('DOMContentLoaded',()=>{install();setTimeout(install,0);});
})();
