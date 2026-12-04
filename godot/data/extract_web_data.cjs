/* One-time data migration, not needed at runtime; run from the repository root. */
const fs = require('node:fs');
const vm = require('node:vm');
const source = path => fs.readFileSync('src/' + path, 'utf8');
const read = (file, first, last, name, extra = {}) => {
  const full = source(file);
  const a = full.indexOf(first) + first.length;
  const b = typeof last === 'string' ? full.indexOf(last, a) : full.length;
  if (a < first.length || b < a) throw Error('cannot find ' + name);
  return vm.runInNewContext('(' + full.slice(a, b).trim().replace(/;$/, '') + ')', extra);
};
const dirs = {N:0,E:1,S:2,W:3};
const items = read('game/items.ts', 'const defs: ItemDef[] = ', '\n\n/** Bare hands', 'items');
const heroes = read('game/party.ts', 'export const HEROES: readonly HeroDef[] = ', '\n\nexport interface HeroState', 'heroes', {a:(str,dex,vit,wil)=>({str,dex,vit,wil})});
const monsters = read('game/monsters.ts', 'export const MONSTERS: Readonly<Record<MonsterKind, MonsterDef>> = ', null, 'monsters', {def:x=>x});
const level = read('world/levels/level1.ts', 'export const LEVEL_1: LevelDef = ', null, 'level', {Dir:dirs, torches:(...args)=>args.map(s=>{const [x,y,side,style]=s.split(',');return {x:+x,y:+y,side:dirs[side],flame:style==='cursed'?'cursed':'fire'};})});
const save=(name, data)=>fs.writeFileSync('godot/data/'+name+'.json',JSON.stringify(data,null,2)+'\n');
save('items',Object.fromEntries(items.map(d=>[d.id,d])));
save('heroes',Object.fromEntries(heroes.map(d=>[d.id,d])));
save('monsters',monsters);
save('level1',level);
