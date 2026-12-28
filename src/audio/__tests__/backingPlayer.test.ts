// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { BackingPlayer } from '../backingPlayer';

const file = (name:string) => new File(['sound'],name);
const created: {dispatchEvent(event: Event):boolean; currentTime:number; paused:boolean}[] = [];
const released = vi.fn();
let player: BackingPlayer;
beforeEach(() => {
  created.length = 0;
  released.mockClear();
  vi.stubGlobal('URL', {createObjectURL:(f: File)=>'blob:'+f.name, revokeObjectURL:released});
  vi.stubGlobal('Audio', class extends EventTarget {
    duration = 42;
    currentTime = 0;
    paused = true;
    volume = 1;
    load = vi.fn();
    removeAttribute = vi.fn();
    pause = vi.fn(()=>{this.paused = true;});
    play = vi.fn(async ()=>{this.paused = false;});
    constructor() { super(); created.push(this); }
  });
  player = new BackingPlayer();
});
afterEach(() => {player.remove(); vi.unstubAllGlobals();});
function emit(type:string, at=created.length-1) { created[at].dispatchEvent(new Event(type)); }
async function choose(name:string) {
  const ready = player.select(file(name));
  emit('loadedmetadata');
  await ready;
}
describe('session-only streaming audio',()=>{
  it('keeps the working selection on cancel, corrupt and empty files',async()=>{
    await choose('ok.wav');
    await player.select(undefined);
    const bad=player.select(file('bad.m4a'));
    emit('error');
    await bad;
    expect(player.view().error).toBeTruthy();
    await player.select(new File([],'empty.mp3'));
    expect(player.view().name).toBe('ok.wav');
    expect(released.mock.calls).toEqual([['blob:bad.m4a']]);
  });
  it('ignores a late selection and releases both pending and active URLs exactly once',async()=>{
    const pending = player.select(file('A.wav'));
    await choose('B.wav');
    emit('loadedmetadata',0);
    await pending;
    expect(player.view().name).toBe('B.wav');
    await choose('C.mp3');
    const stale=player.select(file('D.mp3'));
    player.remove();
    emit('loadedmetadata');
    await stale;
    expect(player.view().name).toBe('');
    expect(released.mock.calls.flat().sort()).toEqual(['blob:A.wav','blob:B.wav','blob:C.mp3','blob:D.mp3']);
  });
  it('applies the latest volume even while a replacement loads',async()=>{
    await choose('old.wav');
    const next=player.select(file('new.mp3'));
    player.volume(0);
    emit('loadedmetadata');
    await next;
    expect(player.audio?.volume).toBe(0);
  });
  it('starts, seeks, pauses and restarts at the beginning after natural end',async()=>{
    await choose('sound.wav');
    player.seek(25);
    player.volume(.25);
    await player.play();
    expect(created[0]).toMatchObject({paused:false,volume:.25,currentTime:25});
    player.pause();
    expect(created[0].paused).toBe(true);
    player.seek(42);
    await player.play();
    expect(created[0].currentTime).toBe(0);
    player.remove();
    expect(created[0].paused).toBe(true);
  });
  it('rejects a stalled load and keeps the previous media',async()=>{
    vi.useFakeTimers();
    try {
      await choose('one');
      const next=player.select(file('blocked'));
      await vi.runAllTimersAsync();
      await next;
      expect(player.view()).toMatchObject({name:'one',loading:false});
      expect(player.view().error).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
});
