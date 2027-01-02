(function(){
  'use strict';
  document.addEventListener('focusin',event=>{
    const input=event.target;
    if(!input.matches('textarea[data-question-text],textarea[data-homework-text],#curriculumEditorForm textarea[name="content"]'))return;
    if(input.dataset.previewAttached)return;
    input.dataset.previewAttached='true';
    const details=document.createElement('details');details.className='admin-question-preview';
    const summary=document.createElement('summary');summary.textContent='معاينة السؤال للطالب';
    const body=document.createElement('div');body.className='homework-question-prompt';
    details.append(summary,body);input.insertAdjacentElement('afterend',details);
    function render(){
      if(!details.open||typeof homeworkPromptHtml!=='function')return;
      const card=input.closest('[data-exam-question],[data-homework-question]');
      const type=card?.querySelector('[data-question-type],[data-homework-type]')?.value;
      body.innerHTML=homeworkPromptHtml(input.value,type==='code');
      // Preview only public question fields. Never copy answer keys or model answers.
      if(card){
        const mark=card.querySelector('[data-question-mark],[data-homework-mark]')?.value;
        const caption=document.createElement('small');caption.textContent=({mcq:'اختيار من متعدد',truefalse:'صح أو غلط',fill:'أكمل',essay:'مقالي',text:'مقالي',code:'كتابة كود'})[type]||'سؤال';
        if(mark)caption.textContent+=' · '+mark+' درجة';body.prepend(caption);
        if(type==='mcq'||type==='truefalse'){
          const choices=[...card.querySelectorAll('[data-question-option],[data-homework-option]')].filter(el=>!el.disabled).map(el=>el.value);
          const list=document.createElement('ul');choices.forEach(value=>{const li=document.createElement('li');li.textContent=value||'اختيار فارغ';list.append(li);});body.append(list);
        }else{
          const hint=document.createElement('p');hint.className='section-desc';hint.textContent=type==='code'?'سيكتب الطالب إجابته في محرر الكود.':type==='fill'?'سيكتب الطالب الإجابة الناقصة.':'سيكتب الطالب إجابة نصية.';body.append(hint);
        }
      }
      if(typeof enhanceAssessmentCode==='function')enhanceAssessmentCode(body);
    }
    details.addEventListener('toggle',render);input.addEventListener('input',render);
    const card=input.closest('[data-exam-question],[data-homework-question]');
    card?.addEventListener('input',render);card?.addEventListener('change',render);
  });
})();
