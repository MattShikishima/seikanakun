// random.js — 頁の書き換へを、乱数で選んで重ねる。run.py が round() を呼び、cases.js と同じやり方で比べる。
//   どの操作も (el, r, m): 見えてゐる木 live と、文書の外の木 twin に、同じ乱数 r でする。m は頁の持つてゐる元の字(テキストノードの順)。
//   名の頭: f = 書き換へ / a = 書き足し / s = 割る・印 / u = 印を外す / w・h = 包む・差し込む / c = 続けて足す / x = 外す / r = 戻す / e = 見えてゐる字を読んで、変へて書き直す / k = 一字づつの要素 / b = 段落ごと
const S=["付き合いたいと思っている。","きょうは会えなかったでしょう。","ずっと行っていなくて、お店でした。","言う","言ふ","きょう","けふ","ラジオを聞いていた。","キャノン","キヤノン","友達に会おうと思う。","作家になろうとすると大変だ。","かおりが言うには、大丈夫だそうだ。","ちょっと待ってください。","再生","停止","10件","11件","どうしようもない。","今日もいい天気ですね。","雨が降るように見えたので、帰りましょう。","買い物に行こうか。","そういうことだったのか。","匂いがする。","言うまでもない。","教えてくれるだろう。","使いたいが、使えない。","用いるもの","終わったら、寝よう。","思いがけない出来事だった。"];
if(new URLSearchParams(location.search).has('nohist'))for(const x of ["言ふ","けふ","キヤノン","言うまでもない。"])S.splice(S.indexOf(x),1);
const Q=new URLSearchParams(location.search);
S.push("れんしゅうが終わったら、付き合いたいです。","じゅうぶん使いたいです。","りょうりを作りましょうか。","そうでしょう。もっと使いたいです。","明日はきゅうじゅう円だろう。","じゅうじ","きょうも買いたい。");
if(Q.has('rich'))S.splice(0,99,...["一緒に行きましょう。","一緒に行きました。","きょうの天気","きょねんの天気","もっと使いましょう。","もっと使いました。","本を読むでしょう。","本を読むでしか。","じゅうじに帰る。","じゅんじゅんに帰る。","今日は友達に会おうと思う。", "お茶でも飲もうかと考えている。", "そういうことだったのか。", "明日は晴れるでしょう。", "もっと早く言えばよかった。", "この町に住んで十年になる。", "本を読むのが好きです。", "一緒に行こうと誘われた。", "どうしてそうなったのか分からない。", "新しい服を買いに行きます。", "ありがとうございます。", "雨が降っているようだ。", "彼は毎朝コーヒーを飲む。", "家に帰ったら連絡してください。", "ずっと前から知っていた。", "あなたと出会えてよかった。", "未来を変えるのは今日の一歩だ。", "心をこめて、おいしい料理を。", "私たちは地域とともに歩みます。", "暮らしにもっと笑顔を。", "町へ行くには時間がかかる。", "本を読んでから寝ました。", "空はどこまでも青かった。", "考え方を変えてみよう。", "彼女は何も言わなかった。", "道を歩いていると、猫がいた。", "手を洗ってから食べましょう。", "思い出は心の中にある。", "庭に小さい花が咲いた。", "古い家を直して住んでいる。"]);
if(Q.has('few'))S.length=10;
const PAD=Q.has("long")?"今日も学校で本を読んだ。".repeat(Math.round((+Q.get("long"))/12)):"";
const FR=["ょう","しゅう","ゅう","き","れん","じ","で","でし","。それは違うでしょう","たい","う","と言った。","でしょう。","きょう","付き合いたい。","、","という話だった。","ように","です。","っ","思っていた"];
function rng(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const sleep=(ms)=>ms<0?Promise.resolve():new Promise(r=>setTimeout(r,ms));
const tn=(el)=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),r=[];while(w.nextNode())r.push(w.currentNode);return r};
const pick=(r,a)=>a[Math.floor(r()*a.length)];
const cutr=(r,a)=>{const i=Math.floor(r()*a.length),j=i+1+Math.floor(r()*(a.length-i));return[a.slice(0,i),a.slice(i,j),a.slice(j)]};
const INL=['b','i','span','a','mark'];
const html=(r)=>{if(r()<.55){const a=pick(r,S),[x,y,z]=cutr(r,a),t=pick(r,INL),k=Math.floor(r()*5);
 return PADR(r)+[x+`<${t}>`+y+`</${t}>`+z,x+`<!----><${t}>`+y+`</${t}><!---->`+z,[...a].map(c=>'<span>'+c+'</span>').join(''),`<${t}>`+x+y+`</${t}>`+z+pick(r,S),x+`<${t}>`+y+`</${t}>`+z+'<br><b>'+pick(r,S)+'</b>'][k]}
 const a=pick(r,S),b=pick(r,S),k=Math.floor(r()*6);return[a,a+'<br>'+b,a+'<b>'+b+'</b>','<b>'+a+'</b>'+b,'<ruby>学校<rt>がっこう</rt></ruby>へ'+a,a+'<ruby>今日<rt>きょう</rt></ruby>'+b][k]};
const WORD=/友達|学校|今日|雨|店|本|町|明日|円/;
const DL=[-1,-1,0,1,2,5,15,60];
const PADR=(r)=>PAD&&r()<.5?PAD.slice(0,PAD.length-60+Math.floor(r()*120))+(r()<.5?'今日も学校で本を読んだ。'.slice(0,12):''):'';
const inl=(el)=>[...el.querySelectorAll('b,i,span,a,mark,u')];
// どの操作も (el, r, m) : r は両方の木で同じ乱数、m は頁の持つてゐる元の字(テキストノードの順)
const rset=(el,x)=>{const f=el.firstChild;if(f&&f===el.lastChild&&f.nodeType===3){f.nodeValue=x;return}el.textContent=x};
const OPS={
 k_type:async(el,r)=>{const x=[...pick(r,S)],d=pick(r,DL);if(!el.kk){el.replaceChildren();el.kk=1}const c=el.children;let k=0;while(k<c.length&&k<x.length&&c[k].v===x[k])k++;while(c.length>k){el.lastChild.remove();await sleep(d)}for(let i=k;i<x.length;i++){const s=document.createElement('span');s.textContent=x[i];s.v=x[i];el.append(s);await sleep(d)}},

 // 枠組み(React 等)が、番号で使ひ回すノードに自分の字を書く
 k_per:async(el,r)=>{const T=[...pick(r,S)],c=el.children;if(!el.kk){el.replaceChildren();el.kk=1}for(let i=0;i<T.length;i++){if(!c[i]){const s=document.createElement('span');s.textContent=T[i];s.v=T[i];el.append(s)}else if(c[i].v!==T[i]){c[i].v=T[i];rset(c[i],T[i])}}while(c.length>T.length)el.lastChild.remove()},
 k_jq:async(el,r)=>{const T=[...pick(r,S)],c=el.children;if(!el.kk){el.replaceChildren();el.kk=1}for(let i=0;i<T.length;i++){if(!c[i]){const s=document.createElement('span');s.textContent=T[i];s.v=T[i];el.append(s)}else if(c[i].v!==T[i]){c[i].v=T[i];c[i].textContent=T[i]}}while(c.length>T.length)el.lastChild.remove()},
 k_rep:async(el,r)=>{const T=[...pick(r,S)],c=el.children;if(!el.kk){el.replaceChildren();el.kk=1}for(let i=0;i<T.length;i++){const s=document.createElement('span');s.textContent=T[i];s.v=T[i];if(!c[i])el.append(s);else if(c[i].v!==T[i])c[i].replaceWith(s)}while(c.length>T.length)el.lastChild.remove()},
 k_clone:async(el,r)=>{if(!el.kk)return;for(const e of [...el.children])if(r()<.7){const n=e.cloneNode(true);n.v=e.v;e.replaceWith(n)}},
 k_put:async(el,r)=>{if(!el.kk)return;const n=el.children.length,a=Math.floor(r()*n),k=[...el.children].slice(a,a+1+Math.floor(r()*3)),y=el.children[a+k.length]||null;k.forEach(e=>e.remove());await sleep(pick(r,DL));k.forEach(e=>el.insertBefore(e,y))},
 k_grow:async(el,r)=>{const x=[...pick(r,S)],d=pick(r,DL);if(!el.kk){el.replaceChildren();el.kk=1}for(let n=1;n<=x.length;n++){const c=el.children;for(let i=0;i<n;i++){if(!c[i]){const s=document.createElement('span');s.textContent=x[i];s.v=x[i];el.append(s)}else if(c[i].v!==x[i]){c[i].v=x[i];rset(c[i],x[i])}}while(c.length>n)el.lastChild.remove();await sleep(d)}},
 k_det:async(el,r)=>{const p=el.parentNode,y=el.nextSibling;el.remove();await OPS.k_per(el,r);if(r()<.5)await sleep(5);p.insertBefore(el,y)},

 f_data:async(el,r,m)=>{const t=tn(el);if(t.length)pick(r,t).data=pick(r,S)},
 f_text:async(el,r)=>{el.textContent=pick(r,S)},
 f_html:async(el,r)=>{el.innerHTML=html(r)},
 f_grow:async(el,r)=>{const x=pick(r,S)+pick(r,S),d=pick(r,DL);el.textContent=x[0];const n=el.firstChild;for(let i=2;i<=x.length;i+=2){n.data=x.slice(0,i);await sleep(d)}n.data=x},
 f_growtext:async(el,r)=>{const x=pick(r,S)+pick(r,S),d=pick(r,DL);for(let i=1;i<=x.length;i+=3){el.textContent=x.slice(0,i);await sleep(d)}el.textContent=x},
 f_same:async(el,r,m)=>{const t=tn(el),i=Math.floor(r()*t.length);if(t.length)t[i].data=m[i]},
 f_flip:async(el,r,m)=>{const t=tn(el),i=Math.floor(r()*t.length),x=pick(r,S),d=pick(r,DL);if(!t.length)return;t[i].data=x;await sleep(d);t[i].data=m[i]},
 f_replw:async(el,r)=>{const t=tn(el);if(!t.length)return;const b=document.createElement('i');b.textContent=pick(r,S);pick(r,t).replaceWith(b)},
 f_replc:async(el,r)=>{const b=document.createElement('u');b.textContent=pick(r,S);el.replaceChildren(pick(r,S),b)},
 a_data:async(el,r)=>{const t=tn(el);if(t.length)t.at(-1).data+=pick(r,FR)},
 a_type:async(el,r)=>{const x=pick(r,S),d=pick(r,DL);if(!el.lastChild||el.lastChild.nodeType!==3)el.append('');const n=el.lastChild;for(const c of x){n.data+=c;await sleep(d)}},
 a_text:async(el,r)=>{el.textContent+=pick(r,FR)},
 a_typetext:async(el,r)=>{const x=pick(r,S),d=pick(r,DL);for(const c of x){el.textContent+=c;await sleep(d)}},
 a_html:async(el,r)=>{el.innerHTML+=r()<.5?pick(r,FR):'<b>'+pick(r,FR)+'</b>'},
 a_typehtml:async(el,r)=>{const x=pick(r,S),d=pick(r,DL);for(const c of x){el.innerHTML+=c;await sleep(d)}},
 a_append:async(el,r)=>{el.append(pick(r,FR))},
 a_stream:async(el,r)=>{const d=pick(r,DL);for(let i=0;i<4;i++){el.append(pick(r,FR));await sleep(d)}},
 a_adj:async(el,r)=>{el.insertAdjacentHTML('beforeend',r()<.5?pick(r,FR):'<b>'+pick(r,FR)+'</b>')},
 s_split:async(el,r)=>{const t=tn(el).filter(n=>n.data.length>1);if(t.length){const n=pick(r,t);n.splitText(1+Math.floor(r()*(n.data.length-1)))}},
 s_mark:async(el,r)=>{const t=tn(el).filter(n=>n.data.length>3);if(!t.length)return;const n=pick(r,t),i=1+Math.floor(r()*(n.data.length-3));const m=n.splitText(i);m.splitText(1);const e=document.createElement('mark');m.replaceWith(e);e.append(m)},
 s_unmark:async(el,r)=>{for(const e of el.querySelectorAll('mark'))e.replaceWith(...e.childNodes);el.normalize()},
 s_norm:async(el,r)=>{el.normalize()},
 s_rewrite:async(el,r)=>{el.innerHTML=el.innerHTML},
 s_retext:async(el,r)=>{el.textContent=el.textContent},
 s_clone:async(el,r)=>{const c=[...el.childNodes].map(n=>n.cloneNode(true));el.replaceChildren(...c)},
 s_order:async(el,r)=>{const t=tn(el);if(t.length>1)el.append(t[0])},
 s_detach:async(el,r)=>{const p=el.parentNode,x=el.nextSibling,d=pick(r,DL);el.remove();await sleep(d);const t=tn(el);if(r()<.5&&t.length)pick(r,t).data=pick(r,S);p.insertBefore(el,x)},
 r_short:async(el,r)=>{const t=tn(el).filter(n=>n.data.length>3);if(t.length){const n=pick(r,t);n.data=n.data.slice(0,-1)}},
 r_prep:async(el,r)=>{el.innerHTML='<b>新着</b>'+el.innerHTML},
 r_ins:async(el,r)=>{const t=tn(el).filter(n=>n.data.length>3);if(t.length)pick(r,t).insertData(1,pick(r,FR))},
 // 見えてゐる字を読んで、変へて書き直す。変へる所は、二つの木で同じ所になるやうに、綴りの変はらない語で決める
 e_word:async(el,r)=>{for(const n of tn(el)){const m=WORD.exec(n.data);if(m){n.data=n.data.replace(m[0],pick(r,['山','二人','★']));return}}},
 e_text:async(el,r)=>{el.textContent=pick(r,['★','注意: ','12'])+el.textContent},
 e_html:async(el,r)=>{el.innerHTML=el.innerHTML.replace(WORD,'<b>山</b>')},
 // 行内要素・テキストノードを外す
 x_rminl:async(el,r)=>{const t=inl(el);if(t.length)pick(r,t).remove()},
 x_rmtext:async(el,r,m)=>{const t=tn(el);if(t.length)pick(r,t).remove()},
 x_erase:async(el,r)=>{const d=pick(r,DL);for(let i=0;i<3&&el.lastChild;i++){el.lastChild.remove();await sleep(d)}},
 // 強調を外す(いろいろなやり方)
 u_text:async(el,r)=>{for(const e of inl(el))e.replaceWith(e.textContent)},
 u_textn:async(el,r)=>{for(const e of inl(el))e.replaceWith(document.createTextNode(e.textContent));el.normalize()},
 u_outer:async(el,r)=>{for(const e of inl(el))e.outerHTML=e.innerHTML},
 u_nodes:async(el,r)=>{for(const e of inl(el))e.replaceWith(...e.childNodes)},
 u_nodesn:async(el,r)=>{for(const e of inl(el))e.replaceWith(...e.childNodes);el.normalize()},
 // 包む
 w_wrap:async(el,r)=>{const w=document.createElement(pick(r,INL));w.append(...el.childNodes);el.append(w)},
 w_wrapadd:async(el,r)=>{const w=document.createElement(pick(r,INL));w.append(...el.childNodes);el.append(w,pick(r,FR))},
 // 行内要素を含む innerHTML、途中への挿入
 h_split:async(el,r)=>{el.innerHTML=html(r)},
 h_twice:async(el,r)=>{const a=html(r),b=html(r),d=pick(r,DL);el.innerHTML=a;await sleep(d);el.innerHTML=b;await sleep(d);if(r()<.5)el.innerHTML=a},
 h_ins:async(el,r)=>{const b=document.createElement(pick(r,INL)),k=Math.floor(r()*(el.children.length+1));b.textContent=pick(r,FR);el.insertBefore(b,el.children[k]||null)},
 h_insblk:async(el,r)=>{const b=document.createElement(pick(r,INL));b.innerHTML=html(r);el.append(b)},
 // 一字づつ
 c_append:async(el,r)=>{const x=pick(r,S),d=pick(r,DL);for(const c of x){el.append(c);await sleep(d)}},
 c_span:async(el,r)=>{const x=pick(r,S),d=pick(r,DL);for(const c of x){const s=document.createElement('span');s.textContent=c;el.append(s);await sleep(d)}},
 c_two:async(el,r)=>{const [x,y,z]=cutr(r,pick(r,S)),d=pick(r,DL);for(const c of [x,y,z]){el.append(c);await sleep(d)}},
 c_mix:async(el,r)=>{const [x,y,z]=cutr(r,pick(r,S)),d=pick(r,DL),b=document.createElement('b');b.textContent=y;el.append(x);await sleep(d);el.append(b);await sleep(d);el.append(z)},
 // 返事を待つ間に書き換へる・戻す
 r_flip:async(el,r,m)=>{const t=tn(el);if(!t.length)return;const k=Math.floor(r()*t.length),n=t[k],a=m[k],b=pick(r,S),d=pick(r,DL);n.data=b;await sleep(d);n.data=a;await sleep(d);if(r()<.5)n.data=pick(r,S)},
 r_all:async(el,r,m)=>{const t=tn(el),d=pick(r,DL),a=m.map((x)=>pick(r,S));if(t.length!==m.length)return;t.forEach((n,i)=>n.data=a[i]);await sleep(d);t.forEach((n,i)=>n.data=m[i])},
 r_empty:async(el,r,m)=>{const t=tn(el),d=pick(r,DL),x=pick(r,S);for(const n of t)n.data='';await sleep(d);if(t.length)t[0].data=x},
 r_one:async(el,r,m)=>{const t=tn(el),d=pick(r,DL);if(!t.length)return;const k=Math.floor(r()*t.length);t[k].data='';await sleep(d);if(r()<.5)t[k].data=m[k]},
};
// 二つの塊にまたがるもの
const OPS2={
 b_movein:async(p,r)=>{const c=[...p.children],t=inl(p).filter(e=>!inl(e).length);if(t.length)pick(r,c).append(pick(r,t))},
 b_reup:async(p,r)=>{const h=[...p.children].map(()=>html(r));[...p.children].forEach((e,i)=>e.innerHTML=h[i])},
 b_move:async(p,r)=>{const c=[...p.children];p.insertBefore(pick(r,c),pick(r,c))},
 b_sortnodes:async(p,r)=>{const c=[...p.children];const k=c.map(()=>r());c.map((e,i)=>[k[i],e]).sort((a,b)=>a[0]-b[0]).forEach(([,e])=>p.append(e))},
 b_swaptext:async(p,r)=>{const c=[...p.children],a=pick(r,c),b=pick(r,c),x=a.textContent;a.textContent=b.textContent;b.textContent=x},
 b_swapdata:async(p,r)=>{const c=[...p.children].filter(e=>e.childNodes.length===1&&e.firstChild.nodeType===3);if(c.length<2)return;const a=pick(r,c).firstChild,b=pick(r,c).firstChild,x=a.data;a.data=b.data;b.data=x},
 b_reuse:async(p,r)=>{for(const e of p.children){const x=pick(r,S);if(e.childNodes.length===1&&e.firstChild.nodeType===3)e.firstChild.data=x;else e.textContent=x}},
 b_rewrite:async(p,r)=>{p.innerHTML=p.innerHTML},
 b_rows:async(p,r)=>{p.innerHTML=[...p.children].map(()=>'<p>'+pick(r,S)+'</p>').join('')},
};
const live=document.getElementById('live'),twin=document.createElement('div');
let LOG=[],CFG={set:null,quiet:140};
const N=PAD?4:8;
function reset(i,x){for(const p of[live,twin]){let e=p.children[i];if(!e){e=document.createElement('p');p.append(e)}e.innerHTML=x;e.kk=0}LOG[i]=['reset '+x]}
function init(seed){const r=rng(seed);live.replaceChildren();twin.replaceChildren();LOG=[];for(let i=0;i<N;i++)reset(i,html(r))}
const texts=(p)=>[...p.children].map(e=>e.textContent);
let LOST=0,SN=0;const SENT=document.createElement('p');SENT.style.position='absolute';document.body.prepend(SENT);
async function quiet(on){if(on){const k=String(++SN);SENT.textContent='使いたい'+k;const t0=performance.now();while(SENT.textContent==='使いたい'+k&&performance.now()-t0<20000)await sleep(10);if(performance.now()-t0>=20000)LOST++;}let last=null,since=performance.now();const end=since+15000;for(;;){const x=texts(live).join('\n');const t=performance.now();if(x!==last){last=x;since=t}else if(t-since>CFG.quiet||t>end)return;await sleep(20)}}
async function round(seed,names,on){ // 1 回: いくつかの操作 → 静まるのを待つ → 今の姿
  const r=rng(seed),k=1+Math.floor(r()*4),jobs=[];
  for(let j=0;j<k;j++){
    const nm=pick(r,names),s=Math.floor(r()*1e9),d=pick(r,DL);
    if(OPS2[nm]){await Promise.all(jobs);const m=texts(twin);await Promise.all([OPS2[nm](live,rng(s)),OPS2[nm](twin,rng(s))]);for(let i=0;i<N;i++)LOG[i]=nm==='b_reuse'||nm==='b_rows'?[nm+' '+twin.children[i].textContent]:[...(LOG[i]||[]),nm]}
    else{const i=Math.floor(r()*N),L=live.children[i],T=twin.children[i];
      if(L.busy)continue;const a=tn(L),b=tn(T);
      if(a.length!==b.length&&!/^(k_.*|u_.*|w_.*|h_.*|c_.*|x_rminl|s_norm|s_unmark|f_text|f_html|f_grow|f_growtext|f_replc|a_text|a_typetext|a_append|a_stream|a_adj)$/.test(nm))continue;
      const m=b.map(n=>n.data);LOG[i].push(nm+':'+s);L.busy=true;
      const job=Promise.all([OPS[nm](L,rng(s),m),OPS[nm](T,rng(s),m)]).then(()=>{L.busy=false});jobs.push(job);if(/^(s_detach|k_det|k_put)/.test(nm)||r()<.5)await job}
    await sleep(d)}
  await Promise.all(jobs);await quiet(on);
  return {live:texts(live),twin:[...twin.children].map(e=>e.innerHTML),mod:texts(twin),log:LOG.map(l=>l.slice(-6)),lost:LOST,nodes:[...live.children].map(e=>tn(e).map(n=>n.data)),html:[...live.children].map(e=>e.innerHTML)};
}
