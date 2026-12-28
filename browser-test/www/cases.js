// cases.js — 頁が自分で字を書き換へる場面を、一つづつ作る。run.py が一つづつ新しいタブで動かす。
//   名: { h: 初めの HTML, f: async (z) => 頁のすること }。同じことを、見えてゐる木 z と、文書の外の木 twin(拡張機能が触らない)の両方にする。
//   待つた後、z の字が「twin の HTML を新しい頁で変換した字」と同じか、拡張機能を切つた時に「twin の字」に戻るかを見る。
//   前半は、語が印やリンクで割れる・後から足す・印を外すなど、後半(rx6 から)は、一字づつの要素を使ふ頁。
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const tn=(el)=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),r=[];while(w.nextNode())r.push(w.currentNode);return r};
const q=(z,s)=>z.querySelector(s||'#t');
// 検索の強調。続いた一つのノードの中だけを見る(mark.js と同じ)
function markw(p,w){let c=0;for(const n of tn(p)){const i=n.data.indexOf(w);if(i<0)continue;const m=n.splitText(i);m.splitText(w.length);const e=document.createElement('mark');m.replaceWith(e);e.append(m);c++}return c}
const un={
 text(p){for(const e of p.querySelectorAll('mark'))e.replaceWith(e.textContent)},
 textnode(p){for(const e of p.querySelectorAll('mark'))e.parentNode.replaceChild(document.createTextNode(e.textContent),e);p.normalize()},
 textnn(p){for(const e of p.querySelectorAll('mark'))e.parentNode.replaceChild(document.createTextNode(e.textContent),e)},
 outer(p){for(const e of p.querySelectorAll('mark'))e.outerHTML=e.innerHTML},
 nodes(p){for(const e of p.querySelectorAll('mark'))e.replaceWith(...e.childNodes)},
 nodesn(p){for(const e of p.querySelectorAll('mark'))e.replaceWith(...e.childNodes);p.normalize()},
};
const Y='<p id="t">明日は一緒に行くでしょう。</p><p>もっと使いたいです。</p>', L='<p id="t">きょうは使いたいです。</p>';
const M='<p id="t">明日は一緒に行くで<mark>しょう</mark>。</p><p id="u">もっと使いたいです。<b>新着</b></p>';
const long=(x)=>'今日も学校で本を読んだ。'.repeat(450)+x;
const LE='<p id="t"><span>き</span><span>ょ</span><span>う</span><span>は</span>使いたいです。</p>';
const RE='<p id="t">雨が降るでしょう。今日も街はどうなるだろう。</p>', REM='<p id="t">雨が降るで<b>しょう</b>。<i>今日も</i>街はどうなる<b>だろ</b>う。</p>';
const OWN=[['今日は行こう','今日は行かない'],['そこへ行こうよ','そこへ行かない？'],['ありがとう。では','ありがたい。では'],['もう少し待とう','もう少し待たない？'],['雨が降るだろう','雨が降る日に傘をもらう'],['おっかさんはどこ？','おつかまりなさい'],['名前を書こう','名前を書かない']];
const E=(t,x)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;return e};
const rby=(b,r)=>{const e=E('ruby');e.append(b,E('rt',r));return e};
const per=(s)=>[...s].map(c=>'<span>'+c+'</span>').join('');
// React の setTextContent と同じ
const rset=(el,x)=>{const f=el.firstChild;if(f&&f===el.lastChild&&f.nodeType===3){f.nodeValue=x;return}el.textContent=x};
const rper=(p,s)=>{const c=[...s];for(let i=0;i<c.length;i++){if(p.children[i]){if(p.children[i].dataset.v!==c[i])rset(p.children[i],c[i])}else p.append(E('span',c[i]));p.children[i].dataset.v=c[i]}while(p.children.length>c.length)p.lastChild.remove()};
const C={
 // T1/T2 初めから しょう に印のある頁(検索結果)で、印を外す
 un_text:{h:M,f:async(z)=>{un.text(q(z))}},
 un_textnode:{h:M,f:async(z)=>{un.textnode(q(z))}},
 un_textnn:{h:M,f:async(z)=>{un.textnn(q(z))}},
 un_outer:{h:M,f:async(z)=>{un.outer(q(z))}},
 un_nodes:{h:M,f:async(z)=>{un.nodes(q(z))}},
 un_nodesn:{h:M,f:async(z)=>{un.nodesn(q(z))}},
 un_outer_app:{h:M,f:async(z)=>{un.outer(q(z));await sleep(300);q(z).append('楽しみだ。')}},
 // T3 ほかの段落の控へ
 other_nodes:{h:M,f:async(z)=>{q(z,'#u b').remove();await sleep(300);un.nodes(q(z))}},
 other_nodesn:{h:M,f:async(z)=>{q(z,'#u b').remove();await sleep(300);un.nodesn(q(z))}},
 other_text:{h:M,f:async(z)=>{q(z,'#u b').remove();await sleep(300);un.text(q(z))}},
 // T4 長い塊
 longhtml:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML=long('そのき<b>ょう</b>は晴れだ。明日は行く<b>でしょ</b>う。もう帰<i>ろう</i>と思う。')}},
 shorthtml:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML='そのき<b>ょう</b>は晴れだ。明日は行く<b>でしょ</b>う。もう帰<i>ろう</i>と思う。'}},
 longapp:{h:'<p id="t">'+long('')+'</p>',f:async(z)=>{await sleep(300);const b=document.createElement('b');b.textContent='ょう';q(z).append('そのき',b,'は晴れだ。')}},
 // T5 註(comment)をはさむ
 comment:{h:'<p id="t"></p><p id="u"></p><p id="v"></p>',f:async(z)=>{q(z).innerHTML='そのき<!----><b>ょう</b><!---->は晴れだ。';q(z,'#u').innerHTML='友達に会<!----><b>おう</b><!---->と思う。';q(z,'#v').innerHTML='<b>でしょ</b><!---->う'}},
 // T7 切れた語のある段落で、ほかの語を強調
 mark2:{h:'<p id="t">明日ではなくき<b>ょう</b>は晴れだ。</p>',f:async(z)=>{await sleep(300);markw(q(z),'明日')}},
 mark2b:{h:Y,f:async(z)=>{markw(q(z),'しょう');await sleep(500);markw(q(z),'明日')}},
 // T8 長さの変はる語のある段落で強調して外す
 mark3:{h:L,f:async(z)=>{markw(q(z),'です');await sleep(500);}},
 mark3u:{h:L,f:async(z)=>{markw(q(z),'です');await sleep(500);un.nodesn(z)}},
 // T9 切れた語の片方を外す
 rmfirst:{h:'<p id="t"><b>き</b>ょう</p>',f:async(z)=>{await sleep(300);q(z,'b').remove()}},
 rmfirst2:{h:'<p id="t"><b>き</b>ょうは晴れだ。</p>',f:async(z)=>{await sleep(300);q(z,'b').remove()}},
 rmlast:{h:'<p id="t">き<b>ょう</b></p>',f:async(z)=>{await sleep(300);q(z,'b').remove()}},
 // T10 包む・移す
 wrap:{h:'<p id="t">もっと使いたいです。き<b>ょう</b></p>',f:async(z)=>{await sleep(300);const w=document.createElement('span');w.append(...q(z).childNodes);q(z).append(w,'楽しみだ。')}},
 wrapt:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{const p=q(z);p.append('き');p.append('ょう');await sleep(500);const w=document.createElement('span');w.append(...p.childNodes);p.append(w,'楽しみだ。')}},
 movep:{h:'<p id="t">もっと使いたいです。き<b>ょう</b></p><p id="u"></p>',f:async(z)=>{await sleep(300);q(z,'#u').append(q(z,'b'))}},
 // T11 切れ切れに来た字の後ろに textContent += / innerHTML +=
 stream:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{const p=q(z);p.append('き');p.append('ょう');await sleep(500);p.textContent+='楽しみだ。'}},
 streamh:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{const p=q(z);p.append('き');p.append('ょう');await sleep(500);p.innerHTML+='楽しみだ。'}},
 streamn:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{const p=q(z);p.append('き');p.append('ょう');await sleep(500);p.append('楽しみだ。');p.normalize()}},
 // でしょう・じゅうぶん のある段落で、ほかの語を強調する
 hl1:{h:'<p id="t">そうでしょう。もっと使いたいです。</p>',f:async(z)=>{markw(q(z),'です');}},
 hl1u:{h:'<p id="t">そうでしょう。もっと使いたいです。</p>',f:async(z)=>{markw(q(z),'です');await sleep(500);un.nodesn(z)}},
 hl2:{h:'<p id="t">じゅうぶん使いたいです。</p>',f:async(z)=>{markw(q(z),'です');}},
 hl2u:{h:'<p id="t">じゅうぶん使いたいです。</p>',f:async(z)=>{markw(q(z),'です');await sleep(500);un.nodesn(z)}},
 hl3:{h:'<p id="t">行きましょう。お茶でも飲もうかと思う。付き合いたいです。</p>',f:async(z)=>{markw(q(z),'です');}},
 hl4:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{markw(q(z),'です');}},
 // 伸びる語(けんくわ)と縮む語(でせう)の間に印を付けて、印ごと消す
 hl5:{h:'<p id="t">けんかをするでしょう。もっと使いたいです。</p>',f:async(z)=>{markw(q(z),'る');await sleep(500);q(z,'mark').remove()}},
 // E 頁全体の控へ
 body0:{h:'<p id="t">き<mark>ょう</mark>の予定</p><p id="u">もっと使いたいです。</p>',f:async(z)=>{un.nodes(q(z))}},
 body1:{h:'<p id="t">き<mark>ょう</mark>の予定</p><p id="u">もっと使いたいです。<b>新着</b></p>',f:async(z)=>{q(z,'#u b').remove();await sleep(300);un.nodes(q(z))}},
 body1n:{h:'<p id="t">き<mark>ょう</mark>の予定</p><p id="u">もっと使いたいです。<b>新着</b></p>',f:async(z)=>{q(z,'#u b').remove();await sleep(300);un.nodesn(q(z))}},
 body2:{h:'<p id="t">き<mark>ょう</mark>の予定</p><p id="u">もっと使いたいです。<br>大きい声で言う。</p>',f:async(z)=>{q(z,'#u br').nextSibling.remove();await sleep(300);un.nodes(q(z))}},
 // 印を外すのと、同じ塊のほかの変化が重なる
 un_two:{h:'<p id="t">明日は一緒に行くで<mark>しょう</mark>。<b>新着</b></p>',f:async(z)=>{q(z,'b').remove();await sleep(300);un.text(q(z))}},
 un_two0:{h:'<p id="t">明日は一緒に行くで<mark>しょう</mark>。<b>新着</b></p>',f:async(z)=>{q(z,'b').remove();un.text(q(z))}},
 un_e:{h:'<p id="t">れん<mark>しゅう</mark>が終わったら、付き合いたいです。</p>',f:async(z)=>{un.text(q(z))}},
 un_eo:{h:'<p id="t">れん<mark>しゅう</mark>が終わったら、付き合いたいです。</p>',f:async(z)=>{un.outer(q(z))}},
 un_e2:{h:'<p id="t">れん<mark>しゅう</mark>が終わったら、付き合いたいです。<b>新着</b></p>',f:async(z)=>{un.text(q(z));q(z,'b').remove()}},
 un_eapp:{h:'<p id="t">れん<mark>しゅう</mark>が終わる。</p>',f:async(z)=>{un.outer(q(z));await sleep(300);q(z).append('帰ろう。')}},
 // 一字づつ span
 span:{h:'<p id="t">'+[...'きょうは晴れ'].map(c=>'<span>'+c+'</span>').join('')+'</p>',f:async(z)=>{for(let i=0;i<4;i++){q(z).lastChild.remove();await sleep(60)}}},
 span1:{h:'<p id="t">'+[...'きょうは晴れ'].map(c=>'<span>'+c+'</span>').join('')+'</p>',f:async(z)=>{q(z).firstChild.remove();}},
 spanrot:{h:'<p id="t">'+[...'きょうは晴れ'].map(c=>'<span>'+c+'</span>').join('')+'</p>',f:async(z)=>{for(let i=0;i<9;i++){q(z).append(q(z).firstChild);await sleep(60)}}},
 longlost:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML=long('その<b>きょ</b>うは晴れだ。')}},
 longruby:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML=long('明日も<ruby>会<rt>あ</rt></ruby>おうと思う。れん<em>しゅう</em>が終わる。')}},
 brline:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML='<span>友達に会おうと</span><br><span>思う。れん</span><!-- --><span>しゅう</span>'}},
 // 印を外すのに moved text(DOM の部品)
 vue:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z),b=document.createElement('b');b.textContent='しゅう';p.append('れん','',b,'','が終わる。')}},
 stream2:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{const p=q(z);p.append('き');p.append('のう');await sleep(500);p.textContent+='楽しみだ。'}},
 ed1:{h:'<p id="t">明日はれん<b>しゅう</b>だ。</p>',f:async(z)=>{await sleep(300);q(z).firstChild.data=q(z).firstChild.data.replace('明日','あした')}},
 ed2:{h:'<p id="t">明日はれん<b>しゅう</b>だ。</p>',f:async(z)=>{await sleep(300);q(z).firstChild.insertData(0,'★')}},
 wrapk:{h:'<p id="t">明日はれん<b>しゅう</b>だ。</p>',f:async(z)=>{await sleep(300);markw(q(z),'明日')}},
 linkk:{h:'<p id="t">明日はれん<b>しゅう</b>だ。</p>',f:async(z)=>{await sleep(300);markw(q(z),'明日');await sleep(400);un.nodesn(q(z))}},
 // 頁が、見えてゐる字を読んで、変へて書き直す(node.data・textContent・innerHTML)。切つた時に だらう の残らないやうに、残つてゐる所の元の字を引き継ぐ
 re_word:{h:RE,f:async(z)=>{await sleep(300);const n=q(z).firstChild;n.data=n.data.replace('街','町')}},
 re_ins:{h:RE,f:async(z)=>{await sleep(300);const n=q(z).firstChild;n.insertData(0,'★');await sleep(300);n.insertData(n.data.indexOf('街'),'この')}},
 re_del:{h:RE,f:async(z)=>{await sleep(300);const n=q(z).firstChild;n.data=n.data.slice(0,n.data.indexOf('今日'))+n.data.slice(n.data.indexOf('街'));await sleep(300);n.data=n.data.slice(0,n.data.indexOf('どう'))+'…'}},
 re_two:{h:RE,f:async(z)=>{await sleep(300);const n=q(z).firstChild;n.data=n.data.replace('街','町').replace('雨','雪')}},
 re_text:{h:REM,f:async(z)=>{await sleep(300);q(z).textContent='★'+q(z).textContent}},
 re_html:{h:REM,f:async(z)=>{await sleep(300);q(z).innerHTML=q(z).innerHTML.replace('街','<a href="#">町</a>')}},
 re_ruby:{h:'<p id="t"><ruby>学校<rt>がっこう</rt></ruby>へ行くでしょう。<ruby>街<rt>まち</rt></ruby>はどうなるだろう。</p>',f:async(z)=>{await sleep(300);q(z).innerHTML=q(z).innerHTML.replace('街','町').replace('へ','の裏へ')}},
 re_edit:{h:RE,f:async(z)=>{await sleep(300);q(z).textContent='★'+q(z).textContent;await sleep(300);q(z).contentEditable='true'}},
 // 前の字に似た字を、頁が自分で書く。引き継いではいけない
 re_own:{h:'<p id="t">荷物をもって</p>',f:async(z)=>{for(const x of ['荷物をもつ人','荷物をもっている','荷物をもつ人だ']){await sleep(300);q(z).firstChild.data=x}}},
 // 頁の書いた字が、変へた所の境で、偶然こちらの書いた字と同じになる(行かう と 行かない・ありがたう と ありがたい・だらう と もらう)
 re_own2:{h:OWN.map(([a])=>'<p>'+a+'</p>').join(''),f:async(z)=>{await sleep(300);OWN.forEach(([,b],i)=>{const p=z.children[i];if(i%2)p.textContent=b;else p.firstChild.data=b})}},
 // 消した所の前後が同じ字(の|はう|は音)。残つた は は、ほう の ほ ではない。変体仮名では、残つた か が、消した が の濁点を貰はないやうに
 re_same:{h:'<p id="t">昨日もずっと聞いていた歌は、最後のほうは音が悪い。</p><p id="u">もっと早く聞いていたら、彼が行くかどうか。</p>',f:async(z)=>{await sleep(300);const cut=(n,a,b)=>{const s=n.data;n.data=s.slice(0,s.indexOf(a)+a.length)+s.slice(s.search(b))};cut(q(z).firstChild,'最後の',/[は𛂞𛂦]音/u);cut(q(z,'#u').firstChild,'彼',/[か𛀚]どう/u)}},
 // 書き足した字の終はりが、前の字の終はりと同じ
 re_tail:{h:'<p id="t">もう一度、あっ</p>',f:async(z)=>{await sleep(300);q(z).textContent+='、ひとつ'}},
 // 変体仮名だけの字: 新しい編集欄へ写した時は元の字に。頁が自分で書いた物は、そのまま
 sign_copy:{h:'<p id="t">しか</p>',f:async(z)=>{await sleep(300);const d=E('div');d.contentEditable='true';d.innerHTML=q(z).innerHTML;z.append(d)}},
 sign_own:{h:'<p id="t">しか</p>',f:async(z)=>{await sleep(300);const d=E('div','𛂞𛀚');z.append(E('p','𛂞𛀚'),d);await sleep(300);d.contentEditable='true'}},
 // 字より切れ目の多い語(空のノードの残る時)
 le_text:{h:LE,f:async(z)=>{for(const e of q(z).querySelectorAll('span'))e.replaceWith(e.textContent)}},
 le_outer:{h:LE,f:async(z)=>{for(const e of q(z).querySelectorAll('span'))e.outerHTML=e.innerHTML;await sleep(300);q(z).append('帰ろう。')}},
 le_nodes:{h:LE,f:async(z)=>{for(const e of q(z).querySelectorAll('span'))e.replaceWith(...e.childNodes)}},
 le_nodesn:{h:LE,f:async(z)=>{for(const e of q(z).querySelectorAll('span'))e.replaceWith(...e.childNodes);q(z).normalize()}},
 le_mark:{h:'<p id="t">明日も晴れで<mark>し</mark><mark>ょ</mark><mark>う</mark>。</p><p>もっと使いたいです。</p>',f:async(z)=>{un.text(q(z))}},
 le_slow:{h:'<p id="t">明日も晴れで<mark>し</mark><mark>ょ</mark><mark>う</mark>。</p><p>もっと使いたいです。</p>',f:async(z)=>{for(const e of q(z).querySelectorAll('mark')){e.replaceWith(e.textContent);await sleep(200)}}},
 le_mark2:{h:LE,f:async(z)=>{await sleep(300);markw(q(z),'使い')}},
 le_app:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{const p=q(z);for(const c of 'きょうは晴れでしょう。')p.append(c);await sleep(500);p.textContent+='楽しみだ。'}},
 le_appn:{h:'<p id="t">もっと使いたいです。</p>',f:async(z)=>{const p=q(z);for(const c of 'きょうは晴れでしょう。'){p.append(c);await sleep(30)}await sleep(500);p.normalize();await sleep(200);p.append('楽しみだ。')}},
 le_inner:{h:LE,f:async(z)=>{await sleep(300);q(z).innerHTML+='楽しみだ。'}},
 le_inner2:{h:LE,f:async(z)=>{await sleep(300);q(z).lastChild.data='';q(z).innerHTML+='<b>楽しみだ。</b>'}},
 le_first:{h:'<p id="t"><b></b>き<i>ょう</i>も<span>行くでし</span><span>ょ</span><span>う</span></p>',f:async(z)=>{q(z,'b').append('');await sleep(300);q(z).innerHTML+='もっと使いたい。'}},
 // 塊を外して後で戻す
 det:{h:LE+'<p id="u">れん<b>しゅう</b>が終わる。</p>',f:async(z)=>{const p=q(z),u=q(z,'#u');p.remove();u.remove();await sleep(400);z.append(u,p)}},
 detin:{h:LE,f:async(z)=>{const l=[...q(z).childNodes];for(const n of l)n.remove();await sleep(300);q(z).append(...l)}},
 detone:{h:LE,f:async(z)=>{const p=q(z),l=[...p.childNodes];for(const n of l){n.remove();await sleep(40)}await sleep(200);for(const n of l){p.append(n);await sleep(40)}}},
 // 一字づつの span を乱してから元の字に戻す
 scr:{h:LE,f:async(z)=>{const l=[...q(z).querySelectorAll('span')],w=l.map(e=>e.textContent);if(z.id==='z')w.splice(0,99,...'きょうは');for(let i=0;i<6;i++){l.forEach((e,j)=>e.textContent='アイウエオカ'[(i+j)%6]);await sleep(50)}for(let j=0;j<l.length;j++){l[j].textContent=w[j];await sleep(50)}}},
 // 枠組み・SVG・深い入れ子
 lit:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML='<!--a--><span>友達に会</span><!--b--><!--c--><i><b>おう</b></i><!--d-->と思う。';}},
 nestadd:{h:'<div id="t"></div>',f:async(z)=>{const d=document.createElement('div');d.innerHTML='<p>友達に会<b>お</b></p>';q(z).append(d);d.firstChild.append('うと思う。');d.querySelector('b').append(document.createElement('i'));const s=document.createElement('span');s.textContent='付き合いたい';d.append(s,'です。')}},
 hlmany:{h:'<p id="t">行きましょう。そうでしょう。きょうも使いましょう。もっと使いたいです。お茶でも飲もうかと思うでしょう。会いたいです。</p>',f:async(z)=>{markw(q(z),'も');markw(q(z),'お茶');markw(q(z),'です');await sleep(400);markw(q(z),'たい')}},
 hlmanyu:{h:'<p id="t">行きましょう。そうでしょう。きょうも使いましょう。もっと使いたいです。お茶でも飲もうかと思うでしょう。会いたいです。</p>',f:async(z)=>{markw(q(z),'も');markw(q(z),'お茶');await sleep(400);un.nodesn(z);await sleep(300);q(z).append('帰ろう。')}},
 rx6:{h:'<p id="t"></p><p id="u">一緒に行きましょうね。</p>',f:async(z)=>{const p=q(z);rper(p,'一緒に行きましょうね');await sleep(500);rper(p,'一緒に行きましょうね。');await sleep(500);rper(p,'一緒に行きましたね。')}},
 rx7:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);p.innerHTML=per('一緒に行きましょうね。');await sleep(500);p.innerHTML=p.innerHTML;await sleep(500);p.children[8].textContent='ね';p.children[7].textContent='た';p.children[9].textContent='。';p.lastChild.remove()}},
 // 字の形の変はる札(TextMorph など): 同じ字の span は残し、違ふ字だけ外して足す
 morph:{h:'<button id="t" type="button">'+per('登録しましょう')+'</button>',f:async(z)=>{await sleep(300);const p=q(z);const c=[...p.children];c[5].remove();c[6].remove();p.append(E('span','た'))}},
 morph2:{h:'<p id="t">'+per('明日は晴れるでしょう')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);const c=[...p.children];c[8].remove();c[9].remove();p.append(E('span','た'))}},
 sb7:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);let cur='';for(const x of ['行きましょう。','行きました。','行きましょう。']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;while(p.children.length>k){p.lastChild.remove();await sleep(60)}for(const c of x.slice(k)){p.append(E('span',c));await sleep(60)}cur=x;await sleep(500)}}},
 sb8:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);let cur='';for(const x of ['行きましょう。','行きますか。','行きましょう。','行きました。']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;while(p.children.length>k){p.lastChild.remove();await sleep(60)}for(const c of x.slice(k)){p.append(E('span',c));await sleep(60)}cur=x;await sleep(500)}}},

 // 字が一つづつ、番号で使ひ回される: 二度目の文の後で
 rx5:{h:'<p id="t"></p><p id="u">行きましょう。</p>',f:async(z)=>{const p=q(z);p.append(...[...'行きましょう'].map(c=>E('span',c)));await sleep(400);p.append(E('span','。'));await sleep(400);p.children[5].firstChild.nodeValue='た';p.children[4].remove();}},

 sb5:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);let cur='';for(const x of ['一緒に行きましょう。','一緒に行きました。']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;while(p.childNodes.length>k){p.lastChild.remove();await sleep(60)}for(const c of x.slice(k)){p.append(c);await sleep(60)}cur=x;await sleep(500)}}},
 // 打つ字は 1 字づつの text node、消す時は最後のノードを外す。三つの文を回す
 sb6:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);let cur='';for(const x of ['もっと使いましょう。','もっと使いました。','もっと使います。','もっと使いましょう。','もっと使いました。']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;while(p.children.length>k){p.lastChild.remove();await sleep(30)}for(const c of x.slice(k)){p.append(E('span',c));await sleep(30)}cur=x;await sleep(300)}}},
 // 途中の字を抜く・入れ替へる(一字づつの span の編集)
 ed_mid:{h:'<p id="t">'+per('一緒に行きましょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);p.children[7].remove();p.children[7].textContent='た'}},
 ed_mid2:{h:'<p id="t">'+per('一緒に行きましょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);p.children[7].remove();await sleep(200);p.children[7].textContent='た'}},

 // 一字づつ span で打ち、共通の頭まで消して次の文を打つ
 sb1:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);let cur='';for(const x of ['一緒に行きましょう。','一緒に行きました。']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;while(p.children.length>k){p.lastChild.remove();await sleep(60)}for(const c of x.slice(k)){p.append(E('span',c));await sleep(60)}cur=x;await sleep(500)}}},
 sb2:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);let cur='';for(const x of ['きょうの天気','きょねんの天気']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;while(p.children.length>k){p.lastChild.remove();await sleep(60)}for(const c of x.slice(k)){p.append(E('span',c));await sleep(60)}cur=x;await sleep(500)}}},
 sb3:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z);let cur='';for(const x of ['晴れるでしょう。','晴れるでしか。']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;while(p.children.length>k){p.lastChild.remove()}for(const c of x.slice(k)){p.append(E('span',c))}cur=x;await sleep(500)}}},
 // 同じことを、一つのノードを頁の字で書き直して
 sb4:{h:'<p id="t">.</p>',f:async(z)=>{const n=q(z).firstChild;let cur='';for(const x of ['一緒に行きましょう。','一緒に行きました。']){let k=0;while(k<cur.length&&cur[k]===x[k])k++;for(let i=cur.length;i>k;i--){n.data=cur.slice(0,i);await sleep(60)}for(let i=k;i<=x.length;i++){n.data=x.slice(0,i);await sleep(60)}cur=x;await sleep(500)}}},
 // React の番号で使ひ回す字
 rx1:{h:'<p id="t"></p>',f:async(z)=>{rper(q(z),'一緒に行きましょう。');await sleep(500);rper(q(z),'一緒に行きました。')}},
 rx2:{h:'<p id="t"></p>',f:async(z)=>{rper(q(z),'きょうの天気');await sleep(500);rper(q(z),'きょねんの天気')}},
 rx3:{h:'<p id="t"></p>',f:async(z)=>{rper(q(z),'きょうの天気');await sleep(500);rper(q(z),'きょか')}},
 rx4:{h:'<p id="t"></p>',f:async(z)=>{rper(q(z),'今日は友達に会おうと思う。');await sleep(500);rper(q(z),'未来を変えるのは今日の一歩だ。')}},
 // 仕掛けた後で語の一部を外す(急がない)
 // 一字づつの span を、消さずに入れ替へる・空にした span の字を入れ直す
 jq1:{h:'<p id="t">'+per('登録しましょう')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);p.children[5].textContent='た';p.children[6].remove()}},
 jq2:{h:'<p id="t">'+per('一緒に行きましょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);[...'一緒に行きますか。'].forEach((c,i)=>{p.children[i].textContent=c});p.children[9].remove()}},
 rep1:{h:'<p id="t">'+per('登録しましょう')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);p.children[5].replaceWith(E('span','た'));p.children[6].remove()}},
 rep2:{h:'<p id="t">'+per('きょうの天気')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);p.children[2].replaceWith(E('span','ね'),E('span','ん'))}},
 repb:{h:'<p id="t">'+per('きょうの天気')+'</p>',f:async(z)=>{await sleep(300);q(z).children[2].replaceWith('ねん')}},
 cl1:{h:'<p id="t">'+per('明日は晴れでしょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);for(const e of [...p.children])e.replaceWith(e.cloneNode(true));p.append('楽しみだ。')}},
 cl2:{h:'<p id="t">明日は<b>'+per('でしょう')+'</b>。</p>',f:async(z)=>{await sleep(300);const b=q(z,'b');b.replaceWith(b.cloneNode(true));q(z).append('楽しみだ。')}},
 wrapin:{h:'<p id="t"><span>き</span><span>ょ</span><b><i>う</i><u>は</u></b>晴れだ。</p>',f:async(z)=>{await sleep(400);const b=q(z,'b');b.replaceWith(b.textContent);q(z).append('うれしい。')}},
 wrapin2:{h:'<p id="t"><span>き</span><span>ょ</span><b><i>う</i><u>は会おう</u></b>晴れだ。</p>',f:async(z)=>{await sleep(400);const b=q(z,'b');b.replaceWith(b.textContent);q(z).append('うれしい。')}},
 rmall:{h:'<p id="t">'+per('一緒に行きましょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);while(p.lastChild)p.lastChild.remove();await sleep(300);for(const c of '一緒に行きました。')p.append(E('span',c))}},
 rmput:{h:'<p id="t">'+per('一緒に行きましょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z),k=[...p.children].slice(6);k.forEach(e=>e.remove());await sleep(300);p.append(...k)}},
 rmput2:{h:'<p id="t">き<b>ょう</b>は晴れだ。</p>',f:async(z)=>{await sleep(300);const p=q(z),b=q(z,'b'),y=b.nextSibling;b.remove();await sleep(300);p.insertBefore(b,y)}},
 meas:{h:'<p id="t">今日は会おうと言った。</p>',f:async(z)=>{await sleep(300);for(let i=0;i<5;i++){const e=E('span','会おう');q(z).parentNode.append(e);e.offsetWidth;e.remove();await sleep(30)}}},
 rmu:{h:'<p id="t">友達に会<b>お</b><i>う</i></p>',f:async(z)=>{await sleep(500);q(z,'i').remove()}},
 dupu:{h:'<p id="t"><span>き</span><span>ょ</span><b><span>う</span><span>は晴れ</span></b></p>',f:async(z)=>{await sleep(400);q(z,'b').innerHTML+='だ。'}},

 // 1 字づつの span を、番号で使ひ回す(React の key=index)
 r_per:{h:'<p id="t"></p>',f:async(z)=>{rper(q(z),'変わる');await sleep(500);rper(q(z),'私は人')}},
 r_per2:{h:'<p id="t"></p>',f:async(z)=>{rper(q(z),'教える人');await sleep(500);rper(q(z),'町へ行く')}},
 r_per3:{h:'<p id="t"></p>',f:async(z)=>{rper(q(z),'あおい空');await sleep(500);rper(q(z),'本を読む')}},
 // 振り仮名つきの文を、同じノードを使ひ回して差し替へる
 r_ruby:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z),a=rby('考','かんが'),t=document.createTextNode('え'),b=rby('方','かた'),u=document.createTextNode('');p.append(a,t,b,u);await sleep(500);a.firstChild.nodeValue='学校';a.lastChild.firstChild.nodeValue='がっこう';t.nodeValue='へ';b.firstChild.nodeValue='行';b.lastChild.firstChild.nodeValue='い';u.nodeValue='く。'}},
 r_ruby2:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z),a=rby('使','つか'),t=document.createTextNode('い'),b=rby('方','かた');p.append(a,t,b);await sleep(500);a.firstChild.nodeValue='本';a.lastChild.firstChild.nodeValue='ほん';t.nodeValue='ひとつ';b.remove()}},
 r_span:{h:'<p id="t"><span>考</span><span>え</span><span>方</span></p>',f:async(z)=>{await sleep(300);const s=q(z).children;s[0].textContent='学校';s[1].textContent='へ';s[2].textContent='行く'}},
 // 待つ間に語の片方が外れる
 w_rm:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML='き<b>ょう</b>は晴れだ。';await sleep(0);q(z,'b').remove()}},
 w_rm2:{h:'<p id="t"></p>',f:async(z)=>{q(z).innerHTML='会お<b>う</b>';await sleep(0);q(z,'b').remove()}},
 w_mv:{h:'<p id="t"></p><p id="u"></p>',f:async(z)=>{q(z).innerHTML='き<b>ょう</b>は晴れだ。';await sleep(0);q(z,'#u').append(q(z,'b'))}},
 // 一字づつの span を外すのと書き足しが重なる
 un_add:{h:'<p id="t">'+per('明日は晴れでしょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);for(const e of [...p.children])e.replaceWith(e.textContent);p.append('楽しみだ。')}},
 un_addn:{h:'<p id="t">'+per('明日は晴れでしょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);for(const e of [...p.children])e.replaceWith(...e.childNodes);p.normalize();p.append('楽しみだ。')}},
 un_addnn:{h:'<p id="t">'+per('明日は晴れでしょう。')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);for(const e of [...p.children])e.replaceWith(...e.childNodes);p.append('楽しみだ。');p.normalize()}},
 un_mk:{h:'<p id="t">明日は<mark>き</mark>ょうより晴れだ。</p>',f:async(z)=>{await sleep(300);un.nodes(q(z));q(z).append('楽しみだ。');q(z).normalize()}},
 un_mk2:{h:'<p id="t">明日は<mark>き</mark>ょうより晴れだ。</p>',f:async(z)=>{await sleep(300);un.nodesn(q(z));q(z).append('楽しみだ。')}},
 un_mk3:{h:'<p id="t">明日は晴れで<mark>しょう</mark>。</p>',f:async(z)=>{await sleep(300);un.nodes(q(z));q(z).append('楽しみだ。');q(z).normalize()}},
 un_mk4:{h:'<p id="t"><mark>れんしゅ</mark>うが終わる。</p>',f:async(z)=>{await sleep(300);un.nodes(q(z));q(z).append('楽しみだ。');q(z).normalize()}},
 // 並べ替へ
 per_rev:{h:'<p id="t">'+per('行くでしょう')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);for(const e of [...p.children].reverse())p.append(e)}},
 per_revs:{h:'<p id="t">'+per('行くでしょう')+'</p>',f:async(z)=>{await sleep(300);const p=q(z);for(const e of [...p.children].reverse()){p.append(e);await sleep(40)}}},
 per_off:{h:'<p id="t">'+per('行くでしょう')+'</p>',f:async(z)=>{await sleep(300);const p=q(z),l=[...p.children];for(const e of l)e.remove();await sleep(300);for(const e of l.reverse()){p.append(e);await sleep(40)}}},
 // 打つては消す(消す時も、頁の持つ字から)
 tw:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z),x='明日は会おうと思うでしょう';for(let i=1;i<=x.length;i++){p.textContent=x.slice(0,i);await sleep(15)}await sleep(100);for(let i=x.length;i>4;i--){p.textContent=x.slice(0,i);await sleep(15)}}},
 twn:{h:'<p id="t">.</p>',f:async(z)=>{const n=q(z).firstChild,x='明日は会おうと思うでしょう';for(let i=1;i<=x.length;i++){n.data=x.slice(0,i);await sleep(15)}await sleep(100);for(let i=x.length;i>4;i--){n.data=x.slice(0,i);await sleep(15)}}},
 tws:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z),x='明日は会おうと思うでしょう';for(const c of x){p.append(E('span',c));await sleep(15)}await sleep(100);while(p.children.length>5){p.lastChild.remove();await sleep(15)}}},
 tws1:{h:'<p id="t"></p>',f:async(z)=>{const p=q(z),x='明日は会おうと思うでしょう';for(const c of x){p.append(E('span',c));await sleep(15)}await sleep(100);while(p.children.length>12){p.lastChild.remove();await sleep(15)}}},
 // XHTML でない SVG・form
 svg:{h:'<div id="t"></div>',f:async(z)=>{q(z).innerHTML='<svg><style>text{fill:red}/*会おうと思う*/</style><title>会おうと思う</title><text x="0" y="20">きょうは<tspan>会おう</tspan>と思う</text><a><text>使いたい</text></a><foreignObject><p>れん<b>しゅう</b>する</p></foreignObject></svg>'}},
 form:{h:'<div id="t"></div>',f:async(z)=>{q(z).innerHTML='<form><input name="tagName"><input name="contains"><input name="textContent"><input name="childNodes"><input name="isConnected"><input name="nodeType"><p>会おうと<b>思う</b></p>使いたい</form>';await sleep(200);q(z,'form').append('言う')}},
 formn:{h:'<div id="t"></div>',f:async(z)=>{const f=E('form');f.innerHTML='<input name="nodeType"><p>会おうと<b>思う</b></p>使いたい';q(z).append(f);await sleep(200);}},
 tmpl:{h:'<div id="t"><template><p>会おうと<b>思う</b></p></template></div>',f:async(z)=>{await sleep(200);const t=q(z,'template');q(z).append(t.content.cloneNode(true));await sleep(200);q(z).append(q(z,'p').cloneNode(true))}},
};
const z=document.getElementById('z'), twin=document.createElement('div');
async function go(k){window.busy=1;z.innerHTML=twin.innerHTML=C[k].h;await sleep(900);await Promise.all([C[k].f(z),C[k].f(twin)]);window.busy=0;document.body.dataset.done=1}
const view=(e)=>[...e.children].map(x=>x.textContent).join(' | ');
