/* Host theme: OmniTool sends its theme colours into the Wiki tab with postMessage
   {type:"omnitool-theme", theme:"<name>", vars:{"--bg":"#...", ...}} on every page load and theme
   change. The wiki's colours are CSS variables, so setting them on :root restyles the page; the
   last theme is kept in localStorage so the next page starts in it instead of flashing the
   default. Opened in a plain browser, nothing arrives and the built-in light/dark colours stay. */
(function(){
var KEY="omnitool-wiki-theme";
function apply(t){
  if(!t||typeof t!=="object"||!t.vars)return;
  var st=document.documentElement.style;
  for(var k in t.vars){if(/^--[a-z0-9-]+$/i.test(k)&&typeof t.vars[k]==="string")st.setProperty(k,t.vars[k])}
  if(t.theme)document.documentElement.setAttribute("data-host-theme",String(t.theme));
}
try{apply(JSON.parse(localStorage.getItem(KEY)||"null"))}catch(e){}
window.addEventListener("message",function(e){
  if(e.source!==window.parent||!e.data||e.data.type!=="omnitool-theme")return;
  apply(e.data);
  try{localStorage.setItem(KEY,JSON.stringify({theme:e.data.theme,vars:e.data.vars}))}catch(x){}
});
if(window.parent!==window){try{window.parent.postMessage({type:"omnitool-wiki-ready"},"*")}catch(e){}}
})();
(function(){
var root=window.WIKI_ROOT||"./";
var q=document.getElementById("q"),box=document.getElementById("results");
var sel=-1,loading=false,queue=[];
function ensure(cb){
  if(window.WIKI_INDEX){cb();return}
  queue.push(cb);
  if(loading)return;loading=true;
  var s=document.createElement("script");s.charset="utf-8";s.src=root+"search-index.js";
  s.onload=function(){var f=queue.slice();queue=[];f.forEach(function(x){x()})};
  s.onerror=function(){box.hidden=false;box.innerHTML='<div class="none">Search index not found (search-index.js).</div>'};
  document.head.appendChild(s);
}
function esc(s){return s.replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
function hi(text,terms){
  var out=esc(text);
  terms.forEach(function(t){if(!t)return;var re=new RegExp("("+t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+")","ig");out=out.replace(re,"<mark>$1</mark>")});
  return out;
}
function search(str){
  var terms=str.toLowerCase().split(/\s+/).filter(Boolean);
  if(!terms.length)return[];
  var res=[];
  window.WIKI_INDEX.forEach(function(e){
    if(!e._t){e._t=e.t.toLowerCase();e._c=e.c.toLowerCase();e._x=(e.x||"").toLowerCase();
      e._h=(e.h||[]).map(function(h){return h[0].toLowerCase()})}
    var score=0,ok=true,hh=-1,pos=-1;
    for(var k=0;k<terms.length;k++){
      var t=terms[k],hit=false;
      if(e._t.indexOf(t)>=0){score+=30+(e._t.indexOf(t)==0?10:0);hit=true}
      var hi_=-1;for(var m=0;m<e._h.length;m++){if(e._h[m].indexOf(t)>=0){hi_=m;break}}
      if(hi_>=0){score+=12;hit=true;if(hh<0)hh=hi_}
      var p=e._x.indexOf(t);if(p>=0){score+=3;hit=true;if(pos<0)pos=p}
      if(e._c.indexOf(t)>=0){score+=1;hit=true}
      if(!hit){ok=false;break}
    }
    if(!ok)return;
    if(e._t.indexOf(terms.join(" "))>=0)score+=40;
    res.push({e:e,s:score,h:hh,p:pos});
  });
  res.sort(function(a,b){return b.s-a.s||a.e.t.localeCompare(b.e.t)});
  return res.slice(0,15).map(function(r){r.terms=terms;return r});
}
function show(){
  var str=q.value.trim();
  if(!str){box.hidden=true;box.innerHTML="";return}
  ensure(function(){
    var rs=search(str);sel=rs.length?0:-1;
    if(!rs.length){box.innerHTML='<div class="none">No page matches "'+esc(str)+'".</div>';box.hidden=false;return}
    box.innerHTML=rs.map(function(r,i){
      var e=r.e,href=root+e.u,sub="";
      if(r.h>=0&&e.h[r.h]){href+="#"+e.h[r.h][1];sub="&sect; "+hi(e.h[r.h][0],r.terms)}
      else if(r.p>=0){var from=Math.max(0,r.p-40);sub=(from?"...":"")+hi((e.x||"").substr(from,120),r.terms)}
      else sub=hi((e.x||"").substr(0,120),r.terms);
      return '<a href="'+href.replace(/"/g,"%22")+'" class="'+(i==sel?"sel":"")+'"><b>'+hi(e.t,r.terms)+'</b><i>'+esc(e.c)+'</i><span>'+sub+'</span></a>';
    }).join("");
    box.hidden=false;
  });
}
function move(d){
  var as=box.querySelectorAll("a");if(!as.length)return;
  if(as[sel])as[sel].classList.remove("sel");
  sel=(sel+d+as.length)%as.length;as[sel].classList.add("sel");as[sel].scrollIntoView({block:"nearest"});
}
if(q){
  q.addEventListener("input",show);
  q.addEventListener("focus",function(){if(q.value.trim())show();else ensure(function(){})});
  q.addEventListener("keydown",function(ev){
    if(ev.key==="ArrowDown"){ev.preventDefault();move(1)}
    else if(ev.key==="ArrowUp"){ev.preventDefault();move(-1)}
    else if(ev.key==="Enter"){var a=box.querySelectorAll("a")[sel];if(a){ev.preventDefault();location.href=a.href}}
    else if(ev.key==="Escape"){q.value="";box.hidden=true;q.blur()}
  });
  document.addEventListener("click",function(ev){if(!box.contains(ev.target)&&ev.target!==q)box.hidden=true});
  document.addEventListener("keydown",function(ev){
    if(ev.key==="/"&&!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)){ev.preventDefault();q.focus();q.select()}
  });
}
var t=document.getElementById("navtoggle");
if(t)t.addEventListener("click",function(){document.body.classList.toggle("navopen")});
var cur=document.querySelector(".side a.cur");
if(cur){var s=document.querySelector(".side");var r=cur.getBoundingClientRect();if(r.top>window.innerHeight-60||r.top<0)s.scrollTop=cur.offsetTop-120}
})();
