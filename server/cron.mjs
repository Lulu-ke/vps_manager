function wallClock(date,timezone){
 try{
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour12:false,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(date);
  const get=type=>Number(parts.find(part=>part.type===type)?.value);
  return {minute:get('minute'),hour:get('hour'),day:get('day'),month:get('month'),weekday:new Date(date).toLocaleString('en-US',{weekday:'short',timeZone:timezone}).slice(0,3)};
 }catch{throw new Error('Unknown timezone: '+timezone);}
}
const WEEKDAYS={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
function parseField(field,min,max,names){
 if(field==='*')return {any:true};
 if(field.startsWith('*/')){
  const step=Number(field.slice(2));
  if(!Number.isInteger(step)||step<=0||step>max-min+1)throw new Error('Invalid step in schedule.');
  return {values:Array.from({length:Math.floor((max-min)/step)+1},(_,index)=>min+index*step)};
}
 if(field.includes(',')){
  return {values:field.split(',').flatMap(part=>parseField(part,min,max,names).values||[parseField(part,min,max,names).single]).filter(value=>value!==undefined)};
 }
 if(field.includes('-')){
  const [from,to]=field.split('-').map(Number);
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<min||to>max||from>to)throw new Error('Invalid range in schedule.');
  return {values:Array.from({length:to-from+1},(_,index)=>from+index)};
 }
 const value=names?names[field]!==undefined?names[field]:Number(field):Number(field);
 if(!Number.isInteger(value)||value<min||value>max)throw new Error('Value out of range in schedule.');
 return {single:value,values:[value]};
}
export function parseCron(expr){
 const fields=String(expr||'').trim().split(/\s+/);
 if(fields.length!==5)throw new Error('A schedule is five fields: minute hour day month weekday.');
 const [minute,hour,day,month,weekday]=fields;
 const parsed={minute:parseField(minute,0,59),hour:parseField(hour,0,23),day:parseField(day,1,31),month:parseField(month,1,12),weekday:parseField(weekday,0,6,WEEKDAYS)};
 return {
  fields:parsed,
  describe(){
   const names=['minute','hour','day','month','weekday'];
   return names.map((name,index)=>{const field=parsed[name];return field.any?'every '+(index===0?'minute':index===1?'hour':name):String(field.values[0]);}).join(' ');
  },
  matches(date,timezone='UTC'){
   const clock=wallClock(date,timezone);
   const weekdayNumber=WEEKDAYS[clock.weekday];
   const check=(field,value)=>field.any||field.values.includes(value);
   return check(parsed.minute,clock.minute)&&check(parsed.hour,clock.hour)&&check(parsed.day,clock.day)&&check(parsed.month,clock.month)&&(parsed.weekday.any||check(parsed.weekday,weekdayNumber));
  },
  nextAfter(from,timezone='UTC'){
   const candidate=new Date(from.getTime());
   candidate.setSeconds(0,0);
   for(let step=0;step<366*24*60;step++){
    candidate.setMinutes(candidate.getMinutes()+1);
    if(this.matches(candidate,timezone))return new Date(candidate.getTime());
   }
   return null;
  },
 };
}
export {wallClock};
