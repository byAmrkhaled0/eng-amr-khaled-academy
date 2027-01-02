'use strict';
const { createHash } = require('node:crypto');

const normalizeSearch = value => String(value || '').normalize('NFKD')
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').toLowerCase().trim();

// Rank and totals are calculated before searching or paging.
function motivationRankingPage(rows, { search = '', offset = 0, limit = 25 } = {}) {
  const needle = normalizeSearch(search);
  const filtered = needle ? rows.filter(row =>
    [row.name, row.studentName, row.studentCode, row.group].some(value => normalizeSearch(value).includes(needle))) : rows;
  const start = Math.max(0, Math.min(filtered.length, Math.floor(Number(offset) || 0)));
  const size = Math.max(1, Math.min(50, Math.floor(Number(limit) || 25)));
  const scored = rows.filter(row => row.level !== 'بيانات غير كافية' && Number.isFinite(row.score));
  const summary = {
    total: rows.length,
    improved: rows.filter(row => Number(row.scoreDelta) > 0).length,
    followUp: scored.filter(row => row.score < 60).length,
    average: scored.length ? Math.round(scored.reduce((sum, row) => sum + row.score, 0) / scored.length) : null
  };
  const page = filtered.slice(start, start + size).map(row => ({
    studentCode: row.studentCode || '', studentName: row.studentName || row.name || '',
    grade: row.grade || '', group: row.group || '', level: row.level || '', rank: row.rank ?? null,
    score: row.score ?? null, scoreDelta: row.scoreDelta ?? null, motivationBonus: row.motivationBonus ?? null,
    attendancePct: row.attendancePct ?? null, gradePct: row.gradePct ?? null,
    homeworkPct: row.homeworkPct ?? null, homeworkGradePct: row.homeworkGradePct ?? null,
    recitationPct: row.recitationPct ?? null, penaltyTotal: row.penaltyTotal ?? null,
    achievements: row.achievements || []
  }));
  const revision = createHash('sha256').update(JSON.stringify(rows.map(row => [
    row.studentCode, row.name, row.studentName, row.grade, row.group, row.level, row.rank,
    row.score, row.scoreDelta, row.motivationBonus, row.attendancePct, row.gradePct,
    row.homeworkPct, row.homeworkGradePct, row.recitationPct, row.penaltyTotal, row.achievements
  ]))).digest('hex').slice(0, 24);
  return { rows: page, summary, matched: filtered.length, revision, nextOffset: start + size < filtered.length ? start + size : null };
}

module.exports = { motivationRankingPage, normalizeSearch };
