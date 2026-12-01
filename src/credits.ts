/** Attribution shown in the in-game credits (CC-BY requires naming the authors). */
export interface Credit {
  what: string;
  title: string;
  author: string;
  license: string;
  url: string;
}

export const MODEL_CREDITS: readonly Credit[] = [
  { what: 'Культистка', title: "Simple Cultist Girl model", author: "Tenebrae_Mayhem", license: 'CC-BY-4.0', url: 'https://sketchfab.com/3d-models/simple-cultist-girl-model-bd42a1a61a4241548480ee63cf8edc99' },
  { what: 'Крыса', title: "Minecraft Rat - blockbench", author: "EphemeralDarkness", license: 'CC-BY-4.0', url: 'https://sketchfab.com/3d-models/minecraft-rat-blockbench-51386409da1f417f8c45b46bf8da6e55' },
  { what: 'Скелет-воин', title: "skeleton warrior", author: "3dMondra", license: 'CC-BY-4.0', url: 'https://sketchfab.com/3d-models/skeleton-warrior-aa225d17845e4d84b582646b7573114f' },
  { what: 'Порченый слизень', title: "Corrupted Slime", author: "voiding", license: 'CC-BY-4.0', url: 'https://sketchfab.com/3d-models/corrupted-slime-6bfe2b6e09bb43768e4e53fe64371d90' },
  { what: 'Кристальный паук', title: "crystal spider", author: "MicroTeu", license: 'Sketchfab Standard', url: 'https://sketchfab.com/3d-models/crystal-spider-698775c9280a44ef952da9160ebcec53' },
  { what: 'Владычица шёпота', title: "Succubus Boss", author: "SuccubusInSc", license: 'CC-BY-4.0', url: 'https://sketchfab.com/3d-models/succubus-boss-8c44e0085b3245b3af4c00517af89f8d' },
  { what: 'Пещерный тролль', title: "Minecraft Blue Troll", author: "Creative Orc", license: 'CC-BY-4.0', url: 'https://sketchfab.com/3d-models/minecraft-blue-troll-e7e5c3201f4841f0ba989120292ac6cb' },
  { what: 'Потрошитель', title: "Ripper Zombie (FREE DOWNLOAD)", author: "NZFawkes", license: 'CC-BY-4.0', url: 'https://sketchfab.com/3d-models/ripper-zombie-free-download-c5a77a38545543ce9c64eaa534afc23b' },
];

export const SOUND_PACKS: readonly Credit[] = [
  { what: 'Звуки', title: '80 CC0 RPG SFX', author: 'rubberduck', license: 'CC0', url: 'https://opengameart.org/content/80-cc0-rpg-sfx' },
  { what: 'Звуки', title: 'RPG Sound Pack', author: 'artisticdude', license: 'CC0', url: 'https://opengameart.org/content/rpg-sound-pack' },
  { what: 'Звуки', title: '50 RPG sound effects', author: 'Kenney', license: 'CC0', url: 'https://opengameart.org/content/50-rpg-sound-effects' },
  { what: 'Шаги', title: "Fantozzi's Footsteps", author: 'Fantozzi', license: 'CC0', url: 'https://opengameart.org/content/fantozzis-footsteps-grasssand-stone' },
  { what: 'Двери, зелья', title: 'Door / Bottle sets', author: 'qubodup', license: 'CC0', url: 'https://opengameart.org/content/door-open-door-close-set' },
  { what: 'Голоса', title: 'Grunts of pain', author: 'thebardofblasphemy, Nocturnal_Vanguard', license: 'CC0', url: 'https://opengameart.org/content/grunts-male-death-and-pain' },
  { what: 'Огонь, механизмы', title: 'Fireplace loop, Mechanical Sounds', author: 'PagDev, BMacZero, mieki256, Oiboo', license: 'CC0', url: 'https://opengameart.org/content/fireplace-sound-loop' },
  { what: 'Музыка', title: 'Dungeon Ambience, I swear I saw it', author: 'yd', license: 'CC0', url: 'https://opengameart.org/content/dungeon-ambience' },
  { what: 'Шрифт', title: 'Tiny5', author: 'The Tiny5 Project Authors', license: 'OFL 1.1', url: 'https://github.com/Gissio/font_tiny5' },
];
