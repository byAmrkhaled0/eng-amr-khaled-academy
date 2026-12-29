'use strict';
const { hasLockedPayment } = require('./lib/course-pricing');

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.round((number + Number.EPSILON) * 100) / 100;
}

function paymentStatus(expectedAmount, paidAmount) {
  const expected = money(expectedAmount);
  const paid = money(paidAmount);
  if (paid <= 0) return 'unpaid';
  if (expected > 0 && paid < expected) return 'partial';
  return 'paid';
}

function paymentTotals(current, paidDelta, expectedAmount) {
  const expected = money(expectedAmount ?? current?.expectedAmount);
  const paid = money(money(current?.paidAmount) + Number(paidDelta || 0));
  return {
    expectedAmount: expected,
    paidAmount: paid,
    remainingAmount: money(Math.max(0, expected - paid)),
    status: paymentStatus(expected, paid)
  };
}

function paymentPeriodStatus(rows, academicYear, month) {
  const current = (rows || []).filter(row => row.academicYear === academicYear && row.month === month);
  return aggregatePaymentState(current).status;
}

// Preserve recorded financial history, including explicit historical exemptions.
function resolveExpectedAmount(summary, configuredPrice) {
  if (hasLockedPayment(summary)) return money(summary.expectedAmount);
  return configuredPrice === undefined ? money(summary?.expectedAmount) : money(configuredPrice);
}

function explicitPaymentStatus(summary) {
  const status=String(summary?.status||'').trim().toLowerCase();
  if(['exempt','exempted','waived'].includes(status)||summary?.exempt===true||summary?.isExempt===true)return 'exempt';
  if(status==='free')return 'free';
  return ['paid','partial','unpaid'].includes(status)?status:null;
}

function reviewPaymentState(reason) {
  return {status:'review',reason,expectedAmount:null,paidAmount:null,remainingAmount:null};
}

function resolvePaymentState(summary, configuredPrice) {
  const expectedAmount=resolveExpectedAmount(summary,configuredPrice),paidAmount=money(summary?.paidAmount);
  const explicit=explicitPaymentStatus(summary);
  const storedRemaining=summary?.remainingAmount;
  const hasRemaining=storedRemaining!==undefined&&storedRemaining!==null&&storedRemaining!=='';
  const exempt=explicit==='exempt'||explicit==='free';
  const recordedAmounts=['expectedAmount','paidAmount','remainingAmount'].filter(k=>summary?.[k]!==undefined&&summary?.[k]!==null&&summary?.[k]!=='');
  if(recordedAmounts.some(k=>!Number.isFinite(Number(summary[k]))||Number(summary[k])<0))
    return reviewPaymentState('invalid-balance');
  // An unlocked zero placeholder may use the configured price. A locked
  // ledger must agree with its own recorded amounts before collection.
  if(hasLockedPayment(summary)&&hasRemaining&&
    money(storedRemaining)!==(exempt?0:money(Math.max(0,expectedAmount-paidAmount))))
    return reviewPaymentState('inconsistent-balance');
  if(hasLockedPayment(summary)&&paidAmount>expectedAmount&&!exempt)
    return reviewPaymentState('inconsistent-balance');
  // Explicit exemptions and settled records must never become collectible.
  const status=explicit==='exempt'||explicit==='free'||explicit==='paid'?explicit:
    explicit==='partial'&&paidAmount===0?'partial':paymentStatus(expectedAmount,paidAmount);
  const recordedRemaining=summary?.remainingAmount;
  const validRemaining=recordedRemaining!==undefined&&recordedRemaining!==null&&
    recordedRemaining!==''&&Number.isFinite(Number(recordedRemaining))&&Number(recordedRemaining)>=0;
  const remainingAmount=(status==='exempt'||status==='free')?0:
    hasLockedPayment(summary)&&validRemaining?money(recordedRemaining):money(Math.max(0,expectedAmount-paidAmount));
  return {expectedAmount,paidAmount,remainingAmount,status};
}

// Preserve ledger flags before combining rows. An unlocked zero placeholder
// must not multiply the configured price when a period has several records.
function aggregatePaymentState(rows, configuredPrice) {
  const list=Array.isArray(rows)?rows.filter(Boolean):[];
  if(!list.length)return resolvePaymentState(null,configuredPrice);
  const locked=list.filter(hasLockedPayment);
  if(!locked.length)return resolvePaymentState(list[0],configuredPrice);
  if(locked.length===1)return resolvePaymentState(locked[0],configuredPrice);
  return combinePaymentStates(locked.map(row=>resolvePaymentState(row,configuredPrice)));
}

function combinePaymentStates(states) {
  const problem=states.find(s=>s.status==='review');
  if(problem)return problem;
  if(!states.length)return resolvePaymentState(null,undefined);
  const expectedAmount=money(states.reduce((n,s)=>n+s.expectedAmount,0));
  const paidAmount=money(states.reduce((n,s)=>n+s.paidAmount,0));
  const remainingAmount=money(states.reduce((n,s)=>n+s.remainingAmount,0));
  const status=states.every(s=>s.status==='exempt')?'exempt':
    states.every(s=>['exempt','free'].includes(s.status))?'free':
    states.every(s=>['exempt','free','paid'].includes(s.status))?'paid':
    paymentStatus(expectedAmount,paidAmount);
  return {expectedAmount,paidAmount,remainingAmount,status};
}

function canCollectPayment(state) {
  return (state.status==='unpaid'||state.status==='partial'&&state.paidAmount>0)&&
    state.expectedAmount>state.paidAmount&&state.remainingAmount>0;
}

function resolvePricedPaymentState(summary,price) {
  const state=resolvePaymentState(summary,price?.amount);
  if(price?.state==='free'&&!hasLockedPayment(summary))state.status='free';
  return state;
}

module.exports = { money, paymentStatus, paymentTotals, paymentPeriodStatus, resolveExpectedAmount, reviewPaymentState,
  explicitPaymentStatus,resolvePaymentState,resolvePricedPaymentState,aggregatePaymentState,combinePaymentStates,canCollectPayment };
