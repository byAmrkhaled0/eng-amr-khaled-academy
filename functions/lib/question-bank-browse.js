'use strict';
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ').trim();
function matches(row, filters = {}) {
  const contains = (value, query) => !normalize(query) || normalize(value).includes(normalize(query));
  const archived = row.archived === true;
  if (filters.status === 'archived' ? !archived : archived) return false;
  if (filters.status && filters.status !== 'archived' && filters.status !== 'all' && row.status !== filters.status) return false;
  if (!contains(row.academicYear, filters.year) || !contains(row.group, filters.group) ||
      !contains([row.unitTitle, row.unitId, row.unit].join(' '), filters.unit)) return false;
  if (filters.type === 'pdf' && !row.filePath) return false;
  if (filters.type === 'written' && !row.content) return false;
  if (filters.questionType && normalize(row.questionType || row.type) !== normalize(filters.questionType)) return false;
  return contains([row.title,row.description,row.lectureTitle,row.grade,row.group,row.unitTitle,row.unitId,row.content,row.fileName,row.questionType,row.type].join(' '), filters.query);
}
module.exports = {normalize, matches};
