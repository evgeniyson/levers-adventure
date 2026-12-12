import { Dir } from '../../core/grid';
import { dressLevel } from '../gen/dress';
import { type LevelDef, torches } from '../level';

/*
 Legend — walls:   # brick, M moss brick, K skull wall, R cave rock, E earth, X cursed stone
          floors:  . cobble, b bones (crypt), , dirt under mine beams, : cave dirt, ~ cursed
          secrets: S brick, Z skull, Q cave (look like walls until opened)
*/
const PLAN: LevelDef = {
  id: 'level1',
  name: 'Забытый склеп',
  depth: 1,
  map: [
    'KKKKKKKKKKK##########XXXXXXX',
    'KbbbbbbbbbK####EEEEEEX~~~~~X',
    'KbbbbbbbbbKMMMMEEEEEEX~~X~~X',
    'KbbKbbbKbbKMMM.,,,,,EX~~~~~X',
    'KbbbbbbbbbKMMM.EEE,,EXXX:XXX',
    'KbbbbbbbbbZ..M.EEEE,EE#R:R##',
    'KKKKKbKKKKKMMM.EEEE,EE#R:R##',
    '##.......#MMMM.EEEE,EE#R:R##',
    '##.............EEEE,ERRR:R##',
    '##.......#MMMMMERRR::::::R##',
    '###.############R::::::::RR#',
    '###.############R:::::::::R#',
    '###.############R::::RR:::R#',
    '###.############R::::R::::R#',
    '###.############R:::::::::R#',
    '###.EEEEEEEEEEEERR::::::RRR#',
    '###.,,,,,,,,,,,,,,,RRRRRR###',
    '###.EEEEEEEEEEEEEEEE########',
    '############################',
  ],
  start: { x: 3, y: 17, dir: Dir.N },
  torches: torches(
    '3,14,W',
    '3,13,E',
    '2,9,W',
    '8,7,N',
    '5,1,N',
    '1,3,W',
    '9,3,E',
    '14,5,W',
    '17,3,N',
    '17,12,W',
    '25,11,E',
    '10,16,S',
    '22,2,W,cursed',
    '26,2,E,cursed',
  ),
  objects: [
    // Start corridor: a potion to pick up and a plain wooden door.
    { type: 'item', id: 'i_potion1', x: 3, y: 15, item: 'potion_health' },
    { type: 'door', id: 'd_start', x: 3, y: 11, kind: 'wood' },
    // Brick hall: a lever raises the crypt portcullis; the east door needs a key.
    { type: 'lever', id: 'l_crypt', x: 2, y: 8, side: Dir.W, targets: ['g_crypt'] },
    { type: 'door', id: 'g_crypt', x: 5, y: 6, kind: 'gate' },
    { type: 'door', id: 'd_moss', x: 10, y: 8, kind: 'wood', lock: 'key' },
    // Crypt: spikes guard the chest with the key; a hidden button opens a closet.
    { type: 'trap', id: 't_crypt', x: 5, y: 3, damage: [2, 5] },
    { type: 'chest', id: 'c_crypt', x: 5, y: 1, facing: Dir.S, loot: ['key', 'potion_health'] },
    { type: 'item', id: 'i_helmet', x: 1, y: 5, item: 'helmet' },
    { type: 'button', id: 'b_secret', x: 1, y: 1, side: Dir.W, targets: ['s_closet'] },
    { type: 'secret', id: 's_closet', x: 10, y: 5 },
    { type: 'item', id: 'i_ring', x: 12, y: 5, item: 'ring' },
    { type: 'plate', id: 'p_closet', x: 11, y: 5, mode: 'once', targets: ['g_mine'] },
    // Mine: a gate opened from the closet plate, and a chest with a cursed blade.
    { type: 'door', id: 'g_mine', x: 15, y: 3, kind: 'gate' },
    { type: 'chest', id: 'c_mine', x: 18, y: 4, facing: Dir.N, loot: ['cursed_sword', 'potion_mana'] },
    // Cavern: loot on the floor and the lever for the cursed chamber.
    { type: 'item', id: 'i_boots', x: 23, y: 13, item: 'boots' },
    { type: 'item', id: 'i_potion2', x: 20, y: 11, item: 'potion_health' },
    { type: 'lever', id: 'l_cursed', x: 24, y: 10, side: Dir.E, targets: ['g_cursed'] },
    { type: 'door', id: 'g_cursed', x: 24, y: 6, kind: 'gate' },
    // Cursed chamber.
    { type: 'item', id: 'i_chain', x: 22, y: 3, item: 'chainmail' },
    { type: 'chest', id: 'c_cursed', x: 26, y: 1, facing: Dir.W, loot: ['amulet', 'scroll', 'potion_health'] },
    // Loop tunnel back to the start.
    { type: 'item', id: 'i_sword', x: 12, y: 16, item: 'sword' },

    // Monsters.
    { type: 'monster', id: 'm_rat_hall', x: 7, y: 9, kind: 'rat', facing: Dir.W },
    { type: 'monster', id: 'm_rat_crypt', x: 2, y: 4, kind: 'rat', facing: Dir.E },
    { type: 'monster', id: 'm_skeleton', x: 7, y: 2, kind: 'skeleton', facing: Dir.S, drops: ['sword'] },
    { type: 'monster', id: 'm_cultist', x: 14, y: 4, kind: 'cultist', facing: Dir.S, drops: ['potion_mana'] },
    { type: 'monster', id: 'm_zombie', x: 19, y: 7, kind: 'zombie', facing: Dir.N, drops: ['potion_health'] },
    { type: 'monster', id: 'm_slime', x: 21, y: 11, kind: 'slime', facing: Dir.W },
    { type: 'monster', id: 'm_spider', x: 24, y: 13, kind: 'spider', facing: Dir.W, drops: ['ring'] },
    { type: 'monster', id: 'm_troll', x: 19, y: 14, kind: 'troll', facing: Dir.N, drops: ['axe'] },
    { type: 'monster', id: 'm_boss', x: 23, y: 2, kind: 'succubus', facing: Dir.S, drops: ['potion_health', 'potion_mana'] },

    // Workstations: a forge in the hall, an alchemy table in the cavern, an altar in the crypt.
    { type: 'station', id: 'st_forge', x: 8, y: 9, kind: 'forge', facing: Dir.N },
    { type: 'station', id: 'st_alchemy', x: 17, y: 14, kind: 'alchemy', facing: Dir.N },
    { type: 'station', id: 'st_altar', x: 9, y: 1, kind: 'altar', facing: Dir.S },
    // Something to gather on the way: ore in the mine, herbs and crystals in the cavern.
    { type: 'node', id: 'n_iron', x: 19, y: 6, kind: 'iron_vein', side: Dir.E },
    { type: 'node', id: 'n_coal', x: 16, y: 3, kind: 'coal_vein', side: Dir.N },
    { type: 'node', id: 'n_herbs', x: 3, y: 13, kind: 'herbs', side: Dir.W },
    { type: 'node', id: 'n_crystal', x: 25, y: 12, kind: 'crystal', side: Dir.E },

    // The way down: random floors from here on.
    { type: 'stairs', id: 'stairs', x: 26, y: 3 },
  ],
};

/** The first floor, hand-made, with scenery, containers and resources added around the plan. */
export const LEVEL_1: LevelDef = dressLevel(PLAN, { seed: 0x1e7e1, depth: 1, stations: [], density: 1.1 });
