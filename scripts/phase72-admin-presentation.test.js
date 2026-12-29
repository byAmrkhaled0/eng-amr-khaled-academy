'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const postcss=require('postcss');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const login=read('teacher-login.html');
test('presentation styles have matching content revisions',()=>{
  for(const [name,version] of [['v674-admin.css','70.0.11'],['teacher-login-premium.css','71.0.0']]){
    const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'assets',name))).digest('hex').slice(0,12);
    assert.ok(login.includes('assets/'+name+'?v='+version+'&amp;rev='+hash) || login.includes('assets/'+name+'?v='+version+'&rev='+hash));
  }
});
test('admin styles remain deferred until the authorized admin style template',()=>{
  const styles=login.match(/<template id="adminStyles">([\s\S]*?)<\/template>/)[1];
  assert.ok(styles.includes('v674-admin.css'));
  assert.ok(!login.split('</head>')[0].includes('v674-admin.css'));
  assert.ok(login.split('</head>')[0].includes('teacher-login-premium.css'));
});
test('admin presentation remains scoped and supports both themes and narrow layouts',()=>{
  const full=read('assets/v674-admin.css'),marker=full.indexOf('/* Administration only. Loaded after');
  assert.ok(marker>0);
  const css=full.slice(marker),ast=postcss.parse(css);
  ast.walkRules(rule=>{
    for(const selector of rule.selectors) assert.match(selector,/^html(?:\[data-theme="dark"\])? \.admin-workspace-e/);
  });
  assert.match(css,/data-theme="dark"/);
  assert.match(css,/max-width:480px/);
  assert.match(css,/curriculum-admin-tabs/);
});
test('teacher form controls and security entry points remain present',()=>{
  for(const id of ['loginForm','adminEmail','adminPassword','adminPasswordReset','loginThemeToggle'])
    assert.ok(login.includes('id="'+id+'"'),id);
  assert.match(login,/autocomplete="current-password"/);
  assert.match(login,/name="robots" content="noindex, nofollow"/);
});

function contrast(a,b){
  const luminance=hex=>{
    const rgb=hex.match(/[0-9a-f]{2}/gi).map(x=>parseInt(x,16)/255)
      .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
    return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  };
  const x=luminance(a),y=luminance(b);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
function declaration(css,selector,property){
  let value;
  postcss.parse(css).walkRules(rule=>{
    if(rule.selectors.includes(selector))rule.walkDecls(property,d=>{value=d.value;});
  });
  assert.ok(value,selector+' '+property);
  return value;
}
test('active navigation text meets normal-text contrast on light and dark surfaces',()=>{
  const css=read('assets/v674-admin.css');
  const light=declaration(css,'html .admin-workspace-e','--pa-active-text');
  const dark=declaration(css,'html[data-theme="dark"] .admin-workspace-e','--pa-active-text');
  for(const [fg,bg] of [[light,'#e1f4f8'],[light,'#c3d8de'],[dark,'#15394a'],[dark,'#264959']])
    assert.ok(contrast(fg,bg)>=4.5,fg+' on '+bg);
});
test('teacher eyebrow and disabled button retain readable contrast',()=>{
  const css=read('assets/teacher-login-premium.css');
  const light=declaration(css,'.login-page .login-card > .login-eyebrow','color');
  const dark=declaration(css,'html[data-theme="dark"] .login-page .login-card > .login-eyebrow','color');
  const disabled=declaration(css,'.login-page .login-card button:disabled','background');
  for(const [fg,bg] of [[light,'#ffffff'],[dark,'#10243a'],['#ffffff',disabled]])
    assert.ok(contrast(fg,bg)>=4.5,fg+' on '+bg);
});
