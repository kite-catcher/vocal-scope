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
