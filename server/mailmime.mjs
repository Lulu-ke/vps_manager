// Minimal real MIME parsing for the webmail view: headers, plain text body
// and base64 attachments from multipart messages produced by any client.
export function parseMessage(raw){
 const normalized=raw.replace(/\r\n/g,'\n');
 const split=normalized.indexOf('\n\n');
 const headerBlock=split>0?normalized.slice(0,split):normalized;
 const bodyBlock=split>0?normalized.slice(split+2):'';
 const headers={};
 for(const line of headerBlock.split('\n')){
  const match=/^([\w-]+):\s*(.*)$/.exec(line);
  if(match)headers[match[1].toLowerCase()]=match[2];
 }
 const contentType=headers['content-type']||'text/plain';
 const boundary=/boundary="?([^";]+)"?/i.exec(contentType)?.[1];
 let text='',attachments=[];
 const decodeBody=(body,encoding)=>{
  if((encoding||'').toLowerCase().includes('quoted-printable'))return body.replace(/=\r?\n/g,'').replace(/=([0-9A-F]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  if((encoding||'').toLowerCase().includes('base64')){try{return Buffer.from(body.replace(/\s+/g,''),'base64').toString('utf8');}catch{return body;}}
  return body;
 };
 if(boundary){
  const parts=bodyBlock.split('--'+boundary).slice(1,-1);
  for(const part of parts){
   const partSplit=part.indexOf('\n\n');
   const partHeaders=partSplit>0?part.slice(0,partSplit):'';
   const partBody=partSplit>0?part.slice(partSplit+2):part;
   const disposition=/content-disposition:\s*attachment/i.test(partHeaders)||/name="?([^";]+)"?/i.exec(/content-type:\s*([^\n]*)/i.exec(partHeaders)?.[1]||'')?.[1]&&!/^text\/plain/i.test(/content-type:\s*([^\n]*)/i.exec(partHeaders)?.[1]||'');
   const encoding=/content-transfer-encoding:\s*(\S+)/i.exec(partHeaders)?.[1];
   const name=/filename="?([^";\n]+)"?/i.exec(partHeaders)?.[1]||/name="?([^";\n]+)"?/i.exec(/content-type:\s*([^\n]*)/i.exec(partHeaders)?.[1]||'')?.[1];
   const partType=/content-type:\s*([^\n;]+)/i.exec(partHeaders)?.[1]?.trim()||'text/plain';
   if(disposition&&name){
    attachments.push({name,contentType:partType,content:Buffer.from(partBody.replace(/\s+/g,''),'base64').toString('base64')});
   }else if(partType.startsWith('text/')&&!text){
    text=decodeBody(partBody,encoding);
   }
  }
  if(!text)text=decodeBody(bodyBlock,headers['content-transfer-encoding']);
 }else{
  text=decodeBody(bodyBlock,headers['content-transfer-encoding']);
 }
 return {headers,text:trimBody(text),attachments};
}
function trimBody(text){
 return text.replace(/\n+\.$/,'').trim();
}
