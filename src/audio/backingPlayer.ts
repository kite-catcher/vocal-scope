// The backing file stays on a dedicated media element. It never joins the capture graph.
type Track = { audio: HTMLAudioElement; url: string };
type Selection = { name: string; duration: number; loading: boolean; error: string };
const empty = { name:'', duration:0, loading:false, error:'' };

function release(track: Track) {
  track.audio.pause();
  track.audio.removeAttribute('src');
  track.audio.load();
  URL.revokeObjectURL(track.url);
}

export class BackingPlayer {
  private selection: Selection = empty;
  private track?: Track;
  private cancelLoad?: () => void;
  private request = 0;
  private level = .45;
  private listeners = new Set<() => void>();
  get audio() { return this.track?.audio; }
  get gain() { return this.level; }
  view = () => this.selection;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  private update(change: Partial<Selection>) {
    this.selection = { ...this.selection, ...change };
    this.listeners.forEach(notify=>notify());
  }

  async select(file?: File) {
    if (!file) return;
    const request = ++this.request;
    this.cancelLoad?.();
    this.pause();
    if (!file.size) {
      this.update({loading:false,error:'文件为空，请重新选择伴奏。'});
      return;
    }
    this.update({loading:true,error:''});
    let next: Track | undefined;
    try {
      const audio = new Audio();
      next = { audio, url:URL.createObjectURL(file) };
      audio.preload = 'metadata';
      audio.volume = this.level;
      const url = next.url;
      const loaded = await new Promise<boolean>(resolve => {
        const finish = (ok:boolean) => {
          clearTimeout(timeout);
          audio.removeEventListener('loadedmetadata',ready);
          audio.removeEventListener('error',fail);
          resolve(ok);
        };
        const ready = () => finish(Number.isFinite(audio.duration) && audio.duration > 0);
        const fail = () => finish(false);
        const timeout = setTimeout(fail,15000);
        this.cancelLoad = fail;
        audio.addEventListener('loadedmetadata',ready);
        audio.addEventListener('error',fail);
        audio.src = url;
      });
      if (request !== this.request) return;
      if (!loaded) throw new Error('无法读取伴奏');
      if (this.track) release(this.track);
      audio.volume = this.level;
      this.track = next;
      next = undefined;
      this.update({name:file.name,duration:audio.duration,error:'',loading:false});
    } catch {
      if (request === this.request) {
        this.update({loading:false,error:'无法读取伴奏，请检查文件权限或换用可播放的 WAV、MP3、M4A。'});
      }
    } finally {
      if (next) release(next);
      if (request === this.request) this.cancelLoad = undefined;
    }
  }

  remove() {
    ++this.request;
    this.cancelLoad?.();
    this.cancelLoad = undefined;
    if (this.track) release(this.track);
    this.track = undefined;
    this.update(empty);
  }

  volume(value:number) {
    this.level = Math.max(0, Math.min(1,value));
    if (this.audio) this.audio.volume = this.level;
  }
  seek(time:number) {
    if (this.audio) this.audio.currentTime = Math.min(this.audio.duration,Math.max(0,time));
  }
  pause() { this.audio?.pause(); }
  async play() {
    const el = this.audio;
    if (!el) throw new Error('请先选择伴奏。');
    if (el.currentTime >= el.duration || el.ended) this.seek(0);
    await el.play();
  }
}
