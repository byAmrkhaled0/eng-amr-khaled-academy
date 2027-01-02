(function(){
  'use strict';
  let active=null,editor=null;
  // The admin navigation guard calls this before changing its workspace.
  window.TMLessonSummaryEditor={isOpen:()=>!!editor,request:()=>editor?editor.request():true};
  function node(tag,cls,content){const el=document.createElement(tag);if(cls)el.className=cls;if(content!==undefined)el.textContent=content;return el;}
  function button(label,fn){const el=node('button','btn ghost',label);el.type='button';el.onclick=fn;return el;}
  function open(trigger,manage){
    if(active)return;
    const collection=trigger.dataset.summaryCollection,id=trigger.dataset.summaryId;
    if(!['lectures','materials'].includes(collection))return;
    const dialog=node('dialog','lesson-summary-dialog');dialog.dir='rtl';dialog.setAttribute('aria-label','صورة ملخص الدرس');
    const label='ملخص المحاضرة';
    const title=node('h2','',label);
    dialog.setAttribute('aria-label',label);
    const close=button('إغلاق',()=>dialog.close()),header=node('header','lesson-summary-header');header.append(title,close);
    const status=node('p','lesson-summary-status','جاري التحميل…');status.setAttribute('role','status');
    const viewport=node('div','lesson-summary-viewport'),img=node('img');img.alt='صورة ملخص الدرس';viewport.append(img);
    const actions=node('div','lesson-summary-actions');dialog.append(header,status,viewport,actions);document.body.append(dialog);active=dialog;
    const scroll={x:window.scrollX,y:window.scrollY};
    document.documentElement.classList.add('lesson-summary-open');
    let path='',savedUrl='',blob='',reader=null,committing=false,reading=false,closed=false,generation=0,loaded=false,conflict=null,input,save,remove,cancel,fileName,review;
    const requestClose=()=>{
      if(committing){status.textContent='استنى لحد ما الحفظ يخلص.';return false;}
      if(manage&&(input?.files.length||reading)&&!window.confirm('فيه صورة لسه متحفظتش. تقفل وتلغي الاختيار؟'))return false;
      if(reader?.readyState===1)reader.abort();
      editor=null;dialog.close();return true;
    };
    close.onclick=requestClose;
    if(manage)editor={request:requestClose};
    const revoke=()=>{if(blob){URL.revokeObjectURL(blob);blob='';}};
    const showImage=url=>{viewport.hidden=!url;if(url)img.src=url;else img.removeAttribute('src');img.style.width='100%';viewport.scrollLeft=0;viewport.scrollTop=0;};
    viewport.tabIndex=0;viewport.setAttribute('aria-label','منطقة عرض الصورة');
    const zoom=delta=>{const old=parseInt(img.style.width)||100,size=Math.max(100,Math.min(300,old+delta)),x=viewport.scrollLeft+viewport.clientWidth/2,y=viewport.scrollTop+viewport.clientHeight/2;img.style.width=size+'%';viewport.scrollLeft=x*size/old-viewport.clientWidth/2;viewport.scrollTop=y*size/old-viewport.clientHeight/2;};
    const retry=button('إعادة تحميل الصورة',()=>conflict?refreshConflict():load());retry.hidden=true;
    const full=button('ملء الشاشة',async()=>{
      if(document.fullscreenElement===dialog){await document.exitFullscreen?.();return;}
      if(dialog.classList.contains('summary-expanded')){dialog.classList.remove('summary-expanded');full.textContent='ملء الشاشة';return;}
      try{
        if(!dialog.requestFullscreen)throw Error('Fullscreen unavailable');
        await dialog.requestFullscreen();
      }catch(_){dialog.classList.add('summary-expanded');full.textContent='إنهاء ملء الشاشة';}
    });
    dialog.addEventListener('fullscreenchange',()=>{full.textContent=document.fullscreenElement===dialog?'إنهاء ملء الشاشة':'ملء الشاشة';});
    actions.append(button('تكبير',()=>zoom(50)),button('تصغير',()=>zoom(-50)),full,retry);
    img.addEventListener('error',()=>{
      if(closed||!img.getAttribute('src'))return;
      if(conflict){conflict.ready=false;if(review)review.disabled=true;}
      status.textContent='تعذر عرض الصورة. أعد تحميلها أو اختر ملفًا آخر.';retry.hidden=false;viewport.hidden=true;
    });
    img.addEventListener('load',()=>{if(!closed&&img.getAttribute('src')){viewport.hidden=false;if(conflict&&img.getAttribute('src')===conflict.url){conflict.ready=true;if(review)review.disabled=false;}if(status.textContent==='جاري عرض الصورة…')status.textContent='';}});
    dialog.addEventListener('cancel',event=>{event.preventDefault();requestClose();});
    dialog.addEventListener('close',()=>{
      closed=true;generation++;if(reader?.readyState===1)reader.abort();revoke();dialog.remove();active=null;editor=null;
      document.documentElement.classList.remove('lesson-summary-open');
      if(window.scrollX!==scroll.x||window.scrollY!==scroll.y)window.scrollTo(scroll.x,scroll.y);
      const target=trigger.isConnected?trigger:[...document.querySelectorAll('[data-summary-collection][data-summary-id]')]
        .find(el=>el.dataset.summaryCollection===collection&&el.dataset.summaryId===id&&el.hasAttribute('data-summary-manage')===manage);
      target?.focus({preventScroll:true});
    });
    if(manage){
      input=node('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';input.setAttribute('aria-label','اختيار صورة');
      const fileControl=node('label','lesson-summary-file');fileName=node('span','','اختيار صورة');fileControl.append(fileName,input);
      save=button('رفع واستبدال',()=>upload());
      remove=button('إزالة الصورة',()=>{if(!committing&&!reading&&window.confirm('متأكد إنك عايز تزيل صورة الملخص؟'))commit({remove:true});});
      cancel=button('إلغاء الاختيار',()=>{if(committing)return;conflict=null;review.hidden=true;if(reader?.readyState===1)reader.abort();input.value='';fileName.textContent='اختيار صورة';save.disabled=true;revoke();showImage('');load();});
      review=button('تأكيد مراجعة الصورة الحالية',()=>{
        if(!conflict?.ready||committing||reading)return;
        path=conflict.path;savedUrl=conflict.url;conflict=null;generation++;review.hidden=true;retry.hidden=true;
        showImage(blob||(img.getAttribute('src')||''));
        status.textContent='تم تأكيد المراجعة. تقدر تحفظ اختيارك أو تلغي.';
        input.disabled=false;save.disabled=!input.files.length;remove.disabled=!path;
      });
      review.hidden=true;review.disabled=true;
      save.disabled=remove.disabled=input.disabled=true;actions.append(fileControl,save,remove,cancel,review);
      input.onchange=()=>{
        const file=input.files[0];save.disabled=true;
        if(!file)return;
        if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>3*1024*1024||!file.size){
          input.value='';fileName.textContent='اختيار صورة';revoke();
          status.textContent='اختر PNG أو JPEG أو WebP حتى 3MB.';
          // Keep the saved preview and its authoritative path intact.
          if(path&&savedUrl)showImage(savedUrl);else showImage('');
          save.disabled=true;return;
        }
        fileName.textContent=file.name;generation++;retry.hidden=true;revoke();blob=URL.createObjectURL(file);showImage(blob);
        status.textContent='معاينة الصورة الجديدة';save.disabled=!loaded;
      };
    }
    async function commit(payload){
        if(committing||reading||!loaded||conflict)return;
      committing=true;dialog.dataset.summaryBusy='true';generation++;close.disabled=true;save.disabled=remove.disabled=cancel.disabled=input.disabled=true;
      status.textContent='جاري حفظ الصورة…';
      try{
        const result=await window.MFCloud.setLessonSummaryImage({collection,id,expectedPath:path,...payload});
        path=result.summaryImagePath||'';input.value='';fileName.textContent='اختيار صورة';revoke();await load();
        if(retry.hidden)status.textContent=path?'تم حفظ الصورة.':'تمت إزالة الصورة.';
      }catch(error){
        status.textContent=error.message||'تعذر الحفظ. الصورة السابقة محفوظة.';
        // A conflicting replacement requires a fresh authoritative path.
        if(String(error.code||'').includes('aborted')){
          conflict={path:'',url:'',ready:false};await refreshConflict();
        }
      }finally{
        committing=false;delete dialog.dataset.summaryBusy;close.disabled=false;input.disabled=!loaded||!!conflict;cancel.disabled=false;remove.disabled=!loaded||!!conflict||!path;save.disabled=!loaded||!!conflict||!input.files.length;
      }
    }
    async function refreshConflict(){
      if(!conflict)return;
      const state=conflict,request=++generation;state.ready=false;review.hidden=false;review.disabled=true;
      retry.hidden=true;status.textContent='جاري تحميل الصورة الحالية للمراجعة…';
      try{
        const current=await window.MFCloud.getLessonSummaryImage({collection,id,staffPreview:true});
        if(closed||conflict!==state||request!==generation)return;
        state.path=current.summaryImagePath||'';state.url=current.url||'';
        if(state.path&&!state.url)throw Error('الصورة الحالية غير متاحة للمراجعة. أعد المحاولة أو ألغِ الاختيار.');
        showImage(state.url);
        status.textContent=state.url?'الصورة الحالية على الخادم تغيّرت. راجعها قبل تأكيد الاستبدال.':'الصورة الحالية أُزيلت. راجع التغيير قبل التأكيد.';
        if(!state.url){state.ready=true;review.disabled=false;}
      }catch(error){
        if(closed||conflict!==state||request!==generation)return;
        status.textContent=error.message||'تعذر تحميل الصورة الحالية للمراجعة.';retry.hidden=false;
      }
    }
    function upload(){
      const file=input.files[0];if(!file||committing||reading||conflict)return;
      reading=true;dialog.dataset.summaryBusy='true';reader=new FileReader();save.disabled=input.disabled=remove.disabled=true;status.textContent='جاري قراءة الصورة…';
      const finishReading=()=>{reading=false;delete dialog.dataset.summaryBusy;input.disabled=!loaded;remove.disabled=!loaded||!path;};
      reader.onprogress=e=>{if(e.lengthComputable)status.textContent='قراءة الصورة '+Math.round(e.loaded/e.total*100)+'%';};
      reader.onerror=()=>{finishReading();status.textContent='تعذرت قراءة الصورة. حاول مرة أخرى.';save.disabled=false;};
      reader.onabort=()=>{finishReading();status.textContent='تم الإلغاء.';save.disabled=!input.files.length;};
      reader.onload=()=>{finishReading();commit({contentType:file.type,base64:String(reader.result).split(',')[1]});};
      reader.readAsDataURL(file);
    }
    async function load(){
      const request=++generation;retry.hidden=true;status.textContent='جاري التحميل…';
      try{
        const result=manage?await window.MFCloud.getLessonSummaryImage({collection,id,staffPreview:true}):
          await window.MFCloud.getStudentLessonSummaryImage(trigger.dataset.studentCode,collection,id);
        if(closed||request!==generation)return;
        path=result.summaryImagePath||'';savedUrl=result.url||'';loaded=true;showImage(savedUrl);
        status.textContent=result.url?'جاري عرض الصورة…':result.missing?'ملف الصورة غير موجود. تقدر ترفعه تاني أو تزيله.':manage?'لم تُضف صورة بعد.':'الصورة غير متاحة الآن.';
        if(!result.url&&!manage)retry.hidden=false;
        if(manage){input.disabled=false;remove.disabled=!path;save.disabled=!input.files.length;}
      }catch(error){
        if(closed||request!==generation)return;
        status.textContent=error.message||'تعذر تحميل الصورة.';retry.hidden=false;
        if(manage&&!loaded)input.disabled=true;
      }
    }
    dialog.addEventListener('keydown',event=>{
      if(event.target===viewport&&['+','=', '-','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)){
        event.preventDefault();if(event.key==='+'||event.key==='=')zoom(50);else if(event.key==='-')zoom(-50);
        else viewport.scrollBy(event.key==='ArrowLeft'?-60:event.key==='ArrowRight'?60:0,event.key==='ArrowUp'?-60:event.key==='ArrowDown'?60:0);
      }
      if(event.key==='Escape'){
        event.preventDefault();
        if(document.fullscreenElement===dialog){document.exitFullscreen?.().catch(()=>{});return;}
        if(!dialog.classList.contains('summary-expanded')){requestClose();return;}
      event.preventDefault();dialog.classList.remove('summary-expanded');full.textContent='ملء الشاشة';
    }});
    showImage('');dialog.showModal();close.focus();load();
  }
  document.addEventListener('click',event=>{
    const trigger=event.target.closest('[data-summary-collection][data-summary-id]');
    if(trigger){event.preventDefault();open(trigger,trigger.hasAttribute('data-summary-manage'));}
  });
  window.TMLessonSummaryViewerReady=true;
  window.addEventListener('beforeunload',event=>{
    if(editor&&active&&(active.querySelector('input[type=file]')?.files.length||active.hasAttribute('data-summary-busy'))){
      event.preventDefault();event.returnValue='';
    }
  });
})();
