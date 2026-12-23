"use strict";
/* OMA-LMS v4 — LMS only, one source, one selected player (or auto:
   connected+powered first, original rule). Terms: Playlists
   (플레이리스트, left) / Track list (재생목록, center) / Queue
   (right, player queue — same songs, same order).
   Backend = original BuffloMusic v40 servers.rs LMS code (lms.rs),
   one async command lms_server_cmd. Nothing auto-connects. */
const DEMO=new URLSearchParams(location.search).has("demo");
const invoke=window.__TAURI__&&window.__TAURI__.core?window.__TAURI__.core.invoke:null;
const THEMES=["dark-green","navy","dark-gray","caramel","light-gray","slate","black","lavender","clean-white","beige-pink"];
const I18N={
en:{connect:"Connect",reconnect:"Reconnect",autoPlayer:"Auto (connected + on first)",
left:"Browse",playlists:"Playlists",library:"Library",genres:"Genres",folders:"Folders",
favorites:"Favorites",tracks:"Track list",queue:"Queue",loadPlay:"Play all",more:"More",
allSongs:"All songs",notConnected:"Not connected — enter the LMS address (IP only is fine) and press Connect.",
connecting:"Connecting…",offline:" (offline)",off:" (off)",
noPlayers:"Connected, but LMS reports no players (check squeezelite).",
pickPlaylist:"Pick a playlist on the left to see its songs here.",
queueEmpty:"The selected player's queue is empty. Play a track list.",
playlistsEmpty:"No playlists found on this LMS.",
cliPort:"9090 is the LMS CLI port. The web port is usually 9000: ",
emptyAddr:"Enter the LMS address first (e.g. 192.168.0.84).",
plNew:"New",plRename:"Rename",plDelete:"Delete",plRescan:"Rescan playlist folder",
libRescan:"Rescan library",back:"← Back",askPlName:"Playlist name",askRename:"New name",
askAddTo:"Add to playlist (name; created if missing)",
confirmDelete:(n)=>`Delete playlist "${n}"?`,
tipServer:"LMS address, e.g. 192.168.0.84 (port 9000 added) or host:9000/material",
tipAuth:"Only if LMS authentication is on. Leave empty otherwise.",
tipConnect:"Connect to LMS (never connects automatically)",
tipPlayer:"Player to control — commands go to this player only",
tipTheme:"Theme",tipLang:"Language",
tipLoadPlay:"Send the whole track list to the player queue and play",
tipPrev:"Previous",tipNext:"Next",tipStop:"Stop",tipPlayPause:"Play / pause",
tipSeek:"Seek",tipVolume:"Volume",tipShuffle:"Shuffle",tipRepeat:"Repeat: off / all / one",
tipFav:"Favorite",tipPlaylistRow:"Click: show songs · Double-click: play all",
tipTrackRow:"Double-click: play whole list from this song",
tipQueueRow:"Click: play this song (whole queue, same order)"},
ko:{connect:"연결",reconnect:"다시 연결",autoPlayer:"자동 (연결·켜진 첫 플레이어)",
left:"둘러보기",playlists:"플레이리스트",library:"라이브러리",genres:"장르",folders:"폴더",
favorites:"즐겨찾기",tracks:"재생목록",queue:"Queue",loadPlay:"전부 재생",more:"더 보기",
allSongs:"전체 곡",notConnected:"연결 안 됨 — LMS 주소(IP만 넣어도 됩니다)를 넣고 연결 버튼을 누르세요.",
connecting:"연결 중…",offline:" (연결 안 됨)",off:" (꺼짐)",
noPlayers:"연결됐지만 LMS에 플레이어가 없습니다 (squeezelite 확인).",
pickPlaylist:"왼쪽에서 플레이리스트를 고르면 곡이 여기 나옵니다.",
queueEmpty:"선택한 플레이어의 Queue가 비어 있습니다. 재생목록을 재생하세요.",
playlistsEmpty:"이 LMS에서 플레이리스트를 찾지 못했습니다.",
cliPort:"9090은 LMS CLI 포트예요. 웹 포트는 보통 9000이에요: ",
emptyAddr:"LMS 주소를 먼저 넣어 주세요 (예: 192.168.0.84).",
plNew:"새로 만들기",plRename:"이름 변경",plDelete:"삭제",plRescan:"플레이리스트 폴더 다시 스캔",
libRescan:"라이브러리 다시 스캔",back:"← 뒤로",askPlName:"플레이리스트 이름",askRename:"새 이름",
askAddTo:"넣을 플레이리스트 이름 (없으면 만듭니다)",
confirmDelete:(n)=>`플레이리스트 "${n}"을(를) 삭제할까요?`,
tipServer:"LMS 주소, 예: 192.168.0.84 (9000 포트 자동) 또는 host:9000/material",
tipAuth:"LMS 인증을 켠 경우에만. 보통은 비워 두세요.",
tipConnect:"LMS에 연결 (자동 연결 안 함)",
tipPlayer:"조작할 플레이어 — 명령은 이 플레이어에만 갑니다",
tipTheme:"테마",tipLang:"언어",
tipLoadPlay:"재생목록 전체를 플레이어 Queue로 보내 재생",
tipPrev:"이전 곡",tipNext:"다음 곡",tipStop:"정지",tipPlayPause:"재생 / 일시정지",
tipSeek:"위치 이동",tipVolume:"볼륨",tipShuffle:"셔플",tipRepeat:"반복: 끔 / 전체 / 한 곡",
tipFav:"즐겨찾기",tipPlaylistRow:"클릭: 곡 보기 · 더블클릭: 전부 재생",
tipTrackRow:"더블클릭: 이 곡부터 재생목록 전체 재생",
tipQueueRow:"클릭: 이 곡 재생 (Queue 전체·같은 순서)"}};
const $=(id)=>document.getElementById(id);
const state={settings:{server_url:"",user:"",pass:"",theme:"caramel",lang:"en",
selected_player_id:"",selected_player_name:""},connected:false,server:"",players:[],
tab:"playlists",playlists:[],playlistMsg:"",chosenPlaylist:null,genres:[],
folderStack:[],folderItems:null,tracks:[],tracksName:"",tracksKind:"",
libraryOffset:0,libraryTotal:0,libraryHasMore:false,queue:[],status:null,
favIds:new Set(),pollTimer:null,pollBusy:false,queueBusy:false,lastQueueKey:"",
shownTime:0,seeking:false};
const t=()=>I18N[state.settings.lang]||I18N.en;
function fmtTime(sec){if(!isFinite(sec)||sec<0)return"--:--";
const s=Math.round(sec),h=Math.floor(s/3600),m=Math.floor((s%3600)/60),r=s%60;
return h>0?`${h}:${String(m).padStart(2,"0")}:${String(r).padStart(2,"0")}`
:`${m}:${String(r).padStart(2,"0")}`;}
/* Same rules as original normalize_base+lms_base / core normalize. */
function normalizeServer(input){
let u=String(input||"").trim().replace(/^"+|"+$/g,"").trim();
if(!u)return"";
u=u.split(/[?#]/)[0];
if(u.startsWith("//"))u="http:"+u;else if(!u.includes("://"))u="http://"+u;
u=u.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:/,m=>m.toLowerCase());
u=u.replace(/\/+$/,"");
for(;;){const m=/\/(jsonrpc\.js|index\.html|material|default)$/i.exec(u);
if(!m)break;u=u.slice(0,u.length-m[0].length).replace(/\/+$/,"");}
const m=/^(https?:\/\/[^/]+)(\/.*)?$/i.exec(u);
if(m&&!/:\d+$/.test(m[1]))u=m[1]+":9000"+(m[2]||"");
return u;}
function coverUrl(track){if(!track||DEMO)return"";
const id=(track.coverArt&&track.coverArt!=="0")?track.coverArt
:(/^\d+$/.test(String(track.id||""))?String(track.id):"");
return id?`${state.server}/music/${encodeURIComponent(id)}/cover.jpg`:"";}
function trackKey(track){return String(track.id||track.path||"");}
async function loadSettings(){
if(invoke&&!DEMO){try{state.settings=await invoke("get_settings");}catch(e){}}
if(DEMO)state.settings={server_url:"192.168.0.84",user:"",pass:"",theme:"caramel",
lang:"ko",selected_player_id:"",selected_player_name:""};
document.documentElement.dataset.theme=state.settings.theme;
$("server").value=state.settings.server_url||"";
$("user").value=state.settings.user||"";$("pass").value=state.settings.pass||"";
$("theme").value=state.settings.theme;$("lang").value=state.settings.lang;
applyLang();}
async function saveSettings(){
state.settings.server_url=$("server").value.trim();
state.settings.user=$("user").value.trim();state.settings.pass=$("pass").value;
if(invoke&&!DEMO){try{state.settings=await invoke("save_settings",{settings:state.settings});}
catch(e){window.OMAProgress.toast(String(e),"fail","Settings / 설정");}}}
function applyLang(){const L=t();
$("connect").textContent=state.connected?L.reconnect:L.connect;
$("hLeft").textContent=L.left;$("hTracks").textContent=L.tracks;
$("hQueue").textContent=L.queue;$("loadPlay").textContent=L.loadPlay;
$("moreTracks").textContent=L.more;
const tabNames={playlists:L.playlists,library:L.library,genres:L.genres,
folders:L.folders,favorites:L.favorites};
document.querySelectorAll("#leftTabs button").forEach(b=>{
b.textContent=tabNames[b.dataset.tab];
b.classList.toggle("sel",b.dataset.tab===state.tab);});
$("plNew").textContent=L.plNew;$("plRename").textContent=L.plRename;
$("plDelete").textContent=L.plDelete;$("plRescan").textContent=L.plRescan;
$("libRescan").textContent=L.libRescan;$("folderBack").textContent=L.back;
document.querySelectorAll("[data-tip-key]").forEach(el=>{
el.dataset.tip=L[el.dataset.tipKey]||"";});
renderLeft();renderTracks();renderQueue();renderNow();
if(!state.connected)setConn("",L.notConnected);}
const tooltip=$("tooltip");let tipTimer=null;
document.addEventListener("mouseover",(e)=>{
const el=e.target.closest("[data-tip]");clearTimeout(tipTimer);
if(!el||!el.dataset.tip){tooltip.classList.remove("show");return;}
tipTimer=setTimeout(()=>{tooltip.textContent=el.dataset.tip;
const r=el.getBoundingClientRect();
tooltip.style.left=Math.max(6,Math.min(r.left,innerWidth-330))+"px";
tooltip.style.top=(r.bottom+6)+"px";tooltip.classList.add("show");},150);});
document.addEventListener("mouseout",()=>{
clearTimeout(tipTimer);tooltip.classList.remove("show");});
function setConn(kind,text){$("connDot").className="dot"+(kind?" "+kind:"");
$("connText").textContent=text;$("connText").dataset.tip=text;}
function selectedPlayerId(){return $("player").value||"";}
async function cmd(action,params){
if(DEMO)return demoCmd(action,params||{});
const p=Object.assign({},params||{});
const pid=selectedPlayerId();
if(pid&&!p.player)p.player=pid; // "" = Rust auto-pick
const req={kind:"lms",url:state.server,user:$("user").value.trim(),
pass:$("pass").value,action,params:p};
const text=await invoke("lms_server_cmd",{reqJson:JSON.stringify(req)});
return JSON.parse(text);}
function fail(e,job){setConn("err",String(e));
if(job)job.fail(String(e));
else window.OMAProgress.toast(String(e),"fail","LMS");}
function fillPlayers(players){state.players=players||[];
const sel=$("player");sel.innerHTML="";
const auto=document.createElement("option");
auto.value="";auto.textContent=t().autoPlayer;sel.appendChild(auto);
let found=false;
for(const p of state.players){const o=document.createElement("option");
o.value=p.id;o.dataset.name=p.name||"";
o.textContent=(p.name||p.id)+(Number(p.connected)?"":t().offline)
+(Number(p.power)?"":t().off);
if(o.value===state.settings.selected_player_id)found=true;
sel.appendChild(o);}
if(state.settings.selected_player_id&&!found){
const o=document.createElement("option");
o.value=state.settings.selected_player_id;
o.dataset.name=state.settings.selected_player_name||"";
o.textContent=(state.settings.selected_player_name||o.value)+" (saved)";
sel.appendChild(o);}
sel.value=state.settings.selected_player_id||"";}
async function connect(){
const server=normalizeServer($("server").value);
if(!server){setConn("err",t().emptyAddr);return;}
if(/:9090(\/|$)/.test(server)){setConn("err",t().cliPort+server);return;}
state.server=server;$("server").value=server;
setConn("",t().connecting);
const job=window.OMAProgress.start(t().connect,server);
job.progress(0,3,server);
let test;
try{test=await cmd("test",{});}
catch(e){state.connected=false;fail(e,job);applyLang();return;}
state.connected=true;fillPlayers(test.players||[]);
job.progress(1,3,test.message||"");
await saveSettings();
setConn(state.players.length?"on":"err",test.message||t().noPlayers);
$("connect").textContent=t().reconnect;
/* Playlists failing must not kill a working connection (v3 bug). */
try{await loadPlaylists();job.progress(2,3,state.playlistMsg);}
catch(e){state.playlists=[];state.playlistMsg=String(e);
job.progress(2,3,String(e));}
renderLeft();
try{await refreshQueue();}catch(e){}
job.progress(3,3,"");job.done(test.message||server);
startPolling();await pollOnce();}
async function loadPlaylists(){
const r=await cmd("playlists",{});
state.playlists=r.playlists||[];state.playlistMsg=r.message||"";
$("leftInfo").textContent=state.tab==="playlists"?state.playlistMsg:"";
$("leftInfo").dataset.tip=state.playlistMsg;return r;}
function startPolling(){stopPolling();
state.pollTimer=setInterval(pollOnce,1000);}
function stopPolling(){if(state.pollTimer)clearInterval(state.pollTimer);
state.pollTimer=null;}
/* Light status poll, busy-guarded (original). v3 polled the whole
   500-track queue every second with no guard and piled up. */
async function pollOnce(){
if(!state.connected||state.pollBusy)return;
state.pollBusy=true;
try{const st=await cmd("status",{});
state.status=st;state.shownTime=st.elapsed||0;
renderNow();renderQueueHead();
const key=[st.playerId,st.index,st.queueLength,st.currentId].join("|");
if(key!==state.lastQueueKey){state.lastQueueKey=key;
refreshQueue().catch(()=>{});}
}catch(e){setConn("err",String(e));}
finally{state.pollBusy=false;}}
async function refreshQueue(){
if(state.queueBusy)return;state.queueBusy=true;
try{const r=await cmd("queue",{});
state.queue=r.tracks||[];renderQueue();}
finally{state.queueBusy=false;}}
function el(tag,cls,text){const n=document.createElement(tag);
if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
function thumb(track){const box=el("div","thumb","♪");
const url=coverUrl(track);
if(url){const img=document.createElement("img");
img.loading="lazy";img.src=url;img.onerror=()=>img.remove();
box.textContent="";box.appendChild(img);}return box;}
function trackRow(track,index,acts){
const row=el("div","row");
row.appendChild(el("span","idx",String(index+1)));
row.appendChild(thumb(track));
const meta=el("div","meta");
meta.appendChild(el("div","t",track.title||"—"));
meta.appendChild(el("div","s",
[track.artist,track.album,track.genre].filter(Boolean).join(" · ")));
row.appendChild(meta);
if(acts)row.appendChild(acts);
row.appendChild(el("span","dur",fmtTime(track.duration)));
return row;}
function actBtn(label,tip,fn){const b=el("button","",label);
b.dataset.tip=tip;
b.addEventListener("click",async(e)=>{e.stopPropagation();await fn();});
b.addEventListener("dblclick",(e)=>e.stopPropagation());return b;}
function trackActs(track,index,inPlaylist){
const box=el("div","acts");
const fav=state.favIds.has(trackKey(track));
box.appendChild(actBtn(fav?"♥":"♡",t().tipFav,async()=>{
try{await cmd("set_favorite",{trackId:trackKey(track),on:!fav});
if(fav)state.favIds.delete(trackKey(track));
else state.favIds.add(trackKey(track));
renderTracks();renderQueue();}catch(e){fail(e);}}));
box.appendChild(actBtn("+",t().askAddTo,async()=>{
const name=prompt(t().askAddTo,state.chosenPlaylist?state.chosenPlaylist.name:"");
if(!name)return;
try{const r=await cmd("add_to_playlist",{id:name,trackIds:[trackKey(track)]});
window.OMAProgress.toast(`${name} +${r.added||1}`,"done",t().playlists);
await loadPlaylists();renderLeft();}catch(e){fail(e);}}));
if(inPlaylist&&state.chosenPlaylist){
box.appendChild(actBtn("✕",t().plDelete,async()=>{
try{await cmd("remove_from_playlist",{id:state.chosenPlaylist.id,index});
await choosePlaylist(state.chosenPlaylist,true);}catch(e){fail(e);}}));}
return box;}
function renderLeft(){
document.querySelectorAll("#leftTabs button").forEach(b=>
b.classList.toggle("sel",b.dataset.tab===state.tab));
const isPl=state.tab==="playlists";
$("plNew").hidden=$("plRename").hidden=$("plDelete").hidden=$("plRescan").hidden=!isPl;
$("libRescan").hidden=state.tab!=="library";
$("folderBack").hidden=!(state.tab==="folders"&&state.folderStack.length);
const box=$("leftList");box.innerHTML="";
if(!state.connected){box.appendChild(el("div","empty",t().notConnected));return;}
if(state.tab==="playlists"){
$("leftInfo").textContent=state.playlistMsg;
if(!state.playlists.length){
box.appendChild(el("div","empty",state.playlistMsg||t().playlistsEmpty));return;}
for(const pl of state.playlists){
const row=el("div","row"+
(state.chosenPlaylist&&state.chosenPlaylist.id===pl.id?" sel":""));
row.dataset.tip=t().tipPlaylistRow;
const meta=el("div","meta");meta.appendChild(el("div","t",pl.name));
row.appendChild(meta);
if(pl.count!=null)row.appendChild(el("span","cnt",String(pl.count)));
row.addEventListener("click",()=>choosePlaylist(pl));
row.addEventListener("dblclick",async()=>{
await choosePlaylist(pl);await playTracks(state.tracks,0);});
box.appendChild(row);}
}else if(state.tab==="library"){
const row=el("div","row"+(state.tracksKind==="library"?" sel":""));
const meta=el("div","meta");
meta.appendChild(el("div","t",t().allSongs));
meta.appendChild(el("div","s",
state.libraryTotal?`${state.tracks.length} / ${state.libraryTotal}`:""));
row.appendChild(meta);
row.addEventListener("click",()=>loadLibrary(0));
box.appendChild(row);
}else if(state.tab==="genres"){
if(!state.genres.length){box.appendChild(el("div","empty","…"));return;}
for(const g of state.genres){
const row=el("div","row");const meta=el("div","meta");
meta.appendChild(el("div","t",g.name));row.appendChild(meta);
row.addEventListener("click",()=>loadGenre(g));
box.appendChild(row);}
}else if(state.tab==="folders"){
const items=state.folderItems;
if(!items){box.appendChild(el("div","empty","…"));return;}
for(const f of items.folders||[]){
const row=el("div","row");const meta=el("div","meta");
meta.appendChild(el("div","t","📁 "+f.name));row.appendChild(meta);
row.addEventListener("click",()=>loadFolder(f.id,f.name,true));
box.appendChild(row);}
for(const pl of items.playlists||[]){
const row=el("div","row");const meta=el("div","meta");
meta.appendChild(el("div","t","♪ "+pl.name));row.appendChild(meta);
row.addEventListener("click",()=>choosePlaylist(pl));
box.appendChild(row);}
}else if(state.tab==="favorites"){
const row=el("div","row"+(state.tracksKind==="favorites"?" sel":""));
const meta=el("div","meta");
meta.appendChild(el("div","t","♥ "+t().favorites));row.appendChild(meta);
row.addEventListener("click",loadFavorites);
box.appendChild(row);}}
function setTracks(kind,name,tracks){
state.tracksKind=kind;state.tracksName=name;state.tracks=tracks||[];
$("tracksName").textContent=name;
$("loadPlay").disabled=!state.tracks.length;
$("moreTracks").hidden=!(kind==="library"&&state.libraryHasMore);
renderTracks();renderLeft();}
function renderTracks(){
const box=$("tracks");box.innerHTML="";
if(!state.tracks.length){
box.appendChild(el("div","empty",
state.connected?t().pickPlaylist:t().notConnected));return;}
const inPl=state.tracksKind==="playlist";
state.tracks.forEach((track,idx)=>{
const row=trackRow(track,idx,trackActs(track,idx,inPl));
row.dataset.tip=t().tipTrackRow;
if(state.status&&trackKey(track)===String(state.status.currentId||""))
row.classList.add("playing");
row.addEventListener("dblclick",()=>playTracks(state.tracks,idx));
box.appendChild(row);});}
function renderQueueHead(){const st=state.status;
$("queueInfo").textContent=st&&st.queueLength
?`${(st.index||0)+1} / ${st.queueLength}`:"";}
function renderQueue(){renderQueueHead();
const box=$("queue");box.innerHTML="";
if(!state.queue.length){
box.appendChild(el("div","empty",
state.connected?t().queueEmpty:t().notConnected));return;}
const cur=state.status?state.status.index:-1;
state.queue.forEach((track,idx)=>{
const acts=el("div","acts");
acts.appendChild(actBtn("↑","move_queue",async()=>{
if(idx===0)return;
try{await cmd("move_queue",{from:idx,to:idx-1});
await refreshQueue();await pollOnce();}catch(e){fail(e);}}));
acts.appendChild(actBtn("↓","move_queue",async()=>{
if(idx>=state.queue.length-1)return;
try{await cmd("move_queue",{from:idx,to:idx+1});
await refreshQueue();await pollOnce();}catch(e){fail(e);}}));
const row=trackRow(track,idx,acts);
row.dataset.tip=t().tipQueueRow;
if(idx===cur)row.classList.add("playing");
row.addEventListener("click",()=>playTracks(state.queue,idx));
box.appendChild(row);});
const playing=box.querySelector(".row.playing");
if(playing)playing.scrollIntoView({block:"nearest"});}
function renderNow(){const st=state.status,cur=st&&st.current;
$("nowTitle").textContent=cur?cur.title:"—";
$("nowSub").textContent=cur
?[cur.artist,cur.album,st.playerName].filter(Boolean).join(" · "):"";
$("playPause").textContent=st&&st.state==="play"?"⏸":"▶";
$("shuffle").classList.toggle("on",!!(st&&st.random));
const rep=st?(st.single?1:(st.repeat?2:0)):0;
$("repeat").classList.toggle("on",rep!==0);
$("repeat").textContent=rep===1?"🔂":"🔁";
const img=$("coverImg"),url=coverUrl(cur);
if(url){if(img.dataset.src!==url){img.dataset.src=url;img.src=url;}
img.style.display="block";img.onerror=()=>{img.style.display="none";};}
else{img.style.display="none";img.dataset.src="";}
if(st&&document.activeElement!==$("volume")){
$("volume").value=st.volume||0;$("volVal").textContent=st.volume||0;}
renderProgress();}
function renderProgress(){
const dur=state.status?state.status.duration||0:0;
$("timeCur").textContent=fmtTime(state.shownTime);
$("timeDur").textContent=fmtTime(dur);
if(!state.seeking)
$("progress").value=dur>0?Math.min(1000,Math.round(state.shownTime/dur*1000)):0;}
setInterval(()=>{const st=state.status;
if(st&&st.state==="play"&&!state.seeking){
state.shownTime+=0.25;
if(st.duration>0)state.shownTime=Math.min(state.shownTime,st.duration);
renderProgress();}},250);
async function choosePlaylist(pl,keepTab){
state.chosenPlaylist=pl;
if(!keepTab&&state.tab!=="playlists")state.tab="playlists";
renderLeft();
const job=window.OMAProgress.start(t().tracks,pl.name);
try{const r=await cmd("playlist_tracks",
{id:pl.id,playlistId:pl.id,name:pl.name,limit:5000});
setTracks("playlist",pl.name,r.tracks||[]);
job.done(`${state.tracks.length} · ${pl.name}`);}
catch(e){setTracks("playlist",pl.name,[]);fail(e,job);}}
async function loadLibrary(offset){
const job=window.OMAProgress.start(t().library,t().allSongs);
try{const r=await cmd("library",{offset,limit:500});
state.libraryTotal=r.total||0;state.libraryHasMore=!!r.hasMore;
state.libraryOffset=r.nextOffset||offset+(r.tracks||[]).length;
const tracks=offset===0?(r.tracks||[]):state.tracks.concat(r.tracks||[]);
setTracks("library",t().allSongs,tracks);
job.done(`${tracks.length} / ${state.libraryTotal}`);}
catch(e){fail(e,job);}}
async function loadGenres(){
try{const r=await cmd("genres",{});state.genres=r.genres||[];}
catch(e){state.genres=[];fail(e);}renderLeft();}
async function loadGenre(g){
const job=window.OMAProgress.start(t().genres,g.name);
try{const r=await cmd("genre_tracks",{id:g.id,genre:g.name,name:g.name});
setTracks("genre",g.name,r.tracks||[]);
job.done(`${state.tracks.length} · ${g.name}`);}
catch(e){fail(e,job);}}
async function loadFolder(id,name,push){
const job=window.OMAProgress.start(t().folders,name||"");
try{const r=await cmd("folders",{id:id||""});
if(push)state.folderStack.push({id:id||"",name:name||""});
state.folderItems=r;
if((r.tracks||[]).length)setTracks("folder",name||t().folders,r.tracks);
renderLeft();job.done(name||t().folders);}
catch(e){fail(e,job);}}
async function loadFavorites(){
const job=window.OMAProgress.start(t().favorites,"");
try{const r=await cmd("favorites",{});
state.favIds=new Set((r.ids||[]).map(String));
setTracks("favorites",t().favorites,r.tracks||[]);
job.done(`${state.tracks.length}`);}
catch(e){fail(e,job);}}
/* Whole list -> player queue, same songs/order (original play). */
async function playTracks(tracks,index){
if(!tracks.length)return;
const job=window.OMAProgress.start(t().loadPlay,
tracks[index]?tracks[index].title:"");
try{const r=await cmd("play",{queue:tracks.map(trackKey),index});
state.status=r;state.shownTime=r.elapsed||0;state.lastQueueKey="";
await refreshQueue();renderNow();renderQueue();
job.done(`${(r.index||0)+1} / ${r.queueLength||tracks.length}`
+(r.playerName?" · "+r.playerName:""));
startPolling();}
catch(e){fail(e,job);}}
async function simpleCmd(action,params){
try{const r=await cmd(action,params||{});
if(r&&r.state!==undefined){state.status=r;state.shownTime=r.elapsed||0;}
renderNow();renderQueue();await pollOnce();}
catch(e){fail(e);}}
$("connect").addEventListener("click",connect);
$("server").addEventListener("keydown",(e)=>{if(e.key==="Enter")connect();});
$("server").addEventListener("change",saveSettings);
$("user").addEventListener("change",saveSettings);
$("pass").addEventListener("change",saveSettings);
$("player").addEventListener("change",async()=>{
const sel=$("player");
state.settings.selected_player_id=sel.value;
state.settings.selected_player_name=
sel.selectedIndex>=0?(sel.options[sel.selectedIndex].dataset.name||""):"";
state.status=null;state.queue=[];state.lastQueueKey="";
renderQueue();renderNow();await saveSettings();await pollOnce();});
document.querySelectorAll("#leftTabs button").forEach(b=>{
b.addEventListener("click",async()=>{
state.tab=b.dataset.tab;renderLeft();
if(!state.connected)return;
if(state.tab==="playlists"){try{await loadPlaylists();}catch(e){fail(e);}renderLeft();}
if(state.tab==="library"&&state.tracksKind!=="library")loadLibrary(0);
if(state.tab==="genres"&&!state.genres.length)loadGenres();
if(state.tab==="folders"&&!state.folderItems)loadFolder("","",false);
if(state.tab==="favorites")loadFavorites();});});
$("loadPlay").addEventListener("click",()=>playTracks(state.tracks,0));
$("moreTracks").addEventListener("click",()=>loadLibrary(state.libraryOffset));
$("plNew").addEventListener("click",async()=>{
const name=prompt(t().askPlName,"");if(!name)return;
try{await cmd("create_playlist",{name});
await loadPlaylists();renderLeft();}catch(e){fail(e);}});
$("plRename").addEventListener("click",async()=>{
if(!state.chosenPlaylist)return;
const name=prompt(t().askRename,state.chosenPlaylist.name);if(!name)return;
try{const r=await cmd("rename_playlist",{id:state.chosenPlaylist.id,name});
state.chosenPlaylist={id:r.id||state.chosenPlaylist.id,name};
await loadPlaylists();renderLeft();$("tracksName").textContent=name;}
catch(e){fail(e);}});
$("plDelete").addEventListener("click",async()=>{
if(!state.chosenPlaylist)return;
if(!confirm(t().confirmDelete(state.chosenPlaylist.name)))return;
try{await cmd("delete_playlist",
{id:state.chosenPlaylist.id,name:state.chosenPlaylist.name});
state.chosenPlaylist=null;setTracks("","",[]);
await loadPlaylists();renderLeft();}catch(e){fail(e);}});
$("plRescan").addEventListener("click",async()=>{
const job=window.OMAProgress.start(t().plRescan,"");
try{const r=await cmd("rescan_playlists",{});
job.done(r.message||"");
setTimeout(async()=>{try{await loadPlaylists();renderLeft();}catch(e){}},3000);}
catch(e){fail(e,job);}});
$("libRescan").addEventListener("click",async()=>{
try{const r=await cmd("rescan",{});
window.OMAProgress.toast(r.message||"","done",t().library);}
catch(e){fail(e);}});
$("folderBack").addEventListener("click",async()=>{
state.folderStack.pop();
const top=state.folderStack[state.folderStack.length-1];
await loadFolder(top?top.id:"",top?top.name:"",false);});
$("playPause").addEventListener("click",()=>{
const playing=state.status&&state.status.state==="play";
simpleCmd("pause",{on:!!playing});});
$("stop").addEventListener("click",()=>simpleCmd("stop",{}));
$("next").addEventListener("click",()=>simpleCmd("next",{}));
$("prev").addEventListener("click",()=>simpleCmd("prev",{}));
$("shuffle").addEventListener("click",()=>{
simpleCmd("modes",{random:!(state.status&&state.status.random)});});
$("repeat").addEventListener("click",()=>{
const st=state.status;
const cur=st?(st.single?1:(st.repeat?2:0)):0;
const next=(cur+1)%3;
simpleCmd("modes",{single:next===1,repeat:next===2});});
$("favNow").addEventListener("click",async()=>{
const cur=state.status&&state.status.current;if(!cur)return;
const on=!state.favIds.has(trackKey(cur));
try{await cmd("set_favorite",{trackId:trackKey(cur),on});
if(on)state.favIds.add(trackKey(cur));
else state.favIds.delete(trackKey(cur));
renderTracks();}catch(e){fail(e);}});
let volTimer=null;
$("volume").addEventListener("input",()=>{
$("volVal").textContent=$("volume").value;
clearTimeout(volTimer);
volTimer=setTimeout(()=>simpleCmd("volume",
{volume:Number($("volume").value)}),250);});
$("progress").addEventListener("input",()=>{state.seeking=true;});
$("progress").addEventListener("change",async()=>{
const dur=state.status?state.status.duration||0:0;
state.seeking=false;
if(dur>0){const target=Number($("progress").value)/1000*dur;
state.shownTime=target;await simpleCmd("seek",{seconds:target});}});
$("theme").addEventListener("change",async()=>{
state.settings.theme=$("theme").value;
document.documentElement.dataset.theme=state.settings.theme;
await saveSettings();});
$("lang").addEventListener("change",async()=>{
state.settings.lang=$("lang").value;
await saveSettings();applyLang();});
/* DEMO (?demo=1) */
const DEMO_SONGS=[["Homeward Bound","Cameron Whitcomb","Quitter",187],
["Run by the River","Ali Gilbert","River Songs",203],
["I See Country","Ian Munsick","White Buffalo",176],
["Texas Sky","Giovannie","El Chivo",211]];
const demoTracks=DEMO_SONGS.map((s,i)=>({id:String(i+1),title:s[0],
artist:s[1],album:s[2],genre:"Country",year:2024,duration:s[3],
path:"/music/"+(i+1)+".flac",coverArt:String(90+i),albumId:"1"}));
const demo={index:1,time:42,volume:55,state:"play",queue:demoTracks};
function demoStatus(){const cur=demo.queue[demo.index];
return{state:demo.state,current:cur,currentId:cur?cur.id:"",
index:demo.index,elapsed:demo.time,duration:cur?cur.duration:0,
volume:demo.volume,queueLength:demo.queue.length,random:false,
repeat:false,single:false,playerId:"aa:03",playerName:"Living Room",power:true};}
function demoCmd(action,p){
if(action==="test")return{ok:true,version:"8.5",
message:"LMS 8.5 · 곡 1000개 · 플레이어 2대 (Living Room, Kitchen)",
players:[{id:"aa:03",name:"Living Room",model:"squeezelite",connected:1,power:1},
{id:"aa:02",name:"Kitchen",model:"squeezelite",connected:1,power:0}]};
if(action==="playlists")return{count:2,message:"LMS 플레이리스트 2개",
playlists:[{id:"file:/music/Playlists/Morning.m3u",name:"Morning",count:4},
{id:"123",name:"Country Rock",count:4}]};
if(action==="playlist_tracks"||action==="library"||action==="favorites")
return{tracks:demoTracks,count:demoTracks.length,total:demoTracks.length,
hasMore:false,nextOffset:demoTracks.length,ids:["2"]};
if(action==="genres")return{genres:[{id:"1",name:"Country",count:0}],count:1};
if(action==="genre_tracks")return{tracks:demoTracks,count:demoTracks.length};
if(action==="folders")return{path:"",
folders:[{id:"9",name:"Playlists",path:"9"}],playlists:[],tracks:[],count:0};
if(action==="queue")return{tracks:demo.queue,count:demo.queue.length};
if(action==="status")return demoStatus();
if(action==="play"){demo.index=p.index||0;demo.time=0;demo.state="play";return demoStatus();}
if(action==="pause"){demo.state=p.on?"pause":"play";return demoStatus();}
if(action==="stop"){demo.state="stop";return demoStatus();}
if(action==="next"){demo.index=Math.min(demo.index+1,demo.queue.length-1);demo.time=0;return demoStatus();}
if(action==="prev"){demo.index=Math.max(demo.index-1,0);demo.time=0;return demoStatus();}
if(action==="seek"){demo.time=p.seconds||0;return demoStatus();}
if(action==="volume"){demo.volume=p.volume;return demoStatus();}
if(action==="modes"||action==="move_queue")return demoStatus();
return{ok:true};}
if(DEMO)setInterval(()=>{if(demo.state==="play")demo.time+=1;},1000);
for(const name of THEMES){const opt=document.createElement("option");
opt.value=name;opt.textContent=name;$("theme").appendChild(opt);}
loadSettings().then(async()=>{
if(DEMO){await connect();
if(state.playlists.length)await choosePlaylist(state.playlists[0]);}
/* Real run: do NOT auto-connect. */});
