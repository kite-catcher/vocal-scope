import fs from 'node:fs';
import path from 'node:path';
import {digest} from './audit';
import {singerKey,validate,localFile,type Sample} from './manifest';

const license='CC-BY-4.0';
const versions='Vocadito v3 / Annotations/F0 ; VocalSet 1.2 / FULL';
type Entry=Omit<Sample,'split'>;

// Metadata only. A quoted comma or escaped quote must not change the singer column.
function columns(line:string) {
  const fields:string[]=[];
  let quoted=false, field='';
  for(let i=0;i<line.length;i++){
    const c=line[i];
    if(c==='"'){
      if(quoted&&line[i+1]==='"'){ field+='"';i++; }
      else quoted=!quoted;
    }else if(!quoted&&c===','){fields.push(field.trim());field='';}
    else field+=c;
  }
  if(quoted)throw Error('元数据引号未闭合');
  return [...fields,field.trim()];
}

export function vocaditoRows(csv:string):Entry[]{
  const [header,...lines]=csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const heads=columns(header);
  const id=heads.indexOf('track_id'), person=heads.indexOf('singer_id');
  if(id<0||person<0||!lines.length||new Set(heads).size!==heads.length)throw Error('Vocadito 元数据表头或记录无效');
  const seen=new Set<string>();
  return lines.map(line=>{
    const row=columns(line);
    const match=row[id]?.match(/^(?:vocadito_)?([1-9]\d?)$/);
    if(row.length!==heads.length||!match||Number(match[1])>40)throw Error('Vocadito 记录或曲目编号无效');
    const track='vocadito_'+match[1], singer=singerKey(row[person]);
    if(seen.has(track))throw Error('Vocadito 曲目编号重复 '+track);
    seen.add(track);
    if(!singer||/^(unknown|na|n\/a|anonymous|未知|待核实|\?|-)$/i.test(singer))throw Error('请核实歌手身份 '+track);
    return {id:track,source:'vocadito',permission:license,device:'unknown',preset:'male',
      singer:'vocadito:'+singer, audio:'vocadito/Audio/'+track+'.wav',
      f0:'vocadito/Annotations/F0/'+track+'_f0.csv'};
  });
}

export function vocalSetRow(audio:string):Entry|null{
  const m=audio.match(/^vocalset\/FULL\/(female|male)(\d+)\/(scales|arpeggios|long_tones)\/([a-z0-9_-]+)\/([^/]+)\.wav$/i);
  if(!m)return null;
  const [,gender,num,exercise,tech,file]=m.map(s=>s.toLowerCase());
  const vowel=file.match(/_([aeiou])$/)?.[1];
  if(!vowel||file.startsWith('.'))return null;
  const singer=gender[0]+num;
  if(!file.startsWith(singer+'_'))throw Error('VocalSet 路径与歌手编号冲突，请核实 '+audio);
  return {id:'vocalset-'+digest(audio).slice(0,16),source:'vocalset',permission:license,
    device:'unknown',preset:gender==='female'?'female':'male',audio,singer:'vocalset:'+singer,
    condition:[exercise,tech,vowel].join(':')};
}

export function discover(root:string){
  const entries:Entry[]=[];
  const excluded:string[]=[];
  if(fs.existsSync(path.join(root,'vocadito'))){
    const file=localFile(root,'vocadito/vocadito_metadata.csv');
    const rows=vocaditoRows(fs.readFileSync(file,'utf8'));
    if(rows.length!==40)throw Error('Vocadito v3 应有 40 条记录，请检查元数据完整性');
    entries.push(...rows);
  }
  function scan(relative:string) {
    const folder=path.join(root,relative);
    if(fs.lstatSync(folder).isSymbolicLink()) throw Error('数据目录不能是链接 '+relative);
    for(const item of fs.readdirSync(folder,{withFileTypes:true})){
      const file=relative+'/'+item.name;
      if(item.name.startsWith('.')||item.name==='__MACOSX')continue;
      if(item.isSymbolicLink())throw Error('请先核实数据链接 '+file);
      if(item.isDirectory())scan(file);
      else if(item.isFile()&&/\.wav$/i.test(item.name)){
        const row=vocalSetRow(file);
        if(row)entries.push(row);
        else excluded.push(file);
      }
    }
  }
  if(fs.existsSync(path.join(root,'vocalset'))){
    const full='vocalset/FULL';
    const top=path.join(root,'vocalset');
    if(fs.lstatSync(top).isSymbolicLink()||!fs.existsSync(path.join(root,full)))throw Error('需要 VocalSet 的 FULL 原始目录');
    scan(full);
    if(!entries.some(e=>e.source==='vocalset'))throw Error('没有找到符合格式的单元音练习');
  }
  if(!entries.length)throw Error('未找到本地 vocadito 或 vocalset 数据，见 docs/phase2.md');
  entries.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  for(const row of entries){
    localFile(root,row.audio);
    if(row.f0)localFile(root,row.f0);
  }
  return {entries,excluded:excluded.sort()};
}

export function makeRoster(entries:Entry[]){
  const ids=[...new Set(entries.map(e=>e.singer))].sort();
  const held=new Set<string>();
  for(const source of ['vocadito','vocalset']){
    const people=ids.filter(k=>k.startsWith(source+':')).sort((a,b)=>digest(a).localeCompare(digest(b)));
    if(people.length>1)people.slice(0,Math.max(1,Math.round(people.length*.2))).forEach(k=>held.add(k));
  }
  return {reviewed:false,license,versions,index:digest(JSON.stringify(entries)),files:entries.length,
    people:ids.map(key=>({key,singer:key,split:held.has(key)?'holdout':'dev',preset:entries.find(e=>e.singer===key)?.preset}))};
}

function object(v:unknown):v is Record<string,unknown>{
  return !!v&&typeof v==='object'&&!Array.isArray(v);
}

export function approve(entries:Entry[],roster:unknown){
  const expected=makeRoster(entries);
  if(!object(roster)||roster.reviewed!==true||roster.license!==license||roster.versions!==versions||
    roster.index!==expected.index||!Array.isArray(roster.people)||roster.people.length!==expected.people.length)
    throw Error('须复核录音授权、身份、版本和分组，输入变更需重新生成审核表');
  const people=new Map<string,Record<string,unknown>>();
  for(const p of roster.people){
    if(!object(p)||typeof p.key!=='string'||people.has(p.key)||(p.split!=='dev'&&p.split!=='holdout'))
      throw Error('歌手映射重复或分组错误');
    people.set(p.key,p);
  }
  return validate(entries.map(entry=>{
    const p=people.get(entry.singer);
    if(!p)throw Error('缺少歌手映射 '+entry.singer);
    return {...entry,singer:p.singer,preset:p.preset,split:p.split};
  }));
}
