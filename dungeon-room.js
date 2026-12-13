"use strict";
const crypto=require("crypto");
module.exports=function attachDungeonRooms(io){
 const rooms=new Map(), MAX_VIEWERS=8;
 const safeName=x=>String(x||"").replace(/[^\p{L}\p{N} _.-]/gu,"").trim().slice(0,20)||"Runner";
 const publish=(room)=>io.to("ds:"+room.code).emit("dungeon:lobby",{
   code:room.code,mode:room.mode,hostId:room.hostId,
   players:room.players.map(({id,name,ready})=>({id,name,ready})),
   spectators:room.spectators.map(({id,name})=>({id,name})),
   status:"waiting",capacity:room.mode==="teams"?4:room.mode==="duel"||room.mode==="coop"?2:1
 });
 function leave(socket){const code=socket.data.dungeonRoom;if(!code)return;const room=rooms.get(code);delete socket.data.dungeonRoom;socket.leave("ds:"+code);if(!room)return;room.players=room.players.filter(p=>p.id!==socket.id);room.spectators=room.spectators.filter(p=>p.id!==socket.id);if(room.hostId===socket.id)room.hostId=room.players[0]?.id||room.spectators[0]?.id||null;if(!room.players.length&&!room.spectators.length)rooms.delete(code);else publish(room)}
 io.on("connection",socket=>{
  socket.on("dungeon:create",({mode,name}={},ack)=>{if(!["duel","coop","teams"].includes(mode)){ack?.({error:"Unsupported mode"});return}leave(socket);let code;do{code=String(crypto.randomInt(100000,1000000))}while(rooms.has(code));const room={code,mode,hostId:socket.id,players:[{id:socket.id,name:safeName(name),ready:false}],spectators:[]};rooms.set(code,room);socket.data.dungeonRoom=code;socket.join("ds:"+code);ack?.({code,role:"player"});publish(room)});
  socket.on("dungeon:join",({code,name,asSpectator}={},ack)=>{code=String(code||"").trim();const room=rooms.get(code);if(!room){ack?.({error:"Room not found"});return}const capacity=room.mode==="teams"?4:2;const spectator=Boolean(asSpectator);if(spectator?room.spectators.length>=MAX_VIEWERS:room.players.length>=capacity){ack?.({error:spectator?"Spectator seats full":"Player slots full"});return}leave(socket);const person={id:socket.id,name:safeName(name),ready:false};(spectator?room.spectators:room.players).push(person);socket.data.dungeonRoom=code;socket.join("ds:"+code);ack?.({code,role:spectator?"spectator":"player"});publish(room)});
  socket.on("dungeon:leave",(_,ack)=>{leave(socket);ack?.({ok:true})});
  socket.on("dungeon:ready",({ready}={},ack)=>{const room=rooms.get(socket.data.dungeonRoom);const player=room?.players.find(p=>p.id===socket.id);if(!player){ack?.({error:"Spectators cannot ready"});return}player.ready=Boolean(ready);publish(room);ack?.({ok:true})});
  socket.on("disconnect",()=>leave(socket));
 });
};
