'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../assets/admin.js'),'utf8');
const body=source.slice(source.indexOf('function content(html){'),source.indexOf('function selectedGrade()'));
function fixture(section='students'){
 class Node{
  constructor(id=''){this.id=id;this.children=[];this.parent=null;this.isConnected=false;}
  attach(n){if(n.parent)n.parent.children=n.parent.children.filter(x=>x!==n);n.parent=this;this.children.push(n);n.connect(this.isConnected);}
  connect(value){this.isConnected=value;this.children.forEach(c=>c.connect(value));}
  contains(n){return this===n||this.children.some(c=>c.contains(n));}
  querySelector(q){const id=q.slice(1);for(const c of this.children){if(c.id===id)return c;const found=c.querySelector(q);if(found)return found;}return null;}
  closest(q){return q==='.admin-student-master-detail'&&this.className==='admin-student-master-detail'?this:this.parent?.closest(q)||null;}
  before(n){this.parent.attach(n);}
  append(...nodes){nodes.forEach(n=>this.attach(n));}
  focus(){doc.activeElement=this;}
 }
 const root=new Node('adminContent');root.connect(true);
 const layout=new Node();layout.className='admin-student-master-detail';root.attach(layout);
 const master=new Node('studentsTableBox'),profile=new Node('unifiedStudentProfile'),button=new Node('profile-button');
 layout.append(master,profile);profile.append(button);
 Object.defineProperty(root,'innerHTML',{set(html){this.children.forEach(c=>{c.parent=null;c.connect(false);});this.children=[];if(html.includes('students-marker'))this.attach(new Node('studentsTableBox'));}});
 const doc={activeElement:button,getElementById:id=>id==='adminContent'?root:root.querySelector('#'+id),createElement:()=>new Node()};
 const context={document:doc,currentSection:section,hydrateIcons(){},window:{}};
 vm.runInNewContext(body,context);
 return {root,profile,button,doc,context};
}
test('student roster refresh retains the same loading profile and focus',()=>{
 const f=fixture();f.context.content('students-marker');
 assert.equal(f.root.querySelector('#unifiedStudentProfile'),f.profile);
 assert.equal(f.profile.isConnected,true);assert.equal(f.doc.activeElement,f.button);
});
test('navigation to another section does not retain a student profile',()=>{
 const f=fixture('overview');f.context.content('overview');
 assert.equal(f.root.querySelector('#unifiedStudentProfile'),null);assert.equal(f.profile.isConnected,false);
});
