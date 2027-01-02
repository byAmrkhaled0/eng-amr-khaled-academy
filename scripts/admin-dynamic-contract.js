'use strict';
// Names used by generated handlers and explicit global calls must survive
// staff runtime specialization. Other scripts may own names outside this set.
function dynamicReferences(source){
  const names=new Set();
  const patterns=[
    /\brenderActionAttrs\s*\(\s*['"]([A-Za-z_$][\w$]*)['"]/g,
    /\b(?:window|globalThis)\.([A-Za-z_$][\w$]*)\s*(?:\?\.)?\s*\(/g,
    /\b(?:window|globalThis)\s*\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\]/g,
    /\bon(?:click|submit|change|input|keydown)\s*=\s*["']\s*([A-Za-z_$][\w$]*)\s*\(/g
  ];
  for(const pattern of patterns)for(const match of source.matchAll(pattern))names.add(match[1]);
  return names;
}
function missingDynamicFunctions(source,declarations,retained){
  return [...dynamicReferences(source)].filter(name=>declarations.has(name)&&!retained.has(name)).sort();
}
module.exports={dynamicReferences,missingDynamicFunctions};
