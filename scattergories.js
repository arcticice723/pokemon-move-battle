"use strict";
const $=id=>document.getElementById(id);
const socket=io({\n  path: location.hostname.endsWith(".vercel.app") ? "/api/scatter/socket.io" : "/socket.io",\n  transports:["websocket"],\n  timeout:8000\n});
const storageKey="nexusScatterSession";
let mode="local", state=null,token="",saveTimer=null,serverOffset=0;
const show=(id,visible)=>$(id).hidden=!visible;
function message(s){$("feedback").textContent=s||"";}
function session(){try{return JSON.parse(sessionStorage.getItem(storageKey)||"null");}catch{return null;}}
function clearSession(){sessionStorage.removeItem(storageKey);state=null;token="";show("menu",true);show("game",false);}
function identity(){return $("playerName").value.trim();}
function setMode(next){
 mode=next;
 $("localMode").classList.toggle("secondary",mode!=="local");
 $("onlineMode").classList.toggle("secondary",mode!=="online");
 $("modeHelp").textContent=mode==="local"
 ? "Local: each person joins the same room from their own phone or computer. All devices need access to the Nexus server."
 : "Online: share the five-digit code with friends anywhere. Everyone needs an internet connection and a live Nexus game server.";
}
$("localMode").onclick=()=>setMode("local");
$("onlineMode").onclick=()=>setMode("online");
function request(event,payload){
 if(!socket.connected){message("Not connected to the game server. Check your connection.");return;}
 socket.emit(event,payload);
}
$("create").onclick=()=>{
 if(!identity())return message("Enter your player name.");
 request("scatterCreate",{mode,name:identity()});
};
$("join").onclick=()=>{
 if(!identity())return message("Enter your player name.");
 const code=$("joinCode").value.trim();
 if(!/^\d{5}$/.test(code))return message("Enter a five-digit room code.");
 request("scatterJoin",{code,name:identity()});
};
$("joinCode").addEventListener("keydown",e=>{if(e.key==="Enter")$("join").click();});
$("leave").onclick=()=>{request("scatterLeave");clearSession();message("You left the room.");};
$("copy").onclick=async()=>{
 const link=new URL("/scattergories?room="+state.code,location.origin).href;
 try{await navigator.clipboard.writeText(link);message("Invite link copied.");}
 catch{message("Invite: "+link);}
};
$("duration").onchange=()=>request("scatterSettings",{duration:Number($("duration").value)});
$("start").onclick=()=>request("scatterStart");
$("next").onclick=()=>request("scatterStart");
function saveAnswers(submit=false){
 if(!state||state.phase!=="playing")return;
 const values=Array.from($("questions").querySelectorAll("input"),input=>input.value);
 request("scatterAnswers",{answers:values,submit});
}
$("answerForm").onsubmit=e=>{e.preventDefault();saveAnswers(true);};
function renderQuestions(){
 const focus=document.activeElement;
 const focusedIndex=focus?.dataset?.index;
 const caret=focusedIndex!==undefined ? focus.selectionStart : null;
 $("questions").replaceChildren(...state.categories.map((category,i)=>{
   const label=document.createElement("label");label.className="category-input";
   const span=document.createElement("span");span.textContent=(i+1)+". "+category;
   const input=document.createElement("input");input.maxLength=80;input.dataset.index=String(i);
   input.placeholder=state.letter+"…";input.autocomplete="off";input.value=state.answers[i]||"";
   input.disabled=!!state.players.find(p=>p.id===socket.id)?.submitted;
   input.addEventListener("input",()=>{
     clearTimeout(saveTimer);saveTimer=setTimeout(()=>saveAnswers(false),450);
   });
   label.append(span,input);return label;
 }));
 if(focusedIndex!==undefined){
   const next=$("questions").querySelector('[data-index="'+focusedIndex+'"]');
   if(next&&!next.disabled){next.focus();if(caret!==null)next.setSelectionRange(caret,caret);}
 }
}
function renderResults(){
 $("resultRows").replaceChildren(...state.results.map(result=>{
   const wrap=document.createElement("section");wrap.className="result-category";
   const h=document.createElement("h3");h.textContent=result.category;wrap.append(h);
   for(const entry of result.entries){
     const p=document.createElement("p");p.className="result-entry";
     const name=document.createElement("span");name.textContent=entry.name+": ";
     const answer=document.createElement("strong");answer.textContent=entry.answer||"(no answer)";
     const score=document.createElement("span");score.textContent=" · "+(entry.points?"+1":"0")+" ("+entry.reason+")";
     p.append(name,answer,score);wrap.append(p);
   }
   return wrap;
 }));
}
function render(){
 if(!state)return;
 show("menu",false);show("game",true);
 $("modeLabel").textContent=state.mode==="local"?"Local":"Online";
 $("gameTitle").textContent=state.phase==="lobby"?"Waiting for players":state.phase==="playing"?"Time to think!":"Round complete";
 $("roomLabel").textContent=state.players.length+" of 8 players";
 $("code").textContent=state.code;
 show("lobby",state.phase==="lobby");
 show("play",state.phase==="playing");
 show("results",state.phase==="results");
 const isHost=state.hostId===socket.id;
 $("duration").value=String(state.duration);
 $("duration").disabled=!isHost;
 $("start").hidden=!isHost;
 $("start").disabled=state.players.length<2||state.players.some(p=>!p.connected);
 $("next").hidden=!isHost;
 $("players").replaceChildren(...state.players.map(p=>{
   const row=document.createElement("div");row.className="player-row";
   const name=document.createElement("span");name.textContent=p.name+(p.id===state.hostId?" · Host":"")+(!p.connected?" · disconnected":p.submitted&&state.phase==="playing"?" · submitted":"");
   const score=document.createElement("strong");score.textContent=p.score+" pts";
   row.append(name,score);return row;
 }));
 if(state.phase==="playing"){
   $("roundNumber").textContent=state.round;
   $("letter").textContent=state.letter;$("letterHint").textContent=state.letter;
   const mine=state.players.find(p=>p.id===socket.id);
   renderQuestions();
   $("submit").disabled=!!mine?.submitted;
   show("submitted",!!mine?.submitted);
 } else if(state.phase==="results")renderResults();
 tick();
}
function tick(){
 if(!state||state.phase!=="playing"){$("timer").textContent="";return;}
 const remaining=Math.max(0,Math.ceil((state.deadline-Date.now()-serverOffset)/1000));
 $("timer").textContent=remaining+"s";
}
setInterval(tick,250);
socket.on("connect",()=>{
 const saved=session();
 if(saved){request("scatterResume",saved);}
});
socket.on("scatterJoined",data=>{
 token=data.token;
 sessionStorage.setItem(storageKey,JSON.stringify({code:data.code,token}));
 history.replaceState(null,"","/scattergories?room="+encodeURIComponent(data.code));
 message("");
});
socket.on("scatterState",next=>{
 const previous=state;
 if(previous?.phase==="playing"&&next.phase==="playing"&&previous.round===next.round){
   const mine=previous.players.find(p=>p.id===socket.id);
   if(mine&&!mine.submitted){
     const inputs=$("questions").querySelectorAll("input");
     if(inputs.length===next.categories.length)next.answers=Array.from(inputs,x=>x.value);
   }
 }
 state=next;clearTimeout(saveTimer);render();
});
socket.on("scatterError",message);
socket.on("scatterResumeFailed",()=>{clearSession();message("Your previous room is no longer available.");});
socket.on("scatterSessionMoved",()=>{clearSession();message("This session was opened on another device.");});
socket.on("disconnect",()=>message("Connection lost. Trying to reconnect…"));\nsocket.on("connect_error",()=>message("Unable to connect to the multiplayer server. Please try again or check the deployment."));
const room=new URLSearchParams(location.search).get("room");
if(room&&/^\d{5}$/.test(room)){$("joinCode").value=room;}
if(!session()){show("menu",true);show("game",false);}
