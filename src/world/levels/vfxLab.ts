import { Dir } from '../../core/grid';
import { type LevelDef, torches } from '../level';

/*
 A test floor for the spell effects (debug only: ?debug&vfx=lab). Two corridors run side by side
 with one shared wall between them (y = 1 and y = 3): a spell's light in one must not show in the
 other. The party starts in the southern one, facing east down 20 cells of it, through an open
 door at x = 5 (a narrow doorway to fly through). A hall below for crossing streams.
*/
export const VFX_LAB: LevelDef = {
  id: 'vfx_lab',
  name: 'Лаборатория заклинаний',
  depth: 1,
  map: [
    '########################',
    '#......................#',
    '#.####################.#',
    '#......................#',
    '##########.#############',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......................#',
    '########################',
  ],
  start: { x: 2, y: 3, dir: Dir.E },
  // The northern corridor has no torch of its own: any light that reached it would show.
  torches: torches('3,3,S', '9,3,S', '15,3,S', '20,3,S', '4,5,N', '12,8,S', '20,5,N'),
  objects: [
    { type: 'door', id: 'd_lab', x: 5, y: 3, kind: 'wood', open: true },
    { type: 'monster', id: 'lab_a', x: 6, y: 3, kind: 'skeleton', facing: Dir.W },
    { type: 'monster', id: 'lab_b', x: 10, y: 3, kind: 'rat', facing: Dir.W },
  ],
};
