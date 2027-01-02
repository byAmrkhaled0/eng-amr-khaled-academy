'use strict';

// A missing/invalid value is never a free course. Legacy zeroes remain
// unconfirmed until an administrator explicitly selects the free option.
function parseCoursePrice(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const raw = String(value).trim()
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776))
    .replace(/٫/g, '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount <= 1000000 ? Math.round(amount * 100) / 100 : null;
}

function coursePriceEntries(map, course, same) {
  return Object.entries(map && typeof map === 'object' ? map : {})
    .filter(([key]) => same(key, course)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

function coursePriceSnapshot(prices, modes, course, same) {
  return { prices: coursePriceEntries(prices, course, same), modes: coursePriceEntries(modes, course, same) };
}

function resolveCoursePrice(prices, modes, course, same) {
  const entries = coursePriceEntries(prices, course, same);
  if (!entries.length) return { state: 'missing', amount: undefined };
  const values = entries.map(([, value]) => parseCoursePrice(value));
  if (values.some(value => value === null)) return { state: 'invalid', amount: undefined };
  if (new Set(values).size !== 1) return { state: 'conflict', amount: undefined };
  if (values[0] > 0) return { state: 'priced', amount: values[0] };
  const modeEntries = coursePriceEntries(modes, course, same);
  const free = modeEntries.length > 0 && modeEntries.every(([, value]) => value === 'free');
  return { state: free ? 'free' : 'unconfirmed-zero', amount: free ? 0 : undefined };
}

function hasLockedPayment(summary) {
  if (!summary) return false;
  // Corrupt or negative historical amounts require review as well.
  const recorded = value => value !== null && value !== undefined && value !== '' &&
    (!Number.isFinite(Number(value)) || Number(value) !== 0);
  return ['expectedAmount','paidAmount','remainingAmount','transactionCount','activeTransactionCount'].some(key => recorded(summary[key])) ||
    summary.locked === true || summary.financialLocked === true || summary.exempt === true || summary.isExempt === true ||
    ['paid','partial','exempt','exempted','waived','free'].includes(String(summary.status || '').trim().toLowerCase());
}

module.exports = { parseCoursePrice, coursePriceEntries, coursePriceSnapshot, resolveCoursePrice, hasLockedPayment };
