// 1.6 起在末两位保留 01–98 给 alpha，99 给正式版，已交付的 1.5.x 不变。
export function androidCode(version) {
  const parts = /^(0|[1-9]\d*)\.(0|[1-9]\d?)\.(0|[1-9]\d?)(?:-alpha\.([1-9]\d?))?$/.exec(version);
  if (!parts) throw Error('未知版本格式 ' + version);
  const base = Number(parts[1])*10000 + Number(parts[2])*100 + Number(parts[3]);
  const alpha = Number(parts[4] ?? 0);
  if (alpha>=99 || (base<10600 && alpha) || base<1 || base>20999999) throw Error('版本码越界 ' + version);
  return base<10600 ? base : base*100 + (alpha || 99);
}
