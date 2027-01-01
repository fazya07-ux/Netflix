import type {FtpServerProfile, FtpSourceDefinition, MediaTitle} from '../types';

function safeJsonEmbed(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function stripSecrets(
  catalog: MediaTitle[],
  sources: FtpSourceDefinition[],
  servers: FtpServerProfile[],
) {
  return {
    catalog: catalog.map((item) => ({
      id: item.id,
      title: item.title,
      kind: item.kind,
      year: item.year,
      runtime: item.runtime,
      rating: item.rating,
      genre: item.genre,
      synopsis: item.synopsis,
      serviceId: item.serviceId,
      directUrl: item.directUrl || '',
      ftpPath: item.ftpPath || '',
      subtitleUrl: item.subtitleUrl || '',
      subtitlePath: item.subtitlePath || '',
      palette: item.palette,
    })),
    sources: sources.map((s) => ({
      id: s.id,
      name: s.name,
      shortName: s.shortName,
      baseUrl: s.baseUrl || '',
    })),
    servers: servers.map((srv) => ({
      id: srv.id,
      label: srv.label,
      host: srv.host,
      port: srv.port,
      user: srv.user,
      secure: srv.secure,
      defaultPath: srv.defaultPath,
    })),
  };
}

/**
 * Generates Deliverable #1: Standalone single-file HTML FTP web app (`framevault-web.html`).
 * Zero dependencies, FTP-only (DhakaFlix .7/.12/.14, fs.ebox.live, Custom FTP), built-in SRT->VTT loader.
 */
export function generateStandaloneWebfile(
  catalog: MediaTitle[],
  sources: FtpSourceDefinition[],
  servers: FtpServerProfile[],
): string {
  const payload = safeJsonEmbed(stripSecrets(catalog, sources, servers));

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Framevault Web — FTP Media Hub</title>
<style>
:root{color-scheme:dark;--bg:#0a0a0c;--card:#141417;--el:#1c1c21;--line:#27272e;--fg:#f4f4f6;--muted:#a1a1aa;--accent:#e11d48}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;min-height:100vh}
header{position:sticky;top:0;z-index:10;background:rgba(10,10,12,.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line);padding:14px 24px;display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.brand{font-weight:700;font-size:19px;letter-spacing:-.02em}
.controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
input,select,button{font:inherit;color:var(--fg);background:var(--el);border:1px solid var(--line);border-radius:8px;padding:8px 12px}
button{cursor:pointer;font-weight:600}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
main{max-width:1280px;margin:0 auto;padding:28px 24px 64px}
.filters{display:flex;gap:8px;overflow:auto;padding-bottom:8px;margin-bottom:14px}
.filter-btn{white-space:nowrap;padding:7px 14px;background:var(--card);border:1px solid var(--line);color:var(--muted);font-size:13px}
.filter-btn.active{background:var(--fg);color:var(--bg);border-color:var(--fg)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.art{aspect-ratio:16/10;padding:16px;display:flex;flex-direction:column;justify-content:space-between}
.art h3{font-size:19px;line-height:1.15}
.body{padding:14px;display:flex;flex-direction:column;gap:8px;flex:1}
.meta{font-size:12px;color:var(--muted)}
.syn{font-size:13px;color:#d4d4d8;flex:1}
.actions{display:flex;gap:8px;margin-top:6px;flex-wrap:wrap}
.actions a,.actions button{font-size:12px;padding:7px 11px;border-radius:7px;text-decoration:none;border:1px solid var(--line);background:var(--el);color:var(--fg);font-weight:600}
.actions .go{background:var(--accent);border-color:var(--accent);color:#fff}
.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin-top:22px}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}
.row input{flex:1;min-width:220px}
.modal{position:fixed;inset:0;background:rgba(0,0,0,.9);display:none;align-items:center;justify-content:center;padding:20px;z-index:50}
.modal.open{display:flex}
.modal-box{background:var(--card);border:1px solid var(--line);border-radius:14px;width:100%;max-width:920px;padding:18px}
video{width:100%;max-height:68vh;background:#000;border-radius:8px;margin-top:12px}
.sub-bar{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center;font-size:12px}
.sub-bar a{color:#fb7185;text-decoration:none;border:1px solid var(--line);padding:5px 9px;border-radius:6px}
</style>
</head>
<body>
<header>
  <div class="brand">Framevault FTP Web</div>
  <div class="controls">
    <span id="syncStatus" style="font-size:12px;color:var(--muted)">Auto-syncing FTP…</span>
    <input id="search" type="search" placeholder="Search FTP library...">
  </div>
</header>
<main>
  <div id="filters" class="filters"></div>
  <div id="grid" class="grid"></div>
  <div class="panel">
    <strong>Play Direct FTP / HTTP Video URL</strong>
    <div class="row">
      <input id="streamUrl" placeholder="http://172.16.50.7/DHAKA-FLIX-7/... or http://172.16.50.12/... or .14/...">
      <button id="playDirect" class="primary">Play Video</button>
    </div>
  </div>
</main>
<div id="playerModal" class="modal" role="dialog" aria-modal="true">
  <div class="modal-box">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
      <strong id="playerTitle">Now Playing</strong>
      <button id="closePlayer">Close</button>
    </div>
    <video id="videoEl" controls autoplay playsinline crossorigin="anonymous"></video>
    <div class="sub-bar">
      <label style="cursor:pointer;border:1px solid var(--line);padding:5px 10px;border-radius:6px;background:var(--el)">Load .SRT/.VTT<input id="subFile" type="file" accept=".srt,.vtt" style="display:none"></label>
      <a id="osLink" target="_blank" rel="noopener noreferrer">OpenSubtitles</a>
      <a id="dlLink" target="_blank" rel="noopener noreferrer">SubDL</a>
      <a id="yifyLink" target="_blank" rel="noopener noreferrer">YIFY Subtitles</a>
      <a id="podLink" target="_blank" rel="noopener noreferrer">Podnapisi</a>
    </div>
  </div>
</div>
<script id="fv-data" type="application/json">${payload}</script>
<script>
(function(){
  var STORAGE_KEY='framevault_webfile_catalog_v1';
  var data=JSON.parse(document.getElementById('fv-data').textContent);
  try{
    var saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');
    if(Array.isArray(saved)&&saved.length>0){
      var seenS={};data.catalog.forEach(function(it){if(it.directUrl)seenS[it.directUrl]=1;});
      saved.forEach(function(it){if(it.directUrl&&!seenS[it.directUrl]){seenS[it.directUrl]=1;data.catalog.unshift(it);}});
    }
  }catch(e){}
  var active='all';
  var subBlob=null;
  var statusEl=document.getElementById('syncStatus');
  function srcInfo(id){for(var i=0;i<data.sources.length;i++)if(data.sources[i].id===id)return data.sources[i];return data.sources[0];}
  function safeUrl(u){try{var p=new URL(u);return(p.protocol==='https:'||p.protocol==='http:'||p.protocol==='ftp:')?p.href:'';}catch(e){return'';}}
  function srtToVtt(t){var s=String(t||'').replace(/^\\uFEFF/,'').replace(/\\r\\n/g,'\\n').trim();if(/^WEBVTT/i.test(s))return s;return 'WEBVTT\\n\\n'+s.replace(/(\\d{2}:\\d{2}:\\d{2}),(\\d{3})/g,'$1.$2')+'\\n';}
  function openPlayer(title,url){
    document.getElementById('playerTitle').textContent=title;
    var q=encodeURIComponent(title);
    document.getElementById('osLink').href='https://www.opensubtitles.org/en/search2/sublanguageid-all/moviename-'+q;
    document.getElementById('dlLink').href='https://subdl.com/search/'+q;
    document.getElementById('yifyLink').href='https://yifysubtitles.ch/search?q='+q;
    document.getElementById('podLink').href='https://www.podnapisi.net/subtitles/search/?keywords='+q;
    var v=document.getElementById('videoEl');v.src=url;
    document.getElementById('playerModal').classList.add('open');
  }
  function renderFilters(){
    var f=document.getElementById('filters');f.textContent='';
    [{id:'all',shortName:'All FTP Sources'}].concat(data.sources).forEach(function(s){
      var b=document.createElement('button');
      b.className='filter-btn'+(active===s.id?' active':'');
      b.textContent=s.shortName;
      b.onclick=function(){active=s.id;render();};
      f.appendChild(b);
    });
  }
  function render(){
    renderFilters();
    var q=(document.getElementById('search').value||'').toLowerCase().trim();
    var grid=document.getElementById('grid');grid.textContent='';
    var items=data.catalog.filter(function(it){
      if(active!=='all'&&it.serviceId!==active)return false;
      if(q&&it.title.toLowerCase().indexOf(q)===-1&&it.genre.toLowerCase().indexOf(q)===-1)return false;
      return true;
    });
    items.forEach(function(it){
      var s=srcInfo(it.serviceId);
      var card=document.createElement('article');card.className='card';
      var art=document.createElement('div');art.className='art';
      var pal=it.palette||['#16161b','#444'];
      art.style.background='linear-gradient(135deg,'+pal[0]+','+pal[1]+')';
      var k=document.createElement('span');k.className='meta';k.style.color='#f4f4f6';k.textContent=it.kind+' · '+it.year;
      var h=document.createElement('h3');h.textContent=it.title;
      art.appendChild(k);art.appendChild(h);
      var body=document.createElement('div');body.className='body';
      var m=document.createElement('div');m.className='meta';m.textContent=s.name+' · '+it.genre+' · '+it.runtime;
      var syn=document.createElement('p');syn.className='syn';syn.textContent=it.synopsis||'';
      var act=document.createElement('div');act.className='actions';
      var url=safeUrl(it.directUrl||s.baseUrl||'');
      if(url&&/\\.(mp4|webm|m4v|mov|mkv)(\\?|$)/i.test(url)){
        var pb=document.createElement('button');pb.className='go';pb.textContent='Play';
        pb.onclick=function(){openPlayer(it.title,url);};act.appendChild(pb);
      }
      var subA=document.createElement('a');subA.href='https://www.opensubtitles.org/en/search2/sublanguageid-all/moviename-'+encodeURIComponent(it.title);
      subA.target='_blank';subA.rel='noopener noreferrer';subA.textContent='Subtitles';act.appendChild(subA);
      body.appendChild(m);body.appendChild(syn);body.appendChild(act);
      card.appendChild(art);card.appendChild(body);grid.appendChild(card);
    });
  }
  function parseLinks(html,baseUrl){
    var out=[],re=/href=["']([^"'#]+)["']/gi,m;
    while((m=re.exec(html))!==null){
      var href=m[1];if(!/\\.(mp4|mkv|webm|m4v|mov|avi)(\\?|$)/i.test(href))continue;
      try{
        var abs=new URL(href,baseUrl).href;
        var name=decodeURIComponent(abs.split('/').pop().split('?')[0]);
        var clean=name.replace(/\\.[^/.]+$/,'').replace(/[._-]+/g,' ').trim();
        out.push({title:clean||name,url:abs,year:new Date().getFullYear(),kind:'Movie'});
      }catch(e){}
    }
    return out;
  }
  function mergeFiles(portalUrl,files){
    var isEbox=portalUrl.indexOf('ebox')!==-1;
    var isTv=portalUrl.indexOf('TV-WEB-Series')!==-1||portalUrl.indexOf('172.16.50.12')!==-1;
    var isHindi=portalUrl.indexOf('Hindi')!==-1;
    var isEn1080=portalUrl.indexOf('1080p')!==-1||portalUrl.indexOf('172.16.50.14')!==-1;
    var svc=isEbox?'ebox':'dhakaflix';
    var genre=isTv?'TV Series':isHindi?'Hindi Movies':isEn1080?'English Movies (1080p)':isEbox?'BDIX Cinema':'English Movies';
    var pal=isEbox?['#091E2E','#256B8A']:isTv?['#1B130B','#B87B3A']:isHindi?['#171B21','#7A3238']:isEn1080?['#0F1D2B','#1D4ED8']:['#131F2B','#B46828'];
    var seen={};data.catalog.forEach(function(it){if(it.directUrl)seen[it.directUrl]=1;});
    var added=0;
    files.forEach(function(f){
      if(!f.url||seen[f.url])return;seen[f.url]=1;added++;
      data.catalog.unshift({
        id:'auto-'+Date.now()+'-'+added,title:f.title,kind:isTv?'Series':(f.kind||'Movie'),
        year:f.year||new Date().getFullYear(),runtime:'FTP Stream',rating:'NR',
        genre:genre,synopsis:'Auto-synced from '+portalUrl,serviceId:svc,
        directUrl:f.url,subtitleUrl:f.subtitleUrl||'',palette:pal
      });
    });
    if(added>0){
      try{localStorage.setItem(STORAGE_KEY,JSON.stringify(data.catalog.filter(function(i){return i.directUrl;}).slice(0,250)));}catch(e){}
      render();
    }
    return added;
  }
  async function autoSync(){
    var portals=[
      'http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/',
      'http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/',
      'http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/',
      'http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20%281080p%29/',
      'http://fs.ebox.live/'
    ];
    var totalAdded=0,syncedCount=0;
    for(var i=0;i<portals.length;i++){
      var p=portals[i];
      try{
        if(location.protocol==='http:'||location.protocol==='https:'){
          var r=await fetch('/api/index/fetch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:p})});
          if(r.ok){var j=await r.json();if(Array.isArray(j.files)){totalAdded+=mergeFiles(p,j.files);syncedCount++;continue;}}
        }
      }catch(e){}
      try{
        var r2=await fetch(p);
        if(r2.ok){var html=await r2.text();totalAdded+=mergeFiles(p,parseLinks(html,p));syncedCount++;}
      }catch(e){}
    }
    if(syncedCount>0){statusEl.textContent=totalAdded>0?'Auto-synced +'+totalAdded+' new titles':'FTP library up to date';}
    else{statusEl.textContent='Using saved library (auto-syncs on ISP Wi-Fi)';}
  }
  document.getElementById('search').addEventListener('input',render);
  document.getElementById('playDirect').addEventListener('click',function(){
    var s=safeUrl(document.getElementById('streamUrl').value.trim());if(!s)return;
    openPlayer('FTP Stream',s);
  });
  document.getElementById('subFile').addEventListener('change',function(e){
    var f=e.target.files&&e.target.files[0];if(!f)return;
    f.text().then(function(txt){
      var v=document.getElementById('videoEl');
      if(subBlob)URL.revokeObjectURL(subBlob);
      subBlob=URL.createObjectURL(new Blob([srtToVtt(txt)],{type:'text/vtt'}));
      var old=v.querySelector('track');if(old)old.remove();
      var tr=document.createElement('track');tr.kind='subtitles';tr.label=f.name;tr.src=subBlob;tr.default=true;
      v.appendChild(tr);
    });
  });
  document.getElementById('closePlayer').addEventListener('click',function(){
    var v=document.getElementById('videoEl');v.pause();v.removeAttribute('src');v.load();
    document.getElementById('playerModal').classList.remove('open');
  });
  render();
  autoSync();
})();
</script>
</body>
</html>`;
}

/**
 * Generates Deliverable #3: Ultra-simple, feather-light TV file (`framevault-tv.html`).
 * Tiny footprint (~3–4 KB), zero gradients/animations/libraries, built for old TV browsers and D-pad remotes.
 */
export function generateLightweightTvFile(
  catalog: MediaTitle[],
  sources: FtpSourceDefinition[],
  _servers: FtpServerProfile[],
): string {
  const srcMap = new Map(sources.map((s) => [s.id, s.baseUrl || '']));
  const slimItems = catalog
    .map((item) => ({
      t: item.title,
      u: item.directUrl || srcMap.get(item.serviceId) || '',
      s: item.subtitleUrl || '',
    }))
    .filter((item) => item.t.trim().length > 0);
  const payload = safeJsonEmbed(slimItems);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Framevault TV</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#000;color:#fff;font:22px/1.3 sans-serif;padding:28px 36px}
h1{font-size:32px;margin-bottom:18px}
.row{display:flex;gap:12px;margin-bottom:18px;flex-wrap:wrap}
input{flex:1;min-width:220px;font:20px sans-serif;padding:12px 16px;background:#111;color:#fff;border:2px solid #333}
a,button{font:20px sans-serif;font-weight:700;padding:14px 22px;background:#161616;color:#fff;border:2px solid #333;text-decoration:none;cursor:pointer;display:inline-block}
.go{background:#e11d48;border-color:#e11d48}
a:focus,button:focus,input:focus{outline:none;border-color:#fff;background:#e11d48}
#grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:14px}
@media(max-width:900px){#grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:560px){body{padding:16px}#grid{grid-template-columns:1fr}}
.item{text-align:left;padding:20px 18px;min-height:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#p{position:fixed;inset:0;background:#000;display:none;flex-direction:column}
#p.on{display:flex}
#pb{display:flex;justify-content:space-between;align-items:center;padding:10px 20px;background:#111}
video{width:100%;flex:1;background:#000}
</style>
</head>
<body>
<h1>Framevault TV <span id="rc" style="font-size:18px;color:#fb7185;margin-left:12px"></span></h1>
<div class="row">
  <a href="http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/" class="go">English Movies (.7)</a>
  <a href="http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/" class="go">TV &amp; Web Series (.12)</a>
  <a href="http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/" class="go">Hindi Movies (.14)</a>
  <a href="http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20%281080p%29/" class="go">English 1080p (.14)</a>
  <a href="http://fs.ebox.live/">fs.ebox.live</a>
</div>
<div class="row">
  <input id="q" placeholder="Filter list or paste .mp4/.mkv URL">
  <button id="play" class="go">Play URL</button>
  <button id="mic" style="display:none">Voice</button>
</div>
<div id="grid"></div>
<div id="p">
  <div id="pb"><span id="pt">Playing</span><button id="back">Back</button></div>
  <video id="v" controls autoplay></video>
</div>
<script id="d" type="application/json">${payload}</script>
<script>
(function(){
  var items=JSON.parse(document.getElementById('d').textContent),g=document.getElementById('grid'),q=document.getElementById('q'),p=document.getElementById('p'),v=document.getElementById('v'),rc=document.getElementById('rc'),mic=document.getElementById('mic');
  function safe(u){if(!u)return'';if(u.indexOf('/api/')===0)return u;try{var x=new URL(u);return(x.protocol==='http:'||x.protocol==='https:'||x.protocol==='ftp:')?x.href:'';}catch(e){return'';}}
  function open(t,u,s){
    document.getElementById('pt').textContent=t;
    v.src=u;
    var old=v.querySelector('track');if(old)old.remove();
    if(s&&safe(s)){var tr=document.createElement('track');tr.kind='subtitles';tr.src=safe(s);tr.default=true;v.appendChild(tr);}
    p.className='on';document.getElementById('back').focus();
  }
  function close(){v.pause();v.removeAttribute('src');v.load();p.className='';var f=g.querySelector('button');if(f)f.focus();}
  function draw(){
    var s=(q.value||'').toLowerCase().trim();g.textContent='';
    items.forEach(function(it){
      if(s&&!/^https?:\\/\\//i.test(s)&&it.t.toLowerCase().indexOf(s)===-1)return;
      var b=document.createElement('button');b.className='item';b.textContent=it.t;
      b.onclick=function(){
        var u=safe(it.u);if(!u)return;
        if(/\\.(mp4|webm|m4v|mov|mkv)(\\?|$)/i.test(u))open(it.t,u,it.s);
        else location.href=u;
      };
      g.appendChild(b);
    });
  }
  function step(dir){
    var list=[].slice.call(document.querySelectorAll('a,button,input')).filter(function(el){return el.offsetParent!==null;});
    if(!list.length)return;
    var i=list.indexOf(document.activeElement);
    if(dir==='ok'){if(i>=0)list[i].click();else list[0].focus();return;}
    var d=(dir==='right'||dir==='down')?1:-1;
    list[(i+d+list.length)%list.length].focus();
  }
  q.oninput=draw;
  document.getElementById('play').onclick=function(){
    var u=safe(q.value.trim());if(!u)return;
    if(u.indexOf('ftp://')===0)location.href=u;else open('FTP Video',u,'');
  };
  document.getElementById('back').onclick=close;
  var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(SR&&mic){
    mic.style.display='inline-block';
    mic.onclick=function(){
      var r=new SR();r.lang='en-US';r.interimResults=false;r.maxAlternatives=1;
      mic.textContent='Listening...';
      r.onresult=function(ev){
        var tx=(ev.results[0][0].transcript||'').trim().toLowerCase().replace(/[.,!?]+$/g,'');
        if(tx==='pause'||tx==='stop')v.pause();
        else if(tx==='play'||tx==='resume')v.play();
        else if(tx==='mute')v.muted=true;
        else if(tx==='unmute')v.muted=false;
        else if(tx==='back'||tx==='close'){if(p.className==='on')close();}
        else if(tx==='up'||tx==='down'||tx==='left'||tx==='right'||tx==='ok')step(tx);
        else{q.value=tx.replace(/^(play|watch|search|find)\\s+/,'');draw();}
      };
      r.onerror=function(){mic.textContent='Voice';};
      r.onend=function(){mic.textContent='Voice';};
      try{r.start();}catch(e){mic.textContent='Voice';}
    };
  }
  document.onkeydown=function(e){
    if((e.key==='Escape'||e.key==='Backspace')&&p.className==='on'){e.preventDefault();close();return;}
    if(e.key==='ArrowRight'||e.key==='ArrowDown'){e.preventDefault();step('right');}
    else if(e.key==='ArrowLeft'||e.key==='ArrowUp'){e.preventDefault();step('left');}
  };
  if(location.protocol==='http:'||location.protocol==='https:'){
    try{
      var ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws/remote');
      ws.onopen=function(){ws.send(JSON.stringify({type:'register',role:'tv'}));};
      ws.onmessage=function(ev){
        var m=JSON.parse(ev.data);
        if(m.type==='registered'&&m.code)rc.textContent='Remote Code: '+m.code;
        if(m.type!=='command')return;
        var c=m.command,a=m.payload||{};
        if(c==='play')v.play();
        else if(c==='pause')v.pause();
        else if(c==='toggle')v.paused?v.play():v.pause();
        else if(c==='seek'&&a.delta)v.currentTime=Math.max(0,v.currentTime+a.delta);
        else if(c==='volume'&&typeof a.value==='number')v.volume=Math.max(0,Math.min(1,a.value));
        else if(c==='mute')v.muted=!v.muted;
        else if(c==='unmute')v.muted=false;
        else if(c==='back'&&p.className==='on')close();
        else if(c==='nav'&&a.dir)step(a.dir);
        else if(c==='search'){q.value=a.query||'';draw();}
        else if(c==='cast'&&a.url&&safe(a.url))open(a.title||'Cast',safe(a.url),a.subtitleUrl||'');
      };
    }catch(e){}
  }
  draw();
  var first=document.querySelector('a');if(first)first.focus();
})();
</script>
</body>
</html>`;
}

export function generateM3uPlaylist(
  catalog: MediaTitle[],
  servers: FtpServerProfile[],
): string {
  const lines = ['#EXTM3U'];
  const primaryServer = servers[0];
  for (const item of catalog) {
    let targetUrl = item.directUrl || '';
    if (!targetUrl && item.ftpPath && primaryServer) {
      const port = primaryServer.port && primaryServer.port !== 21 ? `:${primaryServer.port}` : '';
      const cleanPath = item.ftpPath.startsWith('/') ? item.ftpPath : `/${item.ftpPath}`;
      targetUrl = `${primaryServer.secure ? 'ftps' : 'ftp'}://${primaryServer.host}${port}${cleanPath}`;
    }
    if (targetUrl) {
      lines.push(`#EXTINF:-1 group-title="${item.genre}",${item.title} (${item.year})`);
      lines.push(targetUrl);
    }
  }
  return lines.join('\n') + '\n';
}

export function triggerFileDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], {type: mime});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
