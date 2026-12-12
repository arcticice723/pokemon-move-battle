"use strict";
const crypto = require("crypto");
const CATEGORIES = [
  "Animals","Cities","Countries","Foods","Fruits or vegetables","Movies","TV shows","Video games",
  "Fictional characters","Celebrities","Songs","Musical artists","Sports","Things at school",
  "Things in a kitchen","Things you wear","Things outdoors","Things in space","Jobs",
  "Hobbies","Things that are cold","Things that are loud","Brands","Objects in a bedroom",
  "Things at a party","Things you can buy","Places to visit","Things with wheels","Colors",
  "Things found in water","Things made of metal","Things at a restaurant","Books","Desserts",
  "Things you do on weekends","Things you take on vacation"
];
const LETTERS = "ABCDEFGHIJKLMNOPRSTW"; // Exclude Q, U, V, X, Y, Z for fairer rounds.
const rooms = new Map();
const channel = code => "scatter:" + code;
const clean = s => String(s ?? "").trim().replace(/\s+/g," ").slice(0,48);
const normalize = s => clean(s).toLocaleLowerCase("en-US").replace(/[^a-z0-9]/g,"");
const categoryCount = 8;
function codeFor() { let code; do { code = String(crypto.randomInt(10000,100000)); } while(rooms.has(code)); return code; }
function snapshot(room, player) {
  const active = room.phase === "playing";
  return {
    code:room.code,mode:room.mode,phase:room.phase,hostId:room.players[0]?.id,
    players:room.players.map(p=>({id:p.id,name:p.name,connected:!p.away,submitted:!!p.submitted,score:p.score})),
    round:room.round,letter:room.letter,categories:room.categories,
    duration:room.duration,deadline:active?room.deadline:null,
    answers:active ? (player.answers||[]) : [],
    results:room.phase==="results" ? room.results : null
  };
}
module.exports = function attachScatter(io) {
  function emit(room) {
    for(const p of room.players) if(!p.away) io.to(p.id).emit("scatterState",snapshot(room,p));
  }
  function finish(room) {
    if(room.phase!=="playing") return;
    clearTimeout(room.timer);room.timer=null;room.phase="results";
    const results=room.categories.map((category,i)=>{
      const counts=new Map();
      for(const p of room.players){
        const value=clean(p.answers?.[i]||"");
        const key=normalize(value);
        if(value && key && value[0].toUpperCase()===room.letter) counts.set(key,(counts.get(key)||0)+1);
      }
      return {category,entries:room.players.map(p=>{
        const answer=clean(p.answers?.[i]||"");
        const valid=answer && answer[0].toUpperCase()===room.letter;
        const points=valid && counts.get(normalize(answer))===1 ? 1 : 0;
        p.score+=points;
        return {id:p.id,name:p.name,answer,points,reason:!answer?"blank":!valid?"letter":points?"unique":"duplicate"};
      })};
    });
    room.results=results;
    emit(room);
  }
  function drop(room,p) {
    clearTimeout(p.cleanup);
    room.players=room.players.filter(x=>x!==p);
    if(!room.players.length){clearTimeout(room.timer);rooms.delete(room.code);return;}
    if(room.phase==="playing") finish(room);
    else emit(room);
  }
  return function attach(socket) {
    const fail = msg => socket.emit("scatterError",msg);
    const current=()=>{const room=rooms.get(socket.data.scatterCode);return room&&room.players.find(p=>p.id===socket.id)?room:null;};
    const join=(room,p)=>{
      socket.data.scatterCode=room.code;socket.join(channel(room.code));
      socket.emit("scatterJoined",{code:room.code,token:p.token});emit(room);
    };
    socket.on("scatterCreate",data=>{
      if(current()) return fail("Leave your current room first.");
      const name=clean(socket.data.accountUsername||data?.name);
      if(!name)return fail("Enter a player name.");
      const room={code:codeFor(),mode:data?.mode==="local"?"local":"online",phase:"lobby",players:[],round:0,duration:90,deadline:null,letter:"",categories:[],results:null,timer:null};
      const p={id:socket.id,name,token:crypto.randomBytes(24).toString("hex"),answers:[],submitted:false,score:0,away:false};
      room.players.push(p);rooms.set(room.code,room);join(room,p);
    });
    socket.on("scatterJoin",data=>{
      if(current()) return fail("Leave your current room first.");
      const room=rooms.get(String(data?.code||"").trim());
      if(!room)return fail("Room not found. Check the five-digit code.");
      if(room.phase!=="lobby")return fail("A round is already underway. Join after the match resets.");
      if(room.players.length>=8)return fail("This room is full (8 players).");
      const name=clean(socket.data.accountUsername||data?.name);
      if(!name)return fail("Enter a player name.");
      if(room.players.some(p=>p.name.toLowerCase()===name.toLowerCase()))return fail("That name is already taken.");
      const p={id:socket.id,name,token:crypto.randomBytes(24).toString("hex"),answers:[],submitted:false,score:0,away:false};
      room.players.push(p);join(room,p);
    });
    socket.on("scatterResume",data=>{
      if(current())return;
      const room=rooms.get(String(data?.code||"").trim());
      const token=String(data?.token||"");
      const p=room?.players.find(x=>x.token===token&&token);
      if(!p)return socket.emit("scatterResumeFailed");
      if(p.id!==socket.id){
        const old=io.sockets.sockets.get(p.id);
        if(old){old.leave(channel(room.code));delete old.data.scatterCode;old.emit("scatterSessionMoved");}
      }
      clearTimeout(p.cleanup);p.away=false;p.id=socket.id;join(room,p);
    });
    socket.on("scatterSettings",data=>{
      const room=current();if(!room||room.players[0].id!==socket.id||room.phase!=="lobby")return;
      const duration=Number(data?.duration);
      if(!Number.isInteger(duration)||duration<30||duration>300)return fail("Timer must be 30–300 seconds.");
      room.duration=duration;emit(room);
    });
    socket.on("scatterStart",()=>{
      const room=current();if(!room||room.players[0].id!==socket.id)return;
      if(room.phase!=="lobby"&&room.phase!=="results")return;
      if(room.players.length<2||room.players.some(p=>p.away))return fail("At least two connected players are required.");
      const previous=room.letter;let letter;
      do{letter=LETTERS[crypto.randomInt(LETTERS.length)];}while(letter===previous);
      room.letter=letter;
      const mixed=[...CATEGORIES];for(let i=mixed.length-1;i>0;i--){const j=crypto.randomInt(i+1);[mixed[i],mixed[j]]=[mixed[j],mixed[i]];}
      room.categories=mixed.slice(0,categoryCount);
      room.round++;room.phase="playing";room.results=null;
      for(const p of room.players){p.answers=Array(categoryCount).fill("");p.submitted=false;}
      room.deadline=Date.now()+room.duration*1000;
      room.timer=setTimeout(()=>finish(room),room.duration*1000);
      emit(room);
    });
    socket.on("scatterAnswers",data=>{
      const room=current();if(!room||room.phase!=="playing"||Date.now()>=room.deadline)return;
      const p=room.players.find(x=>x.id===socket.id);if(p.submitted)return;
      if(!Array.isArray(data?.answers)||data.answers.length!==categoryCount)return;
      p.answers=data.answers.map(x=>clean(x).slice(0,80));
      p.submitted=!!data.submit;
      if(room.players.every(x=>x.submitted)){finish(room);return;}
      emit(room);
    });
    socket.on("scatterLeave",()=>{
      const room=current();if(!room)return;
      const p=room.players.find(x=>x.id===socket.id);
      socket.leave(channel(room.code));delete socket.data.scatterCode;drop(room,p);
    });
    socket.on("disconnect",()=>{
      const room=current();if(!room)return;
      const p=room.players.find(x=>x.id===socket.id);
      p.away=true;
      p.cleanup=setTimeout(()=>{if(p.away)drop(room,p);},60000);
      emit(room);
    });
  };
};
