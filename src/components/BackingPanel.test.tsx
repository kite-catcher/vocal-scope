// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { BackingSession } from '../audio/backingSession';
import { BackingPanel } from './BackingPanel';
import { BackingPlayer } from '../audio/backingPlayer';

it('exposes an accessible disclosure, cancellation and no implicit input request',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const node=document.createElement('div');
  const root=createRoot(node);
  const player=new BackingPlayer();
  const select=vi.spyOn(player,'select');
  try {
    await act(async()=>root.render(<BackingPanel session={new BackingSession(player)} onStart={vi.fn()} blocked={false}/>));
    const toggle=node.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    act(()=>toggle.click());
    expect(node.textContent).toContain('请佩戴耳机');
    const input=node.querySelector<HTMLInputElement>('input[type=file]')!;
    expect(input.accept).toContain('.m4a');
    await act(async()=>{input.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(select).toHaveBeenCalledWith(undefined);
    expect(player.view().name).toBe('');
  } finally {
    act(()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it('坏文件保留原伴奏时，选曲结果与本次串音提醒均可读', async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const player=new BackingPlayer();
  const session=new BackingSession(player);
  vi.spyOn(player,'view').mockReturnValue({name:'可用.wav',duration:42,loading:false,error:'无法读取伴奏。'});
  vi.spyOn(session,'view').mockReturnValue({
    mode:'check',phase:'playing',count:0,confirmed:true,message:'可能有串音。',
  });
  const el=document.createElement('div');
  const root=createRoot(el);
  try {
    await act(async()=>root.render(<BackingPanel session={session} blocked={false} onStart={()=>{}}/>));
    expect(el.textContent).toContain('无法读取伴奏');
    expect(el.textContent).toContain('继续使用原伴奏');
    expect(el.textContent).toContain('可能有串音');
  } finally {
    await act(async()=>root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
