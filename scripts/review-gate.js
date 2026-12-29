'use strict';
const {spawnSync}=require('node:child_process'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const tests=["scripts/homework-post-commit-v7007.test.js", "scripts/payment-dashboard-coalescing-v7007.test.js", "scripts/admin-listener-lifecycle-v7007.test.js", "scripts/phase54-payment-reminder.test.js", "scripts/assessment-copy-guard.test.js", "scripts/exam-answer-limits.test.js", "scripts/phase3b-workspace-ui.test.js", "scripts/phase3a-payment-ui.test.js", "scripts/phase3d-attendance-determinism.test.js", "scripts/site-media.test.js", "scripts/public-premium-regression.test.js", "scripts/phase5-submit-guard.test.js", "scripts/unified-student-profile-regression.test.js", "scripts/local-preview.security.test.js", "scripts/monthly-report-retry.test.js", "scripts/student-transfer-navigation.test.js"];
tests.push('scripts/principal-regression.test.js','scripts/assessment-code-editor.test.js','scripts/assistant-interaction.test.js','scripts/review.service-worker.test.js','scripts/public-shell-cache.test.js');
tests.push('scripts/assessment-scroll-v677.test.js','scripts/closure-assistant.test.js','scripts/closure-rendering.test.js','scripts/closure-pwa.test.js');
tests.push('scripts/admin-upgrade.test.js','scripts/admin-closure-ui.test.js','scripts/admin-closure-roster.test.js');
tests.push('scripts/final-admin-closure.test.js');
tests.push('scripts/targeted-final-admin.test.js');
tests.push('scripts/phase71-architecture.test.js','scripts/phase71-closure.test.js','scripts/teacher-login-encoding.test.js','scripts/phase72-admin-presentation.test.js','scripts/phase73-homework.test.js','scripts/phase73-assessments.test.js','scripts/phase73-editor-closure.test.js','scripts/phase74-lifecycle.test.js','scripts/phase76-lecture-summary.test.js','scripts/phase77-closure.test.js','scripts/phase5-bank.test.js','scripts/phase5-targeted-closure.test.js','scripts/phase6-student-navigation.test.js');
tests.push('scripts/student-refresh-lifecycle.test.js','scripts/homework-contract-closure.test.js','scripts/homework-file-retry.test.js');
tests.push('scripts/course-price-closure.test.js');
tests.push('scripts/payment-integrity.test.js','scripts/payment-period-integrity.test.js','scripts/payment-final-closure.test.js','scripts/payment-alias-conflict.test.js');
for(const args of [['--test',...tests],['scripts/build.js'],['scripts/verify-dist.js']]){const result=spawnSync(process.execPath,args,{cwd:root,env:process.env,stdio:'inherit'});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}
console.log('Local review gate passed. Run npm test and emulator/browser suites separately for full acceptance.');
