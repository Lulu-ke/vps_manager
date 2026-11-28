import net from 'node:net';
import tls from 'node:tls';

// A small, real SMTP client used for authenticated submission. It speaks the
// actual protocol line by line; tests run it against a local SMTP server.
export function sendMail({host,port=587,secure=false,auth,user,from,to,subject,text,attachments=[],messageId,headers={},timeout=30_000}){
 return new Promise((resolve,reject)=>{
  const chunks=[];
  const socket=(secure?tls:net).connect({host,port,rejectUnauthorized:false});
  const deadline=setTimeout(()=>{socket.destroy();reject(new Error('SMTP connection timed out.'));},timeout);
  let stage='greeting',authSteps=auth==='LOGIN'?2:0;
  let settled=false;
  const finish=(error,value)=>{
   if(settled)return;
   settled=true;
   clearTimeout(deadline);
   try{socket.end();}catch{}
   if(error)reject(error);else resolve(value);
  };
  const write=line=>socket.write(line+'\r\n');
  const buildMessage=()=>{
   const boundary='pside-'+Math.random().toString(36).slice(2,12);
   const lines=[
    'From: '+from,
    'To: '+to,
    'Subject: '+(subject||'').replace(/[\r\n]/g,' '),
    'Date: '+new Date().toUTCString(),
    'Message-ID: <'+(messageId||Date.now()+'.'+Math.random().toString(36).slice(2))+'@'+(from.split('@')[1]||'localhost')+'>',
    'MIME-Version: 1.0',
    ...Object.entries(headers).map(([key,value])=>key+': '+value),
   ];
   if(attachments.length){
    lines.push('Content-Type: multipart/mixed; boundary="'+boundary+'"','','--'+boundary,
     'Content-Type: text/plain; charset=utf-8','','',...(text||'').split('\n'),'--'+boundary);
    for(const item of attachments){
     lines.push('Content-Type: '+(item.contentType||'application/octet-stream')+'; name="'+item.name+'"',
      'Content-Disposition: attachment; filename="'+item.name+'"','Content-Transfer-Encoding: base64','','',
      Buffer.from(item.content).toString('base64').replace(/(.{76})/g,'$1\r\n'),'--'+boundary);
    }
    lines[lines.length-1]='--'+boundary+'--';
   }else{
    lines.push('Content-Type: text/plain; charset=utf-8','','',...(text||'').split('\n'));
   }
   return lines.join('\r\n').replace(/\r\n\./g,'\r\n..')+'\r\n.';
  };
  socket.on('error',error=>finish(error));
  let lineBuffer='';
  socket.on('data',data=>{
   lineBuffer+=data.toString();
   chunks.push(data.toString());
   const lines=lineBuffer.split('\r\n');
   lineBuffer=lines.pop()||'';
   for(const response of lines){
    if(!response)continue;
    const code=Number(response.slice(0,3));
    const continueMulti=response[3]==='-';
    if(continueMulti)continue;
    handle(response,code);
   }
  });
  const handle=(response,code)=>{
   if(stage==='greeting'){
    if(code!==220)return finish(new Error('SMTP greeting refused: '+response.trim()));
    stage='ehlo';write('EHLO vps-manager');
   }else if(stage==='ehlo'){
    if(code>=500)return finish(new Error('EHLO rejected: '+response.trim()));
    if(auth){
     stage='auth';write('AUTH LOGIN');
    }else{
     stage='mail';write('MAIL FROM:<'+from+'>');
    }
   }else if(stage==='auth'){
    if(code===334){
     const secrets=String(user||'').split(':');
     write(Buffer.from(authSteps===2?(secrets[0]||''):(secrets[1]||'')).toString('base64'));
     authSteps--;
     return;
    }
    if(code!==235)return finish(new Error('SMTP authentication refused: '+response.trim()));
    stage='mail';write('MAIL FROM:<'+from+'>');
   }else if(stage==='mail'){
    if(code!==250)return finish(new Error('MAIL FROM refused: '+response.trim()));
    stage='rcpt';write('RCPT TO:<'+to+'>');
   }else if(stage==='rcpt'){
    if(code!==250&&code!==251)return finish(new Error('Recipient refused: '+response.trim()));
    stage='data';write('DATA');
   }else if(stage==='data'){
    if(code!==354)return finish(new Error('DATA refused: '+response.trim()));
    stage='quit';write(buildMessage());
   }else if(stage==='quit'){
    if(code!==250)return finish(new Error('Message refused: '+response.trim()));
    stage='done';write('QUIT');
    finish(null,{ok:true,transcript:chunks.join('').slice(0,4000)});
   }
   };
 });
}
