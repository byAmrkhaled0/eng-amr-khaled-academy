(function(){
  'use strict';

  const state={summaries:[],transactions:[],rows:[],totals:null,courses:{},pending:new Set(),intents:new Map(),loading:false,savingPrices:false,error:'',nextCursor:null,generation:0,loadedFilterKey:null,pageDepth:0,deferred:null};
  const priceEditorSnapshots=new Map();
  const renderedPaymentMarkup=new WeakMap();
  let refreshTimer,modalReturnFocus,priceReview=null;
  const newRequestId=()=>(crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''));
  const number=value=>{const normalized=String(value??'').replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776));const parsed=Number(normalized.replace(/[^0-9.-]/g,''));return Number.isFinite(parsed)&&parsed>=0?Math.round((parsed+Number.EPSILON)*100)/100:0;};
  const money=value=>`${new Intl.NumberFormat('ar-EG',{maximumFractionDigits:2}).format(number(value))} ج.م`;
  const cairoNowParts=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),get=type=>Number(parts.find(item=>item.type===type)?.value||0);return {year:get('year'),month:get('month'),day:get('day')};};
  const currentMonth=()=>{const selected=window.adminWorkspaceContext?.().month;if(selected)return selected;const now=cairoNowParts();return Array.isArray(MONTHS)?MONTHS[Math.max(0,now.month-1)]:'';};
  const schoolYear=()=>{const selected=window.adminWorkspaceContext?.().academicYear;if(selected)return selected;const now=cairoNowParts(),start=now.month>=7?now.year:now.year-1;return `${start}/${start+1}`;};
  const cairoDate=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const get=type=>parts.find(item=>item.type===type)?.value||'';return `${get('year')}-${get('month')}-${get('day')}`;};
  const statusOf=(expected,paid)=>number(paid)<=0?'unpaid':number(expected)>number(paid)?'partial':'paid';
  const statusLabel=status=>({review:'مراجعة مطلوبة',paid:'مدفوع بالكامل',partial:'دفع جزئي',exempt:'معفى',free:'مجاني'}[status]||'لم يدفع');
  const statusClass=status=>['paid','exempt','free'].includes(status)?'good':status==='partial'?'warn':'danger';
  const coursePrices=()=>adminData?.settings?.coursePrices&&typeof adminData.settings.coursePrices==='object'?adminData.settings.coursePrices:{};
  function parsePrice(value){
    if(typeof value!=='number'&&typeof value!=='string')return null;
    const raw=String(value).trim().replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776)).replace(/٫/g,'.');
    if(!/^\d+(?:\.\d{1,2})?$/.test(raw))return null;
    const amount=Number(raw);return Number.isFinite(amount)&&amount<=1000000?Math.round(amount*100)/100:null;
  }
  function priceSnapshot(course,prices=coursePrices(),modes=adminData?.settings?.coursePriceModes){
    const entries=map=>Object.entries(map||{}).filter(([key])=>adminSameAcademic(key,course)).sort(([a],[b])=>a<b?-1:a>b?1:0);
    return {prices:entries(prices),modes:entries(modes)};
  }
  function immutablePriceSnapshot(value){
    const freeze=item=>{if(item&&typeof item==='object'){Object.values(item).forEach(freeze);Object.freeze(item);}return item;};
    return freeze(JSON.parse(JSON.stringify(value)));
  }
  function displayedPrice(snapshot){
    const values=snapshot.prices.map(([,v])=>parsePrice(v));
    if(!values.length)return {value:'',free:false,reason:'السعر غير محدد'};
    if(values.some(v=>v===null)||new Set(values).size!==1)return {value:'',free:false,reason:'راجع الأسعار المتعارضة أو غير الصالحة'};
    const free=values[0]===0&&snapshot.modes.length>0&&snapshot.modes.every(([,v])=>v==='free');
    return {value:String(values[0]),free,reason:values[0]===0&&!free?'الصفر غير مؤكد كمجاني':''};
  }
  function lockedSummary(summary){
    if(!summary)return false;
    const recorded=value=>value!==null&&value!==undefined&&value!==''&&(!Number.isFinite(Number(value))||Number(value)!==0);
    return ['expectedAmount','paidAmount','transactionCount','activeTransactionCount'].some(key=>recorded(summary[key]))||
      summary.locked===true||summary.financialLocked===true||summary.exempt===true||summary.isExempt===true||['paid','partial','exempt','exempted','waived','free'].includes(String(summary.status||'').trim().toLowerCase());
  }
  function priceField(grade){
    const snapshot=priceSnapshot(grade),shown=displayedPrice(snapshot);priceEditorSnapshots.set(grade,snapshot);
    return `<div><label><span>${safe(grade)}</span><div><input type="text" inputmode="decimal" data-course-price="${safe(grade)}" value="${safe(shown.value)}" aria-label="سعر ${safe(grade)}"><small>جنيه</small></div></label><label><input type="checkbox" data-course-free="${safe(grade)}" ${shown.free?'checked':''}> مسار مجاني صراحةً</label><small data-course-price-reason="${safe(grade)}">${safe(shown.reason)}</small></div>`;
  }
  const transactionDate=row=>String(row?.paymentDate||'');
  const safeId=value=>String(value||'').replace(/[^A-Za-z0-9_-]/g,'');
  const spreadsheetSafe=value=>{const text=String(value??'');return /^[=+\-@]/.test(text)?`'${text}`:text;};

  // Manual WhatsApp reminders reuse loaded ledger rows. This registry is device-local,
  // never a delivery receipt and never synced through saveData/Firebase.
  let reminderView='all';
  const reminderStoreKey=()=>`technominds-payment-reminders-v1:${window.MF_FIREBASE_CONFIG?.projectId||location.host}`;
  function reminderStore(){
    const raw=localStorage.getItem(reminderStoreKey());if(!raw)return {};
    const value=JSON.parse(raw);if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('سجل التنبيهات المحلي غير صالح؛ لا يمكن تأكيد منع التكرار.');return value;
  }
  function reminderSnapshot(){
    const students=new Map((adminData.students||[]).map(student=>[String(stCode(student)),student]));
    try{return {records:reminderStore(),students,error:''};}catch(error){return {records:{},students,error:error.message||'تعذر قراءة سجل التنبيهات المحلي'};}
  }
  function paymentMonthKey(row){
    const explicit=String(row.monthKey||row.summary?.monthKey||'');
    if(/^\d{4}-(?:0[1-9]|1[0-2])$/.test(explicit))return explicit;
    const month=Array.isArray(MONTHS)?MONTHS.indexOf(row.month)+1:0,years=String(row.academicYear||'').match(/^(\d{4})\/(\d{4})$/);
    if(!month||!years||Number(years[2])!==Number(years[1])+1)return '';
    return `${month>=7?years[1]:years[2]}-${String(month).padStart(2,'0')}`;
  }
  function reminderPhone(student){
    const raw=String(student?.studentPhone||'').trim(),normalized=typeof toEnglishDigits==='function'?toEnglishDigits(raw):raw;
    if(!/^[+\d\s()-]+$/.test(normalized))return '';
    const digits=phoneDigits(normalized);
    if(/^01[0125]\d{8}$/.test(digits))return adminWhatsAppPhone(digits);
    if(/^201[0125]\d{8}$/.test(digits))return digits;
    if(/^\+/.test(normalized)&&/^[1-9]\d{7,14}$/.test(digits))return digits;
    if(/^00/.test(normalized)&&/^[1-9]\d{7,14}$/.test(digits.slice(2)))return digits.slice(2);
    return '';
  }
  function paymentDueDetails(row,snapshot=reminderSnapshot()){
    const loaded=snapshot.students.get(String(stCode(row.student||{}))),student={...(loaded||{}),...(row.student||{})},monthKey=paymentMonthKey(row),expected=number(row.expected),paid=number(row.paid),remaining=number(row.remaining??Math.max(0,expected-paid));
    const exempt=['exempt','waived','free'].includes(String(row.summary?.status||row.status||''))||expected===0&&row.priceState==='free';
    const paidInFull=!exempt&&expected>0&&(row.status==='paid'||remaining<=0);
    const requiresPayment=!exempt&&expected>0,overdue=requiresPayment&&!paidInFull&&!!monthKey&&cairoDate()>`${monthKey}-10`;
    const phone=reminderPhone(student),code=String(stCode(student)||''),id=code&&monthKey?`payment-reminder:${code}:${monthKey}`:'';
    const record=id?snapshot.records[id]||null:null;let storageError=snapshot.error;
    const validRecord=!record||record.studentCode===code&&record.monthKey===monthKey&&record.reminderType==='monthly-payment-overdue'&&['prepared','opened','sent'].includes(record.status);
    if(!validRecord)storageError='حالة التنبيه المحفوظة غير صالحة؛ راجع سجل الجهاز.';
    const unpaid=paid<=0&&(!row.status||row.status==='unpaid'),active=student.active!==false;
    const eligible=active&&overdue&&unpaid&&!!phone&&!!id&&!storageError&&record?.status!=='sent';
    const label=row.status==='review'?'السجل يحتاج مراجعة مالية':exempt?'معفى / غير مستحق':paidInFull?'مدفوع':!requiresPayment?'السعر غير محدد':!monthKey?'فترة الدفع غير محددة':overdue?'متأخر في الدفع':'مستحق حتى يوم 10';
    return {id,code,monthKey,phone,record,eligible,overdue,active,unpaid,exempt,paidInFull,requiresPayment,label,storageError};
  }
  function paymentReminderMessage(row){return `أهلاً ${row.student?.name||row.student?.studentName||'طالبنا'} 👋\n\nتذكير من TECHNO MINDS بخصوص اشتراك شهر ${row.month}.\n\nآخر موعد للدفع كان يوم 10، والاشتراك ما زال غير مسجل كمدفوع حتى الآن.\n\nبرجاء إتمام الدفع في أقرب وقت، ولو تم الدفع بالفعل تجاهل الرسالة.\n\nشكراً ليك 💙\nTECHNO MINDS`;}
  function reminderStatus(info){return info.storageError?'تعذر حفظ حالة التنبيه':info.record?.status==='sent'?'تم إرسال تنبيه':info.requiresPayment&&info.active&&!info.phone?'لا يوجد رقم هاتف':info.record?.status==='opened'?'واتساب مفتوح · لم يؤكد الإرسال':info.record?.status==='prepared'?'الرسالة جاهزة':info.eligible?'بانتظار تجهيز الرسالة':'لا يحتاج تنبيه';}
  function reminderMatches(row,snapshot){const info=paymentDueDetails(row,snapshot);return reminderView==='all'||reminderView==='overdue'&&info.overdue&&info.active||reminderView==='queued'&&info.eligible||reminderView==='sent'&&info.record?.status==='sent'||reminderView==='no-phone'&&info.requiresPayment&&info.active&&!info.phone;}
  function reminderMarkup(row,snapshot){
    const info=paymentDueDetails(row,snapshot),status=reminderStatus(info);
    return `<section class="payment-reminder-row" aria-label="استحقاق الدفع والتنبيه"><div><span class="badge ${info.paidInFull||info.exempt?'good':info.overdue?'danger':'warn'}">${safe(info.label)}</span><small>${info.monthKey?`آخر موعد: ${safe(info.monthKey)}-10`:'اختر فترة دفع صحيحة'}${number(row.paid)>0&&!info.paidInFull?' · دفع جزئي':''}</small></div><div class="payment-reminder-state"><b>${safe(status)}</b><small>${info.record?.sentAt?`تأكيد يدوي على هذا الجهاز · ${safe(info.record.sentAt.slice(0,10))}`:info.record?.createdAt?'حالة محفوظة على هذا الجهاز':'التواصل مع رقم الطالب المسجل'}</small></div>${info.eligible?`<div class="payment-reminder-actions"><button class="small-btn whatsapp-report-btn" type="button" ${renderActionAttrs('openPaymentReminder',[String(row.key)])}>${info.record?'فتح واتساب':'إرسال تنبيه واتساب'}</button>${info.record?.status==='opened'?`<button class="small-btn" type="button" ${renderActionAttrs('confirmPaymentReminder',[String(row.key)])}>تأكيد تم الإرسال</button>`:''}</div>`:''}${info.storageError?`<small class="payment-reminder-error" role="alert">${safe(info.storageError)}</small>`:''}</section>`;
  }
  window.openPaymentReminder=function(key){
    const row=state.rows.find(item=>String(item.key)===String(key));if(!row||state.loading||state.error)return aToast('انتظر اكتمال تحميل بيانات الدفع.');
    const info=paymentDueDetails(row);if(!info.eligible)return aToast(info.record?.status==='sent'?'تم تأكيد هذا التنبيه من قبل لنفس الطالب والشهر.':'هذا الطالب غير مؤهل لتنبيه الدفع أو رقمه غير صالح.');
    try{
      const records=reminderStore(),previous=records[info.id];if(previous?.status==='sent')return aToast('التنبيه مكتمل بالفعل.');
      const record=previous||{studentCode:info.code,monthKey:info.monthKey,reminderType:'monthly-payment-overdue',status:'prepared',createdAt:new Date().toISOString(),sentAt:null};
      records[info.id]=record;localStorage.setItem(reminderStoreKey(),JSON.stringify(records));
      const popup=window.open(whatsappLink(info.phone,paymentReminderMessage(row)),'_blank');
      if(popup){popup.opener=null;record.status='opened';record.openedAt=new Date().toISOString();localStorage.setItem(reminderStoreKey(),JSON.stringify(records));aToast('راجع الرسالة وأرسلها من واتساب، ثم أكّد الإرسال هنا.');}
      else aToast('تم تجهيز الرسالة. اسمح بفتح النافذة ثم اضغط فتح واتساب.');
    }catch(error){aToast(error.message||'تعذر حفظ حالة التنبيه؛ لم يتم تأكيد إرساله.');}
    updateDashboard();
  };
  window.confirmPaymentReminder=function(key){
    const row=state.rows.find(item=>String(item.key)===String(key));if(!row||state.loading||state.error)return aToast('انتظر اكتمال تحميل بيانات الدفع.');
    const info=paymentDueDetails(row);if(!info.eligible||info.record?.status!=='opened')return aToast('افتح الرسالة المؤهلة أولًا؛ فتح واتساب وحده لا يعني الإرسال.');
    if(!confirm('هل أرسلت هذه الرسالة بالفعل من واتساب؟ هذا تأكيد يدوي وليس إثبات تسليم من مزود.'))return;
    try{const records=reminderStore(),record=records[info.id];if(!record||record.status!=='opened')return aToast('حالة التنبيه تغيرت؛ أعد مراجعتها.');record.status='sent';record.sentAt=new Date().toISOString();localStorage.setItem(reminderStoreKey(),JSON.stringify(records));aToast('تم تسجيل تأكيد الإرسال لهذا الطالب والشهر.');}catch(error){aToast(error.message||'تعذر حفظ تأكيد الإرسال.');}updateDashboard();
  };
  window.setPaymentReminderView=function(value){reminderView=['all','overdue','queued','sent','no-phone'].includes(value)?value:'all';updateDashboard();};
  window.openOverduePayments=function(){reminderView='overdue';goAdminSection('payments');};
  window.getLoadedOverduePaymentCount=function(){
    const context=window.adminWorkspaceContext?.();if(!context||typeof adminPaymentPeriods==='undefined'||adminPaymentPeriods.key!==`${context.academicYear}|${context.month}`)return null;
    const snapshot=reminderSnapshot();return [...(adminPaymentPeriods.rows?.values()||[])].filter(row=>{const info=paymentDueDetails(row,snapshot);return info.active&&info.overdue&&info.unpaid;}).length;
  };
  // Pure derivation is exposed for existing Admin integrations and local QA only.
  window.TMPaymentReminder={details:paymentDueDetails,monthKey:paymentMonthKey,message:paymentReminderMessage};

  function filters(){
    return {
      query:normalizeText(document.getElementById('paymentSearch')?.value||''),
      grade:document.getElementById('paymentGrade')?.value||'all',
      month:document.getElementById('paymentMonth')?.value||currentMonth(),
      academicYear:document.getElementById('paymentAcademicYear')?.value||schoolYear(),
      status:document.getElementById('paymentStatus')?.value||'all'
    };
  }

  function findSummary(student,month,academicYear){
    const code=stCode(student);
    return state.summaries.find(row=>String(row.studentCode||'')===String(code)&&String(row.month||'')===String(month)&&String(row.academicYear||'')===String(academicYear)&&adminSameAcademic(row.course||student.grade,student.grade));
  }

  function periodRows(){return state.rows;}

  function transactionHistory(row){
    const rowCourse=String(row.summary?.course||row.student.grade||'');
    const items=state.transactions.filter(item=>String(item.studentCode||'')===String(stCode(row.student))&&String(item.month||'')===String(row.month)&&String(item.academicYear||'')===String(row.academicYear)&&adminSameAcademic(item.course,rowCourse)).sort((a,b)=>String(b.paymentDate||'').localeCompare(String(a.paymentDate||'')));
    if(!items.length)return '<p class="section-desc">لا توجد عمليات مسجلة لهذا الشهر.</p>';
    const adminRole=typeof currentStaff!=='undefined'&&currentStaff?.role==='admin';
    return `<div class="payment-history-list">${items.map(item=>`<article class="payment-history-item ${item.status==='cancelled'?'is-cancelled':''}"><div><b>${safe(money(item.amount))}</b><small>${safe(item.paymentDate||'-')} · ${safe(paymentMethodLabel(item.paymentMethod))} · ${safe(item.recordedByEmail||item.recordedByRole||'-')}</small>${item.notes?`<p>${safe(item.notes)}</p>`:''}</div><span class="badge ${item.status==='cancelled'?'danger':'good'}">${item.status==='cancelled'?'ملغاة':'نشطة'}</span>${adminRole&&item.status!=='cancelled'?`<div class="payment-history-actions"><button type="button" class="small-btn" onclick="openPaymentTransactionEditor('${safeId(item.id)}')">تعديل</button><button type="button" class="small-btn danger" onclick="cancelMonthlyPayment('${safeId(item.id)}')">إلغاء</button></div>`:''}</article>`).join('')}</div>`;
  }

  function paymentMethodLabel(value){return ({cash:'نقدي',transfer:'تحويل بنكي',wallet:'محفظة إلكترونية',card:'بطاقة',legacy:'بيانات قديمة',other:'أخرى'})[value]||value||'نقدي';}

  function paymentCard(row,snapshot){
    const code=stCode(row.student),pending=state.pending.has(code),rowCourse=row.summary?.course||row.student.grade||'-';
    const confirmedFree=row.priceState==='free'||['exempt','free'].includes(row.status);
    const needsReview=row.status==='review';
    const missingPrice=!needsReview&&number(row.expected)<=0&&!confirmedFree,alreadyPaid=needsReview||!missingPrice&&(['paid','exempt','free'].includes(row.status)||number(row.remaining)<=0||row.status==='partial'&&number(row.paid)<=0);
    const priceReason=({'ambiguous-period':'فيه سجلات متكررة أو غير واضحة لنفس الفترة. راجعها يدويًا.', 'inconsistent-balance':'الرصيد التاريخي غير متطابق. راجع السجل يدويًا.', 'invalid-balance':'الرصيد التاريخي غير صالح. راجع السجل يدويًا.', 'incomplete-period':'تعذر التحقق من كل سجلات الفترة.',conflict:'فيه أسعار متعارضة لنفس المسار. راجع إعدادات الأسعار.',invalid:'السعر المحفوظ غير صالح. راجع إعدادات الأسعار.', 'unconfirmed-zero':'السعر صفر ولم يتم تأكيد أن المسار مجاني.', 'historical-locked':'السجل الشهري مقفل بسبب نشاط مالي سابق. راجع سجل الدفعات.'})[row.priceState]||'السعر غير محدد. أضف السعر من إعدادات المسارات.';
    const due=paymentDueDetails(row,snapshot),buttonLabel=pending?'جارٍ الحفظ…':needsReview?'مراجعة مطلوبة':missingPrice?'حدد السعر أولًا':due.exempt?'غير مستحق':alreadyPaid?'تم الدفع':'تم الدفع';
    return `<article data-payment-key="${safe(row.key)}" class="monthly-payment-card quick-payment-card payment-compact-row ${pending?'is-saving':''}"><div class="monthly-payment-main"><span class="student-avatar">${safe(String(row.student.name||'ط').charAt(0))}</span><div><b>${safe(row.student.name)}</b><small>${safe(code)} · ${safe(rowCourse)}</small></div></div><dl class="payment-row-amounts"><div><dt>المطلوب</dt><dd>${needsReview||missingPrice?'—':safe(money(row.expected))}</dd></div><div><dt>المدفوع</dt><dd>${needsReview||missingPrice?'—':safe(money(row.paid))}</dd></div><div><dt>المتبقي</dt><dd>${needsReview||missingPrice?'—':safe(money(row.remaining))}</dd></div></dl><span class="badge ${pending||needsReview||missingPrice?'warn':statusClass(row.status)}" role="status">${pending?'جارٍ الحفظ…':needsReview?'مراجعة مطلوبة':missingPrice?'السعر غير محدد':due.exempt?'معفى / غير مستحق':statusLabel(row.status)}</span><div class="payment-row-actions"><button class="btn primary quick-paid-button" type="button" ${pending||alreadyPaid?'disabled':''} ${renderActionAttrs("markStudentPaid",[String((code)??''),String((row.month)??''),String((row.academicYear)??''),String((rowCourse)??'')])}>${buttonLabel}</button><div class="payment-history-actions"><button class="small-btn" type="button" ${renderActionAttrs("openMonthlyPaymentForm",[String((code)??''),String((row.month)??''),String((row.academicYear)??''),"",String((rowCourse)??'')])} ${pending||alreadyPaid||missingPrice?'disabled':''}>دفع جزئي</button><button class="small-btn" type="button" aria-expanded="false" onclick="togglePaymentHistory(this)">سجل الدفعات</button></div></div><div class="payment-history-shell" hidden></div>${reminderMarkup(row,snapshot)}${missingPrice||needsReview?`<small class="payment-price-warning" role="alert">${safe(priceReason)}</small>`:''}</article>`;
  }

  function focusCoursePrice(course){
    const editor=document.querySelector('.course-price-editor');if(editor)editor.open=true;
    const input=[...document.querySelectorAll('[data-course-price]')].find(item=>adminSameAcademic(item.dataset.coursePrice,course));
    (input||editor)?.scrollIntoView?.({behavior:'smooth',block:'center'});input?.focus();
    aToast(input?'حدد سعر الصف ثم اضغط حفظ الأسعار':'أضف سعر هذا الكورس من إعدادات الأسعار أولًا');
  }


  function updatePaymentCard(box,row,snapshot,card=[...box.querySelectorAll('.monthly-payment-card')].find(el=>el.dataset.paymentKey===String(row.key))){
    if(!card)return;
    const markup=paymentCard(row,snapshot);
    if(renderedPaymentMarkup.get(card)===markup)return card;
    const focused=card.contains(document.activeElement)?document.activeElement:null;
    const status=filters().status;
    if((status!=='all'&&status!==row.status)||!reminderMatches(row,snapshot)){
      const neighbour=card.nextElementSibling?.querySelector('button')||card.previousElementSibling?.querySelector('button');
      card.remove();if(focused)neighbour?.focus({preventScroll:true});return;
    }
    const template=document.createElement('template');
    template.innerHTML=markup;
    const next=template.content.firstElementChild;
    renderedPaymentMarkup.set(next,markup);
    const history=card.querySelector('.payment-history-shell'),nextHistory=next.querySelector('.payment-history-shell');
    const historyButton=card.querySelector('[onclick="togglePaymentHistory(this)"]');
    const nextHistoryButton=next.querySelector('[onclick="togglePaymentHistory(this)"]');
    if(history&&nextHistory)nextHistory.replaceWith(history);
    if(historyButton&&nextHistoryButton)nextHistoryButton.replaceWith(historyButton);
    const focusSelector=focused?.classList.contains('quick-paid-button')||focused?.matches('[role="status"]')?'.quick-paid-button':
      focused?.matches('[data-tm-action="openMonthlyPaymentForm"]')?'[data-tm-action="openMonthlyPaymentForm"]':null;
    card.replaceWith(next);
    if(focused){
      if(focused.isConnected)focused.focus({preventScroll:true});
      else {
        const replacement=focusSelector&&next.querySelector(focusSelector);
        const target=replacement&&!replacement.disabled?replacement:next.querySelector('[role="status"]');
        if(target){if(target.tagName!=='BUTTON')target.tabIndex=-1;target.focus({preventScroll:true});}
      }
    }
    return next;
  }
  function syncPaymentCards(box,rows,snapshot){
    const keys=new Set(rows.map(row=>String(row.key)));
    for(const child of [...box.children]){
      if(!child.matches('.monthly-payment-card')||!keys.has(child.dataset.paymentKey))child.remove();
    }
    const cards=new Map([...box.querySelectorAll('.monthly-payment-card')].map(card=>[card.dataset.paymentKey,card]));
    let cursor=box.firstElementChild;
    for(const row of rows){
      let card=cards.get(String(row.key));
      if(card)card=updatePaymentCard(box,row,snapshot,card)||card;
      else{
        const template=document.createElement('template'),markup=paymentCard(row,snapshot);
        template.innerHTML=markup;card=template.content.firstElementChild;renderedPaymentMarkup.set(card,markup);
      }
      if(card!==cursor){
        // A replaced card may have been the cursor.
        if(cursor&&!cursor.isConnected)cursor=card;
        if(card!==cursor)box.insertBefore(card,cursor);
      }
      cursor=card.nextElementSibling;
    }
  }
  function updateDashboard(targetRow=null,preserveRows=false){
    const snapshot=reminderSnapshot(),visibleRows=state.rows.filter(row=>reminderMatches(row,snapshot));
    const t=state.totals,unknown=state.loading&&!t?'جارٍ التحميل…':state.error?'تعذر التحميل':'—';
    const amount=value=>value==null?'غير مكتمل':money(value);
    const values={paymentToday:t?amount(t.today):unknown,paymentCollected:t?(t.incomplete?money(t.knownCollected)+' (مجموع معروف)':amount(t.collected)):unknown,paymentExpected:t?amount(t.expected):unknown,paymentRemaining:t?amount(t.remaining):unknown,paymentPaidCount:t?.paid??'—',paymentPartialCount:t?.partial??'—',paymentUnpaidCount:t?.unpaid??'—'};
    Object.entries(values).forEach(([id,value])=>{const el=document.getElementById(id);if(el)el.textContent=value;});
    const courses=document.getElementById('paymentCourseTotals');if(courses)courses.innerHTML=Object.entries(state.courses).map(([name,t])=>`<article><span>${safe(name)}</span><b>${safe(t.incomplete?money(t.knownPaid)+' (مجموع معروف)':amount(t.paid))}</b><small>من ${safe(amount(t.expected))}</small></article>`).join('');
    const box=document.getElementById('paymentRows');
    if(box&&targetRow)updatePaymentCard(box,targetRow,snapshot);
    else if(box&&preserveRows){
      const more=box.querySelector('[data-payment-more]'),moreFocused=more===document.activeElement;
      syncPaymentCards(box,visibleRows,snapshot);
      const footer=document.createElement('template');
      footer.innerHTML=state.error?'<p role="alert"></p><button type="button" class="btn" onclick="refreshPaymentDashboard()">إعادة المحاولة</button>':(state.loading?'<p role="status">جارٍ تحميل المدفوعات…</p>':'')+(state.nextCursor?'<button data-payment-more type="button" data-payment-more class="btn ghost" onclick="loadMorePayments()">المزيد من الطلاب</button>':state.loading||visibleRows.length?'':'<p>لا توجد نتائج مطابقة ضمن البيانات المحمّلة؛ يمكن تحميل المزيد من الطلاب عند توفر صفحة أخرى.</p>');
      if(state.error)footer.content.querySelector('[role="alert"]').textContent=state.error;
      const nextMore=footer.content.querySelector('[data-payment-more]');
      if(more&&nextMore)nextMore.replaceWith(more);
      box.append(footer.content);
      if(moreFocused){const target=more?.isConnected?more:box.querySelector('.monthly-payment-card:last-of-type button');target?.focus({preventScroll:true});}
    }
    else if(box)box.innerHTML=state.error?`<p role="alert">${safe(state.error)}</p><button type="button" class="btn" onclick="refreshPaymentDashboard()">إعادة المحاولة</button>`:visibleRows.map(row=>paymentCard(row,snapshot)).join('')+(state.loading?'<p role="status">جارٍ تحميل المدفوعات…</p>':state.nextCursor?'<button type="button" data-payment-more class="btn ghost" onclick="loadMorePayments()">المزيد من الطلاب</button>':visibleRows.length?'':'<p>لا توجد نتائج مطابقة ضمن البيانات المحمّلة؛ يمكن تحميل المزيد من الطلاب عند توفر صفحة أخرى.</p>');
    if(box&&!targetRow&&!preserveRows&&!state.error){
      [...box.querySelectorAll('.monthly-payment-card')].forEach((card,i)=>renderedPaymentMarkup.set(card,paymentCard(visibleRows[i],snapshot)));
    }
    const note=document.querySelector('.payment-filter-note');if(note)note.textContent=t?.incomplete?`الإجماليات غير مكتملة. سجلات تحتاج مراجعة: ${t.reviewCount}، مبالغ غير معروفة: ${t.unknownCount}، إيصالات غير صالحة: ${t.receiptReviewCount}. المجموع المعروف يشمل الإيصالات النشطة المؤكدة دون تقدير الأرصدة المجهولة.`:state.generatedAt?`الإجماليات لكل النتائج المطابقة، والقائمة على صفحات. آخر تحديث ${new Date(state.generatedAt).toLocaleTimeString('ar-EG')}؛ حدّث الكشف لعرض تغييرات الأجهزة الأخرى.`:'جارٍ تحميل ملخص الفترة من الخادم؛ لم تُحدد حالة الدفع بعد.';
  }
  function applyPaymentResult(row,result,paymentDate){
    if(!row||!result)return;
    const before={expected:number(row.expected),paid:number(row.paid),remaining:number(row.remaining),status:row.status};
    row.expected=number(result.expectedAmount??row.expected);row.paid=number(result.paidAmount??row.paid);row.remaining=number(result.remainingAmount??Math.max(0,row.expected-row.paid));row.status=result.status||statusOf(row.expected,row.paid);
    row.summary={...(row.summary||{}),studentCode:row.student.studentCode,course:row.summary?.course||row.student.grade,month:row.month,academicYear:row.academicYear,expectedAmount:row.expected,paidAmount:row.paid,remainingAmount:row.remaining,status:row.status,lastPaymentDate:Object.hasOwn(result,'lastPaymentDate')?result.lastPaymentDate:paymentDate||row.summary?.lastPaymentDate||''};
    const summaryIndex=state.summaries.findIndex(item=>item&&item.studentCode===row.student.studentCode&&item.month===row.month&&item.academicYear===row.academicYear&&adminSameAcademic(item.course,row.summary.course));if(summaryIndex>=0)state.summaries[summaryIndex]=row.summary;else state.summaries.push(row.summary);
    if(state.totals&&!state.totals.incomplete){state.totals.expected=number(state.totals.expected)+row.expected-before.expected;state.totals.collected=number(state.totals.collected)+row.paid-before.paid;state.totals.remaining=number(state.totals.remaining)+row.remaining-before.remaining;if(before.status!==row.status){state.totals[before.status]=Math.max(0,Number(state.totals[before.status]||0)-1);state.totals[row.status]=Number(state.totals[row.status]||0)+1;}if(paymentDate===cairoDate())state.totals.today=number(state.totals.today)+row.paid-before.paid;}
    const courseName=row.summary.course,courseKey=Object.keys(state.courses).find(name=>adminSameAcademic(name,courseName))||courseName,courseTotals=state.courses[courseKey];if(courseTotals&&!courseTotals.incomplete){courseTotals.expected=number(courseTotals.expected)+row.expected-before.expected;courseTotals.paid=number(courseTotals.paid)+row.paid-before.paid;}
    state.generatedAt=new Date().toISOString();
  }
  function applySavedCoursePrices(){
    for(const row of state.rows){
      if(row.status==='review'||lockedSummary(row.summary))continue;
      const beforeExpected=number(row.expected),beforeRemaining=number(row.remaining),price=displayedPrice(priceSnapshot(row.summary?.course||row.student.grade));
      const expected=price.value===''?0:number(price.value);
      row.priceConfigured=expected>0||price.free;row.priceState=price.free?'free':expected>0?'priced':'unconfigured';
      row.expected=expected;row.remaining=Math.max(0,expected-number(row.paid));row.status=price.free?'free':statusOf(row.expected,row.paid);
      if(state.totals&&!state.totals.incomplete){state.totals.expected=number(state.totals.expected)+expected-beforeExpected;state.totals.remaining=number(state.totals.remaining)+row.remaining-beforeRemaining;}
      const courseName=row.student.grade,courseKey=Object.keys(state.courses).find(name=>adminSameAcademic(name,courseName))||courseName;if(state.courses[courseKey]&&!state.courses[courseKey].incomplete)state.courses[courseKey].expected=number(state.courses[courseKey].expected)+expected-beforeExpected;
    }
    state.generatedAt=new Date().toISOString();updateDashboard();
  }
  function scheduleDashboardRefresh(){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>loadDashboard({background:true}),15000);}
  const filterKey=selected=>JSON.stringify(selected);
  function deferDashboard(intent){
    if(!state.deferred||state.deferred.key!==intent.key)state.deferred={key:intent.key,refresh:null,page:null};
    if(intent.append)state.deferred.page=intent;
    else {
      const previous=state.deferred.refresh;
      state.deferred.refresh=previous?.force&&!intent.force?previous:intent;
    }
  }
  async function loadDashboard({append=false,force=false,background=false,refreshToken='',selected=filters(),cursor=append?state.nextCursor:null}={}){
    if(state.savingPrices)return;
    const key=filterKey(selected);
    if(key!==filterKey(filters()))return;
    if(append&&(!cursor||state.loadedFilterKey!==key||cursor!==state.nextCursor))return;
    if(state.pending.size){deferDashboard({append,force,background,refreshToken,selected,key,cursor});return;}
    if(append&&state.loading)return;
    const generation=++state.generation;state.loading=true;state.error='';
    if(!append&&!background){state.rows=[];state.totals=null;state.courses={};state.summaries=[];}updateDashboard(null,background||append);
    try{const depth=background&&!append&&state.loadedFilterKey===key?state.pageDepth:1;
      const result=await window.MFCloud.getPaymentDashboard({...selected,cursor,force,refreshToken});if(generation!==state.generation||key!==filterKey(filters()))return;
      let rows=result.rows,nextCursor=result.nextCursor,pages=1;
      // Refresh only pages already visible, using the new cursor chain.
      while(pages<depth&&nextCursor){
        const page=await window.MFCloud.getPaymentDashboard({...selected,cursor:nextCursor,force:false,refreshToken:''});
        if(generation!==state.generation||key!==filterKey(filters()))return;
        rows=[...rows,...page.rows.filter(row=>!rows.some(existing=>existing.key===row.key))];nextCursor=page.nextCursor;pages++;
      }
      state.rows=append?[...state.rows,...rows.filter(row=>!state.rows.some(existing=>existing.key===row.key))]:rows;
      state.pageDepth=append?state.pageDepth+1:pages;state.loadedFilterKey=key;state.summaries=state.rows.map(row=>row.summary).filter(Boolean);state.totals=result.totals;state.courses=result.courses;state.nextCursor=nextCursor;state.generatedAt=result.generatedAt;
    }catch(error){if(generation===state.generation)state.error=adminActionErrorMessage(error,'تعذر تحميل المدفوعات؛ الحالة غير معروفة.');}
    finally{if(generation===state.generation){state.loading=false;updateDashboard(null,background||append);}}
  }
  function flushDeferredDashboard(){
    if(state.pending.size||!state.deferred)return;
    const deferred=state.deferred;state.deferred=null;
    if(!document.getElementById('paymentRows')||deferred.key!==filterKey(filters()))return;
    (async()=>{
      if(deferred.refresh)await loadDashboard({...deferred.refresh,background:true});
      // A refreshed first page may invalidate the old cursor.
      if(deferred.page&&!state.error&&deferred.key===filterKey(filters())&&state.nextCursor===deferred.page.cursor)
        await loadDashboard({...deferred.page,background:true});
    })();
  }
  function startListeners(){loadDashboard({force:true,refreshToken:newRequestId()});}
  window.stopMonthlyPaymentListeners=function(){clearTimeout(refreshTimer);state.generation++;state.deferred=null;state.loadedFilterKey=null;state.pageDepth=0;state.nextCursor=null;state.loading=false;state.rows=[];state.totals=null;state.transactions=[];};
  window.refreshPaymentRows=function(){clearTimeout(refreshTimer);if(state.pending.size){state.loading=true;updateDashboard(null,true);loadDashboard({background:true});return;}state.loading=true;state.rows=[];state.totals=null;updateDashboard();refreshTimer=setTimeout(()=>loadDashboard(),180);};
  window.refreshPaymentDashboard=()=>loadDashboard({force:true,background:true});
  window.loadMorePayments=()=>loadDashboard({append:true});
  window.togglePaymentHistory=async function(button,{refresh=false}={}){
    const card=button.closest('.monthly-payment-card'),shell=card.querySelector('.payment-history-shell'),row=state.rows.find(r=>r.key===card.dataset.paymentKey);if(!row)return;
    if(!refresh&&!shell.hidden&&!button.dataset.cursor){shell.hidden=true;button.setAttribute('aria-expanded','false');button.textContent='سجل الدفعات';return;}
    if(refresh)button.dataset.cursor='';
    shell.hidden=false;button.setAttribute('aria-expanded','true');shell.innerHTML='<p role="status">جارٍ تحميل سجل الدفعات…</p>';button.disabled=true;
    try{const result=await window.MFCloud.getPaymentHistory({studentCode:row.student.studentCode,month:row.month,academicYear:row.academicYear,course:row.summary?.course||row.student.grade,cursor:button.dataset.cursor||null});state.transactions=[...state.transactions.filter(t=>!result.rows.some(x=>x.id===t.id)),...result.rows];shell.innerHTML=transactionHistory(row);button.dataset.cursor=result.nextCursor||'';button.textContent=result.nextCursor?'تحميل المزيد من السجل':'إخفاء السجل';}
    catch(error){shell.textContent=adminActionErrorMessage(error,'تعذر تحميل السجل.');}finally{button.disabled=false;}
  };

  window.markStudentPaid=async function(code,month=currentMonth(),academicYear=schoolYear(),course=''){
    const row=state.rows.find(r=>r.student.studentCode===code&&r.month===month&&r.academicYear===academicYear&&(!course||adminSameAcademic(r.summary?.course||r.student.grade,course)));
    if(!row||state.loading||state.savingPrices||state.error)return aToast('انتظر تأكيد تحميل ملخص الفترة.');if(state.pending.has(code))return;
    if(number(row.expected)<=0){
      if(row.priceState==='free')return aToast('لا توجد دفعة مطلوبة للمسار المجاني المؤكد.');
      if(row.priceState==='historical-locked')return aToast('السجل الشهري مقفل وله نشاط مالي سابق؛ راجع السجل المالي.');
      return focusCoursePrice(course||row.student.grade);
    }
    if(number(row.remaining)<=0)return aToast('الدفعة مسجلة بالكامل بالفعل');
    const key=JSON.stringify([code,month,academicYear,course||row.student.grade]);
    const payload=state.intents.get(key)||{studentCode:code,month,academicYear,course:course||row.student.grade,expectedAmount:row.expected,amount:row.remaining,paymentDate:cairoDate(),paymentMethod:'cash',notes:'تم الدفع من كارت الطالب',requestId:newRequestId()};
    state.intents.set(key,payload);state.pending.add(code);updateDashboard(row);
    let confirmed=false;
    try{const result=await window.MFCloud.createPaymentTransaction(payload);if(result?.transactionStatus!=='active')throw Object.assign(new Error('لم يؤكد الخادم دفعة نشطة'),{code:'unavailable'});state.intents.delete(key);applyPaymentResult(row,result,payload.paymentDate);confirmed=true;aToast(result.duplicate?'تم تأكيد الدفعة المسجلة سابقًا':'تم تأكيد الدفعة');}
    catch(error){if(!/unavailable|deadline|network|internal|timeout/i.test(`${error.code} ${error.message}`))state.intents.delete(key);aToast(adminActionErrorMessage(error,'تعذر تأكيد الدفع؛ إعادة المحاولة تحتفظ بمعرّف العملية.'));}
    finally{
      state.pending.delete(code);updateDashboard(row);flushDeferredDashboard();
      if(confirmed){
        const card=[...document.querySelectorAll('#paymentRows .monthly-payment-card')].find(el=>el.dataset.paymentKey===String(row.key));
        const history=card?.querySelector('.payment-history-shell'),button=card?.querySelector('[onclick="togglePaymentHistory(this)"]');
        if(history&&!history.hidden&&button)window.togglePaymentHistory(button,{refresh:true});
      }
    }
  };

  window.openMonthlyPaymentForm=function(code,month=currentMonth(),academicYear=schoolYear(),transactionId='',course=''){
    if(state.loading||state.savingPrices||state.error)return aToast('انتظر تأكيد تحميل كشف الدفع.');
    const student=state.rows.find(row=>row.student.studentCode===String(code))?.student;if(!student)return aToast('انتظر تحميل الطالب.');
    const transaction=transactionId?state.transactions.find(item=>String(item.id)===String(transactionId)):null;
    const summary=state.summaries.find(row=>row.studentCode===String(code)&&row.month===month&&row.academicYear===academicYear&&adminSameAcademic(row.course,course||student.grade)),period=state.rows.find(row=>row.student.studentCode===String(code)&&row.month===month&&row.academicYear===academicYear&&adminSameAcademic(row.summary?.course||row.student.grade,course||student.grade)),expected=number(period?.expected??summary?.expectedAmount),remaining=Math.max(0,expected-number(summary?.paidAmount));
    if(!transaction&&expected<=0)return aToast('حدد سعر هذا الكورس من قسم أسعار الكورسات أولًا');
    let modal=document.getElementById('monthlyPaymentModal');if(!modal){modal=document.createElement('div');modal.id='monthlyPaymentModal';modal.className='admin-action-modal';document.body.appendChild(modal);}
    modal.innerHTML=`<div class="admin-action-dialog payment-dialog" role="dialog" aria-modal="true" aria-labelledby="paymentDialogTitle"><button class="modal-close" type="button" onclick="closeMonthlyPaymentForm()" aria-label="إغلاق">×</button><span class="kicker">${transaction?'تعديل عملية':'دفعة شهرية جديدة'}</span><h3 id="paymentDialogTitle">${safe(student.name)}</h3><form id="monthlyPaymentForm" class="grid"><input type="hidden" name="studentCode" value="${safe(code)}"><input type="hidden" name="transactionId" value="${safeId(transactionId)}"><div class="grid grid-2"><label class="field"><span>الشهر</span><select name="month" ${transaction?'disabled':''}>${MONTHS.map(item=>`<option ${item===month?'selected':''}>${safe(item)}</option>`).join('')}</select></label><label class="field"><span>السنة الدراسية</span><input name="academicYear" maxlength="30" value="${safe(academicYear)}" ${transaction?'readonly':''} required></label></div><label class="field"><span>المسار أو الكورس</span><input name="course" value="${safe(transaction?.course||course||student.grade||'')}" readonly></label><div class="grid grid-2"><label class="field"><span>السعر المطلوب</span><input name="expectedAmount" inputmode="decimal" data-digits-only value="${safe(transaction?.expectedAmount||expected)}" readonly></label><label class="field"><span>المبلغ ${transaction?'بعد التعديل':`(المتبقي ${money(remaining)})`}</span><input name="amount" type="text" inputmode="decimal" data-digits-only value="${safe(transaction?.amount||remaining||'')}" required></label></div><div class="grid grid-2"><label class="field"><span>تاريخ الدفع</span><input name="paymentDate" type="date" value="${safe(transaction?.paymentDate||cairoDate())}" required></label><label class="field"><span>طريقة الدفع</span><select name="paymentMethod"><option value="cash">نقدي</option><option value="transfer">تحويل بنكي</option><option value="wallet">محفظة إلكترونية</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label></div><label class="field"><span>ملاحظات</span><textarea name="notes" maxlength="1000" placeholder="ملاحظات اختيارية">${safe(transaction?.notes||'')}</textarea></label><div id="paymentFormState" class="form-state" aria-live="polite"></div><div class="booking-step-actions"><button class="btn ghost" type="button" onclick="closeMonthlyPaymentForm()">إلغاء</button><button class="btn primary" type="submit">${transaction?'حفظ التعديل':'تسجيل الدفعة'}</button></div></form></div>`;
    modalReturnFocus=document.activeElement;const form=modal.querySelector('form');form.elements.paymentMethod.value=transaction?.paymentMethod||'cash';form.addEventListener('submit',submitPaymentForm);modal.classList.add('show');document.documentElement.classList.add('payment-dialog-open');document.body.classList.add('payment-dialog-open');modal.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeMonthlyPaymentForm();}if(event.key==='Tab'){const items=[...modal.querySelectorAll('button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea')];const first=items[0],last=items.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}};form.elements.amount.focus();
  };
  window.closeMonthlyPaymentForm=function(){const modal=document.getElementById('monthlyPaymentModal');if(modal?.querySelector('[type=submit]')?.disabled)return aToast('انتظر تأكيد العملية قبل الإغلاق.');modal?.classList.remove('show');document.documentElement.classList.remove('payment-dialog-open');document.body.classList.remove('payment-dialog-open');if(modalReturnFocus?.isConnected)modalReturnFocus.focus();};
  window.openPaymentTransactionEditor=function(id){const transaction=state.transactions.find(item=>String(item.id)===String(id));if(!transaction)return aToast('عملية الدفع غير موجودة');openMonthlyPaymentForm(transaction.studentCode,transaction.month,transaction.academicYear,transaction.id);};

  async function submitPaymentForm(event){
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]'),data=Object.fromEntries(new FormData(form).entries()),code=String(data.studentCode||''),transactionId=String(data.transactionId||''),stateBox=document.getElementById('paymentFormState');
    data.amount=number(data.amount);data.expectedAmount=number(data.expectedAmount);data.month=form.elements.month.value;const fingerprint=JSON.stringify(data);if(form.dataset.fingerprint!==fingerprint){form.dataset.requestId=newRequestId();form.dataset.fingerprint=fingerprint;}data.requestId=form.dataset.requestId;
    if(data.amount<=0)return aToast('اكتب مبلغًا صحيحًا أكبر من صفر');if(state.pending.has(transactionId||code))return;
    state.pending.add(transactionId||code);button.disabled=true;button.classList.add('is-loading');if(stateBox){stateBox.className='form-state loading';stateBox.textContent='جارٍ حفظ العملية بأمان…';}
    try{let result;if(transactionId)result=await window.MFCloud.editPaymentTransaction({...data,transactionId});else {result=await window.MFCloud.createPaymentTransaction(data);if(result?.transactionStatus!=='active')throw new Error('لم يؤكد الخادم دفعة نشطة');}delete form.dataset.requestId;delete form.dataset.fingerprint;const row=state.rows.find(item=>item.student.studentCode===code&&item.month===data.month&&item.academicYear===data.academicYear&&adminSameAcademic(item.summary?.course||item.student.grade,data.course));applyPaymentResult(row,result,data.paymentDate);if(stateBox){stateBox.className='form-state success';stateBox.textContent='تم حفظ العملية بنجاح.';}aToast(transactionId?'تم تعديل الدفعة':'تم تسجيل الدفعة الشهرية');button.disabled=false;closeMonthlyPaymentForm();updateDashboard(row,true);}
    catch(error){const message=adminActionErrorMessage(error,'تعذر حفظ عملية الدفع.');if(stateBox){stateBox.className='form-state error';stateBox.textContent=message;}aToast(message);}
    finally{state.pending.delete(transactionId||code);button.disabled=false;button.classList.remove('is-loading');updateDashboard(null,true);flushDeferredDashboard();}
  }

  window.cancelMonthlyPayment=async function(id){
    if(state.pending.has(id))return;const reason=prompt('سبب إلغاء الدفعة (سيظهر في سجل العمليات):','خطأ في التسجيل');if(reason===null)return;
    state.pending.add(id);try{const transaction=state.transactions.find(item=>String(item.id)===String(id)),result=await window.MFCloud.cancelPaymentTransaction(id,reason),row=transaction&&state.rows.find(item=>item.student.studentCode===transaction.studentCode&&item.month===transaction.month&&item.academicYear===transaction.academicYear&&adminSameAcademic(item.summary?.course||item.student.grade,transaction.course));if(transaction)transaction.status='cancelled';applyPaymentResult(row,result,transaction?.paymentDate);aToast('تم إلغاء الدفعة مع الاحتفاظ بها في السجل');scheduleDashboardRefresh();}catch(error){aToast(adminActionErrorMessage(error,'تعذر إلغاء الدفعة.'));}finally{state.pending.delete(id);updateDashboard(null,true);flushDeferredDashboard();}
  };

  async function exportRows(){const all=[],selected=filters();let cursor=null;do{const result=await window.MFCloud.getPaymentDashboard({...selected,cursor});all.push(...result.rows);cursor=result.nextCursor;}while(cursor);return all.map(row=>[row.student.studentCode,row.student.name,row.student.grade,row.student.group||'',row.month,row.academicYear,row.expected,row.paid,row.remaining,statusLabel(row.status),row.summary?.lastPaymentDate||'']);}
  window.exportCenterSubscriptionsCSV=async function(button){if(button?.disabled)return;if(button){button.disabled=true;button.textContent='جارٍ التصدير…';}try{const headers=['كود الطالب','اسم الطالب','المسار','المجموعة','الشهر','العام الدراسي','المطلوب','المدفوع','المتبقي','الحالة','آخر دفعة'],cell=value=>`"${spreadsheetSafe(value).replace(/"/g,'""')}"`,csv='\ufeff'+[headers,...await exportRows()].map(row=>row.map(cell).join(',')).join('\n'),link=document.createElement('a'),url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));link.href=url;link.download=`techno-minds-monthly-payments-${cairoDate()}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1200);}catch(error){aToast(adminActionErrorMessage(error,'تعذر تصدير البيانات الكاملة.'));}finally{if(button){button.disabled=false;button.textContent='CSV';}}};
  window.exportMonthlyPaymentsExcel=async function(button){if(button?.disabled)return;if(button){button.disabled=true;button.textContent='جارٍ التصدير…';}try{await window.MFAssets?.loadSpreadsheet?.();if(typeof XLSX==='undefined')throw new Error('XLSX unavailable');const data=[['كود الطالب','اسم الطالب','المسار','المجموعة','الشهر','العام الدراسي','المطلوب','المدفوع','المتبقي','الحالة','آخر دفعة'],...await exportRows()].map(row=>row.map(spreadsheetSafe)),book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet(data);XLSX.utils.book_append_sheet(book,sheet,'المدفوعات');XLSX.writeFile(book,`techno-minds-monthly-payments-${cairoDate()}.xlsx`);}catch(error){aToast('تعذر تجهيز ملف Excel، استخدم CSV');}finally{if(button){button.disabled=false;button.textContent='Excel';}}};

  window.runLegacyPaymentMigration=async function(){if(typeof currentStaff!=='undefined'&&currentStaff?.role!=='admin')return aToast('ترحيل البيانات القديمة متاح للمدير فقط');if(!confirm('سيتم إنشاء نسخة احتياطية سحابية أولًا ثم نسخ paid/paymentAmount إلى السجل الشهري دون حذف البيانات القديمة. متابعة؟'))return;const button=document.getElementById('legacyPaymentMigrationButton');if(button)button.disabled=true;try{const result=await window.MFCloud.migrateLegacyPayments();aToast(`تم ترحيل ${result.migrated||0} سجل، وتخطي ${result.skipped||0} مكرر`);}catch(error){aToast(adminActionErrorMessage(error,'تعذر ترحيل المدفوعات القديمة.'));}finally{if(button)button.disabled=false;}};

  function showPriceReviewButton(){
    const status=document.getElementById('coursePriceSavedState');if(!status||!priceReview)return;
    const review=priceReview;
    let button=document.getElementById('coursePriceReviewButton');
    if(!button){button=document.createElement('button');button.type='button';button.id='coursePriceReviewButton';button.className='btn ghost';status.after(button);}
    status.textContent=priceReview.message;
    let details=document.getElementById('coursePriceReviewDetails');
    if(!details){details=document.createElement('ul');details.id='coursePriceReviewDetails';button.before(details);}
    details.replaceChildren();
    details.hidden=!review.ready;
    if(review.ready)for(const {course,snapshot} of review.entries){
      const item=document.createElement('li');
      const describe=entries=>entries.length?entries.map(([key,value])=>key+' = '+JSON.stringify(value)).join(' · '):'غير محدد';
      item.textContent=course+' — الأسعار: '+describe(snapshot.prices)+' — حالة التسعير: '+describe(snapshot.modes);
      details.append(item);
    }
    button.hidden=false;button.textContent=priceReview.ready?'اعتماد الأسعار الحالية بعد المراجعة':'إعادة تحميل الأسعار للمراجعة';
    button.onclick=async()=>{
      if(priceReview!==review||button.disabled)return;
      if(!review.ready){await refreshPriceReview();return;}
      if(!confirm('هل راجعت الأسعار الحالية المعروضة وتريد اعتمادها كأساس للحفظ؟'))return;
      if(priceReview!==review||!review.ready)return;
      for(const {course,snapshot} of review.entries){
        const previous=displayedPrice(priceEditorSnapshots.get(course)||{prices:[],modes:[]});
        const input=[...document.querySelectorAll('[data-course-price]')].find(el=>el.dataset.coursePrice===course);
        const free=[...document.querySelectorAll('[data-course-free]')].find(el=>el.dataset.courseFree===course);
        const edited=Boolean(input&&(input.value.trim()!==previous.value||Boolean(free?.checked)!==previous.free));
        const shown=displayedPrice(snapshot);
        priceEditorSnapshots.set(course,snapshot);
        if(!review.dirty.has(course)&&!edited){if(input)input.value=shown.value;if(free)free.checked=shown.free;}
      }
      priceReview=null;button.hidden=true;details.remove();status.textContent='تمت مراجعة الأسعار الحالية. راجع القيم المدخلة ثم اضغط حفظ الأسعار.';
    };
  }
  async function refreshPriceReview(){
    if(!priceReview)return;
    const review=priceReview,button=document.getElementById('coursePriceReviewButton');if(button)button.disabled=true;
    try{
      const result=await window.MFCloud.getCoursePricesSnapshot();
      if(priceReview!==review)return;
      if(!result?.coursePrices||!result?.coursePriceModes)throw new Error('Missing pricing snapshot');
      const entries=[];
      for(const course of GRADES){
        const snapshot=priceSnapshot(course,result.coursePrices,result.coursePriceModes);
        const previous=priceEditorSnapshots.get(course)||{prices:[],modes:[]};
        if(review.dirty.has(course)||JSON.stringify(snapshot)!==JSON.stringify(previous)){
          entries.push(immutablePriceSnapshot({course,snapshot}));
        }
      }
      review.entries=Object.freeze(entries);
      adminData.settings={...(adminData.settings||{}),coursePrices:result.coursePrices,coursePriceModes:result.coursePriceModes};
      review.ready=true;
      review.message='تعذر تأكيد الحفظ. راجع أسعار الخادم المعروضة قبل اعتمادها. قد يكون الطلب السابق حُفظ بالفعل.';
    }catch(_){if(priceReview===review){review.ready=false;review.entries=undefined;review.message='تعذر تأكيد الحفظ أو تحميل السعر الحالي. أعد تحميل الأسعار للمراجعة قبل أي محاولة أخرى.';}}
    finally{if(button)button.disabled=false;showPriceReviewButton();}
  }
  window.saveCoursePrices=async function(){
    const button=document.getElementById('saveCoursePricesButton'),status=document.getElementById('coursePriceSavedState');
    if(!button||button.disabled||state.savingPrices)return;
    if(priceReview){showPriceReviewButton();return;}
    const changes=[];
    for(const input of document.querySelectorAll('[data-course-price]')){
      const course=input.dataset.coursePrice,expected=priceEditorSnapshots.get(course);
      if(!expected)continue;
      const original=displayedPrice(expected),free=[...document.querySelectorAll('[data-course-free]')].find(el=>el.dataset.courseFree===course)?.checked===true;
      if(input.value.trim()===original.value&&free===original.free)continue;
      const amount=parsePrice(input.value);
      if(amount===null||(amount===0&&!free)||(amount>0&&free)){
        const message='أدخل سعرًا موجبًا صالحًا، أو اكتب صفرًا واختر مسار مجاني صراحةً.';
        if(status)status.textContent=message;input.focus();aToast(message);return;
      }
      changes.push({course,amount,free,expected});
    }
    if(!changes.length){if(status)status.textContent='مفيش تغييرات للحفظ.';return;}
    clearTimeout(refreshTimer);state.generation++;state.savingPrices=true;state.loading=true;
    button.disabled=true;button.classList.add('is-loading');updateDashboard();
    try{
      const result=await window.MFCloud.saveCoursePricesAdmin({changes});
      if(!result?.coursePrices||!result?.coursePriceModes)throw new Error('لم يؤكد الخادم حفظ الأسعار');
      adminData.settings={...(adminData.settings||{}),coursePrices:result.coursePrices,coursePriceModes:result.coursePriceModes};
      saveData(adminData);applySavedCoursePrices();
      for(const change of changes){
        const snapshot=priceSnapshot(change.course);priceEditorSnapshots.set(change.course,snapshot);
        const shown=displayedPrice(snapshot),reason=[...document.querySelectorAll('[data-course-price-reason]')].find(el=>el.dataset.coursePriceReason===change.course);
        if(reason)reason.textContent=shown.reason;
      }
      if(status)status.textContent='تم حفظ الأسعار. جاري تحديث كشف الفترة من الخادم.';
      aToast('تم حفظ الأسعار');
      state.savingPrices=false;await loadDashboard({force:true,background:true,refreshToken:newRequestId()});
      if(status)status.textContent=state.error?'تم حفظ السعر وتعذر تحديث الكشف. حدّث الكشف قبل الدفع.':'تم حفظ الأسعار وتحديث كشف الفترة.';
    }catch(error){
      state.generation++;state.loading=false;
      // A timeout may have committed. Never rebase or retry a write automatically.
      state.error='تعذر تأكيد حفظ السعر؛ راجع السعر الحالي قبل المحاولة.';
      priceReview={dirty:new Set(changes.map(change=>change.course)),ready:false,message:state.error};
      showPriceReviewButton();
      await refreshPriceReview();
      aToast(adminActionErrorMessage(error,state.error));updateDashboard();
    }finally{state.savingPrices=false;button.disabled=false;button.classList.remove('is-loading');}
  };

  function academicYears(){return [...new Set([schoolYear(),...(adminData.students||[]).map(row=>row.academicYear).filter(Boolean),...state.summaries.map(row=>row.academicYear).filter(Boolean)])];}
  const renderPaymentsV606=function(){
    fresh();const prices=coursePrices(),defaultYear=adminData.settings?.academicYear||schoolYear(),activeGrades=[...new Set((adminData.students||[]).filter(row=>row.active!==false).map(row=>row.grade).filter(Boolean))],missingPrices=activeGrades.filter(grade=>{const price=displayedPrice(priceSnapshot(grade));return !price.free&&!(parsePrice(price.value)>0);}),configuredPrices=activeGrades.length-missingPrices.length;
    content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="database"></span> المدفوعات</span><h2 class="section-title">الدفع والخزنة</h2><p class="section-desc">حدد سعر كل مسار مرة واحدة؛ بعدها زر «تم الدفع» يسجل المتبقي تلقائيًا بالسعر المحفوظ.</p></div><div class="payment-export-actions"><button class="btn ghost" type="button" onclick="exportCenterSubscriptionsCSV(this)">CSV</button><button class="btn ghost" type="button" onclick="exportMonthlyPaymentsExcel(this)">Excel</button></div></div><div class="payment-financial-kpis payment-kpis-v606"><article class="collected"><small>مقبوضات اليوم</small><b id="paymentToday">—</b><span>عمليات نشطة اليوم</span></article><article class="collected"><small>إجمالي المحصل</small><b id="paymentCollected">—</b><span><b id="paymentPaidCount">0</b> طالب تم الدفع لهم</span></article><article><small>المتوقع تحصيله</small><b id="paymentExpected">—</b><span>للطلاب النشطين فقط</span></article><article class="remaining"><small>المتبقي</small><b id="paymentRemaining">—</b><span><b id="paymentPartialCount">0</b> جزئي · <b id="paymentUnpaidCount">0</b> لم يدفعوا</span></article></div><div id="paymentCourseTotals" class="payment-course-totals" aria-label="إجماليات المسارات"></div><details class="card course-price-editor" ${missingPrices.length?'open':''}><summary><span><b>السعر التلقائي للمسارات</b><small>${missingPrices.length?`${missingPrices.length} مسار نشط يحتاج سعرًا قبل تسجيل الدفع`:`تم حفظ أسعار ${configuredPrices} مسار نشط؛ عدّلها فقط عند تغير الاشتراك`}</small></span><span data-icon="settings"></span></summary><p id="coursePriceSavedState" class="course-price-saved-state">السعر المحفوظ في الخادم هو المرجع، ويُطبق تلقائيًا عند الضغط على «تم الدفع».</p><div class="course-price-grid">${GRADES.map(priceField).join('')}</div><div class="payment-settings-actions"><button class="btn primary" id="saveCoursePricesButton" type="button" onclick="saveCoursePrices()">حفظ الأسعار مرة واحدة</button><button class="btn ghost" id="legacyPaymentMigrationButton" type="button" onclick="runLegacyPaymentMigration()">ترحيل الدفعات القديمة</button></div></details><div class="card payment-panel"><div class="payment-toolbar payment-toolbar-v606"><input id="paymentSearch" type="search" placeholder="بحث بالاسم أو الكود" oninput="refreshPaymentRows()"><select id="paymentGrade" aria-label="المسار" onchange="refreshPaymentRows()"><option value="all">كل المسارات</option>${GRADES.map(grade=>`<option>${safe(grade)}</option>`).join('')}</select><select id="paymentMonth" aria-label="شهر الدفع" onchange="refreshPaymentRows()"><option value="all">كل الشهور المسجلة</option>${MONTHS.map(month=>`<option ${month===currentMonth()?'selected':''}>${safe(month)}</option>`).join('')}</select><select id="paymentAcademicYear" aria-label="العام الدراسي" onchange="refreshPaymentRows()"><option value="all">كل الأعوام</option>${academicYears().map(year=>`<option ${year===defaultYear?'selected':''}>${safe(year)}</option>`).join('')}</select><select id="paymentStatus" aria-label="حالة الدفع" onchange="refreshPaymentRows()"><option value="all">كل الحالات</option><option value="paid">تم الدفع</option><option value="partial">دفع جزئي</option><option value="unpaid">لم يدفع</option></select></div><div class="payment-reminder-toolbar"><label><span>حالة التنبيه</span><select id="paymentReminderView" onchange="setPaymentReminderView(this.value)">${[['all','كل التنبيهات'],['overdue','متأخرون في الدفع'],['queued','قائمة التنبيهات المطلوبة'],['sent','تم إرسال تنبيه'],['no-phone','لا يوجد رقم هاتف']].map(([value,label])=>`<option value="${value}" ${reminderView===value?'selected':''}>${label}</option>`).join('')}</select></label><p>آخر موعد للاشتراك يوم 10. واتساب يفتح رسالة جاهزة؛ أكّد الإرسال بعد إرسالها بنفسك. حالة التنبيه محفوظة على هذا الجهاز.</p></div><p class="payment-filter-note">الأرقام والكروت تتحدث مباشرة بعد الدفع، ولا يتم احتساب الطلاب غير النشطين.</p><div id="paymentRows" class="monthly-payment-list quick-payment-grid"><div class="loading-state">جارٍ تحميل الطلاب…</div></div></div>`);
    if(priceReview)showPriceReviewButton();
    startListeners();hydrateIcons();
  };

  // V53/V55 contain compatibility renderers used by older deployments and
  // attach them during DOMContentLoaded. Re-install the V60.6 ledger after
  // those hooks so timing can never restore the destructive paid/unpaid UI.
  const v606PaymentHandlers={
    refreshPaymentRows:window.refreshPaymentRows,
    refreshPaymentDashboard:window.refreshPaymentDashboard,
    saveCoursePrices:window.saveCoursePrices,
    exportCenterSubscriptionsCSV:window.exportCenterSubscriptionsCSV,
    setPaid:(code,value)=>value?window.markStudentPaid(code):aToast('إلغاء الدفع متاح للمدير من سجل العمليات')
  };
  const installV606PaymentHandlers=()=>{
    Object.assign(window,v606PaymentHandlers,{renderPayments:renderPaymentsV606});
  };
  installV606PaymentHandlers();
  document.addEventListener('DOMContentLoaded',()=>{installV606PaymentHandlers();setTimeout(installV606PaymentHandlers,0);});

})();
