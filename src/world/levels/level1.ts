import { Dir } from '../../core/grid';
import { type LevelDef, torches } from '../level';

/*
 Legend — walls: # brick, M moss brick, K skull wall, R cave rock, E earth, X cursed stone
          floors: . cobble, b bones (crypt), , dirt under mine beams, : cave dirt, ~ cursed
*/
export const LEVEL_1: LevelDef = {
  id: 'level1',
  name: 'Забытый склеп',
  map: [
    'KKKKKKKKKKK##########XXXXXXX',
    'KbbbbbbbbbK####EEEEEEX~~~~~X',
    'KbbbbbbbbbKMMMMEEEEEEX~~X~~X',
    'KbbKbbbKbbKMMM.,,,,,EX~~~~~X',
    'KbbbbbbbbbKMMM.EEEE,EXXX:XXX',
    'KbbbbbbbbbKMMM.EEEE,EE#R:R##',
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
    '3,11,E',
    '2,8,W',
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
};
