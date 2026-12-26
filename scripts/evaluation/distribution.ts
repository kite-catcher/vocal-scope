import type {RegisterEstimation} from '../../src/audio/types';
import {singerKey} from './manifest';

const labels=['chest','strong_mix','light_mix','falsetto','breathy','unvoiced'] as const;
const empty=()=>({total:0,voiced:0,uncertain:0,counts:{chest:0,strong_mix:0,light_mix:0,falsetto:0,breathy:0,unvoiced:0}});
type Profile=ReturnType<typeof empty>;
type Frame={voiced:boolean;register:Pick<RegisterEstimation,'register'|'uncertain'>};
export type ProfileRow={singer:string;condition:string;preset:string;profile:Profile};

export function distribution(frames:Frame[]){
  const p=empty();
  for(const f of frames){
    p.total++;
    if(f.voiced){
      p.voiced++;
      if(f.register.uncertain)p.uncertain++;
      p.counts[f.register.register]++;
    }else p.counts.unvoiced++;
  }
  return p;
}

function sum(rows:Profile[]){
  const out=empty();
  for(const p of rows){
    out.total+=p.total;out.voiced+=p.voiced;out.uncertain+=p.uncertain;
    for(const key of labels)out.counts[key]+=p.counts[key];
  }
  return out;
}

export function describe(rows:Profile[]){
  const p=sum(rows);
  const perVoice=(n:number)=>p.voiced?n/p.voiced:null;
  const shares=Object.fromEntries(labels.filter(k=>k!=='unvoiced').map(k=>[k,perVoice(p.counts[k])]));
  return {...p,uncertainRate:perVoice(p.uncertain),shares};
}

function group<T>(rows:T[],key:(r:T)=>string){
  const result=new Map<string,T[]>();
  for(const row of rows){
    const id=key(row), list=result.get(id)??[];
    list.push(row);result.set(id,list);
  }
  return result;
}
const mean=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const vowels=['a','e','i','o','u'];

// Aggregate repeated takes first. Each singer has equal weight regardless of recorded duration.
export function matchedVowels(rows:ProfileRow[]){
  const people=group(rows,r=>singerKey(r.singer));
  return Object.fromEntries(vowels.slice(1).map(vowel=>{
    const deltas:number[]=[];
    let pairs=0;
    for(const takes of people.values()){
      const strata=group(takes,r=>r.preset+':'+r.condition.slice(0,-2));
      const differences:number[]=[];
      for(const items of strata.values()){
        const rate=(v:string)=>describe(items.filter(r=>r.condition.endsWith(':'+v)).map(r=>r.profile)).uncertainRate;
        const test=rate(vowel), base=rate('a');
        if(test!==null&&base!==null){differences.push(test-base);pairs++;}
      }
      const delta=mean(differences);
      if(delta!==null)deltas.push(delta);
    }
    return [vowel,{pairs,singers:deltas.length,uncertainDelta:mean(deltas)}];
  }));
}

export function vowelReport(all:ProfileRow[]){
  const rows=all.filter(r=>/^(scales|arpeggios|long_tones):[a-z0-9_-]+:[aeiou]$/.test(r.condition));
  const summary=(items:ProfileRow[])=>({files:items.length,singers:new Set(items.map(r=>singerKey(r.singer))).size,
    ...describe(items.map(r=>r.profile))});
  const byVowel=Object.fromEntries(vowels.map(v=>[v,summary(rows.filter(r=>r.condition.endsWith(':'+v)))]));
  const byTechnique=Object.fromEntries([...group(rows,r=>r.condition.split(':')[1])].map(([k,items])=>[k,summary(items)]));
  return {parsed:rows.length,otherConditions:all.length-rows.length,byVowel,byTechnique,versusA:matchedVowels(rows)};
}
