function createPixelSprite(grid, palette, scale = 3) {
  const h = grid.length;
  const w = grid[0].length;
  const c = document.createElement("canvas");
  c.width = w * scale;
  c.height = h * scale;
  const cx = c.getContext("2d");
  cx.imageSmoothingEnabled = false;

  for (let y = 0; y < h; y++) {
    const row = grid[y];
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      if (ch === "." || !palette[ch]) continue;
      cx.fillStyle = palette[ch];
      cx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return c;
}

const PLAYER_IDLE_GRID = [
  "....HHHH....",
  "...HHHHHH...",
  "..HHHHHHHH..",
  "..HHSSSSSH..",
  "..HSSESESH..",
  "..HSSSSSSH..",
  "...DDDDDD...",
  "..TTTTTTTT..",
  "..STTTTTTS..",
  "..SDDDDDDS..",
  "...TTTTTT...",
  "...BB..BB...",
  "...BB..BB...",
];

const PLAYER_WALK1_GRID = [
  "....HHHH....",
  "...HHHHHH...",
  "..HHHHHHHH..",
  "..HHSSSSSH..",
  "..HSSESESH..",
  "..HSSSSSSH..",
  "...DDDDDD...",
  "..TTTTTTTT..",
  "..STTTTTTS..",
  "..SDDDDDDS..",
  "...TTTTTT...",
  "..BB....BB..",
  "..BB........",
];

const PLAYER_WALK2_GRID = [
  "....HHHH....",
  "...HHHHHH...",
  "..HHHHHHHH..",
  "..HHSSSSSH..",
  "..HSSESESH..",
  "..HSSSSSSH..",
  "...DDDDDD...",
  "..TTTTTTTT..",
  "..STTTTTTS..",
  "..SDDDDDDS..",
  "...TTTTTT...",
  "....BBBB....",
  "......BB....",
];

const SLIME_GRID_1 = [
  "....OOOO....",
  "..OOMMMMOO..",
  ".OMLLMMMMMO.",
  ".OMLMMMMMMO.",
  "OMMMEMMMEMMO",
  "OMMMMMMMMMMO",
  "OMMMMMMMMMMO",
  ".OOOOOOOOOO.",
];

const SLIME_GRID_2 = [
  "............",
  "............",
  "...OOOOOO...",
  ".OOMLMMMMOO.",
  "OMMLMMMMMMMO",
  "OMMMEMMMEMMO",
  "OMMMMMMMMMMO",
  "OOOOOOOOOOOO",
];

const BAT_GRID_1 = [
  "O..........O",
  "OO........OO",
  "OOM..OO..MOO",
  ".OOMMEEMMOO.",
  "..OOMMMMOO..",
  "...OOOOOO...",
];

const BAT_GRID_2 = [
  "............",
  ".....OO.....",
  "..OOMEEMOO..",
  ".OOMMMMMMOO.",
  "OOM..OO..MOO",
  "O..........O",
];

const GOLEM_GRID_1 = [
  "....OOOOOO....",
  "..OORRRRRROO..",
  ".ORRREERERRRO.",
  ".ORRRRRRRRRRO.",
  "OORRRCCCCRRROO",
  "ORRRRRCCRRRRRO",
  "ORRRRRRRRRRRRO",
  "ORROORRRROORRO",
  "OOO..RRRR..OOO",
  ".....OOOO.....",
  "....OO..OO....",
  "....OO..OO....",
];

const GOLEM_GRID_2 = [
  "....OOOOOO....",
  "..OORRRRRROO..",
  ".ORRREERERRRO.",
  ".ORRRRRRRRRRO.",
  "OORRRCCCCRRROO",
  "ORRRRRCCRRRRRO",
  "ORRRRRRRRRRRRO",
  "ORROORRRROORRO",
  "OOO..RRRR..OOO",
  ".....OOOO.....",
  "...OO....OO...",
  "..............",
];

const BOSS_GRID_1 = [
  "..C........C..",
  "..CCOOOOOOCC..",
  "..OORRRRRROO..",
  ".ORRREERERRRO.",
  ".ORRRRRRRRRRO.",
  "OORRRCCCCRRROO",
  "ORRRRRCCRRRRRO",
  "ORRRRRRRRRRRRO",
  "ORROORRRROORRO",
  "OOO..RRRR..OOO",
  ".....OOOO.....",
  "....OO..OO....",
];

const TREE_GRID = [
  "....GGGG....",
  "..GGGGGGGG..",
  ".GGGLLGGGGG.",
  "GGGGLLGGGGGG",
  "GGGGGGGGDDGG",
  ".GGGGGGDDGG.",
  "..GGGGGGGG..",
  "....TTTT....",
  "....TTTT....",
  "...TTTTTT...",
];

const CRYSTAL_GRID = [
  ".....CC.....",
  "....CCCC....",
  "...CCLLCC...",
  "..CCCCCCCC..",
  ".OOCRRRRCOO.",
  "OORRRRRRRROO",
  "ORRRRRRRRRRO",
  "OOOOOOOOOOOO",
];

const PILLAR_GRID = [
  "..OOOOOOOO..",
  ".OMMLLLLMMO.",
  "..OMMMMMMO..",
  "..OMGGMMMO..",
  "..OMMMMMMO..",
  "..OMMMGGMO..",
  "..OMMMMMMO..",
  ".OMMMMMMMMO.",
  "OOOOOOOOOOOO",
];

function makePlayerSet(tunic, trim) {
  const pal = { H: "#5c3c1e", S: "#ffdbac", E: "#1a1c23", T: tunic, D: trim, B: "#3b2818" };
  return {
    idle: createPixelSprite(PLAYER_IDLE_GRID, pal, 3),
    walk1: createPixelSprite(PLAYER_WALK1_GRID, pal, 3),
    walk2: createPixelSprite(PLAYER_WALK2_GRID, pal, 3),
  };
}

const SPRITES = {
  player: {
    default: makePlayerSet("#339af0", "#1864ab"),
    slime_armor: makePlayerSet("#40c057", "#2b8a3e"),
    golem_armor: makePlayerSet("#495057", "#ffd43b"),
  },
  slime: [
    createPixelSprite(SLIME_GRID_1, { O: "#8c1d1d", M: "#ff6b6b", L: "#ffc9c9", E: "#1a1c23" }, 3),
    createPixelSprite(SLIME_GRID_2, { O: "#8c1d1d", M: "#ff6b6b", L: "#ffc9c9", E: "#1a1c23" }, 3),
  ],
  bat: [
    createPixelSprite(BAT_GRID_1, { O: "#2b1d3d", M: "#7950f2", E: "#ff8787" }, 3),
    createPixelSprite(BAT_GRID_2, { O: "#2b1d3d", M: "#7950f2", E: "#ff8787" }, 3),
  ],
  golem: [
    createPixelSprite(GOLEM_GRID_1, { O: "#343a40", R: "#868e96", E: "#ff6b6b", C: "#4dabf7" }, 3.2),
    createPixelSprite(GOLEM_GRID_2, { O: "#343a40", R: "#868e96", E: "#ff6b6b", C: "#4dabf7" }, 3.2),
  ],
  ancient_golem: [
    createPixelSprite(BOSS_GRID_1, { O: "#2b1236", R: "#7048e8", E: "#ffd43b", C: "#fcc419" }, 4.2),
    createPixelSprite(BOSS_GRID_1, { O: "#2b1236", R: "#5f3dc4", E: "#ffec99", C: "#ffd43b" }, 4.2),
  ],
  obstacles: {
    tree: createPixelSprite(TREE_GRID, { G: "#2b8a3e", L: "#69db7c", D: "#1b5e20", T: "#6e4726" }, 4),
    crystal: createPixelSprite(CRYSTAL_GRID, { C: "#3bc9db", L: "#c5f6fa", O: "#343a40", R: "#6c757d" }, 4),
    pillar: createPixelSprite(PILLAR_GRID, { O: "#343a40", M: "#868e96", L: "#ced4da", G: "#40c057" }, 4),
  },
};

const NPC_GRID = [
  "....HHHH....",
  "...HHHHHH...",
  "..HHHHHHHH..",
  "..HHSSSSSH..",
  "..HSSESESH..",
  "..HSSSSSSH..",
  "...DDDDDD...",
  "..TTTTTTTT..",
  "..STTTTTTS..",
  "..SDDDDDDS..",
  "...TTTTTT...",
  "...BB..BB...",
];

SPRITES.npcs = {
  merchant: createPixelSprite(NPC_GRID, { H: "#e67700", S: "#ffdbac", E: "#1a1c23", T: "#40c057", D: "#ffd43b", B: "#3b2818" }, 3),
  blacksmith: createPixelSprite(NPC_GRID, { H: "#fa5252", S: "#f1c27d", E: "#1a1c23", T: "#495057", D: "#adb5bd", B: "#212529" }, 3),
  elder: createPixelSprite(NPC_GRID, { H: "#f1f3f5", S: "#ffdbac", E: "#1a1c23", T: "#7950f2", D: "#e599f7", B: "#3b2818" }, 3),
};

SPRITES.player.dragon_armor = makePlayerSet("#c92a2a", "#ffd43b");

const IMP_GRID_1 = [
  "O..........O",
  "OO..OOOO..OO",
  "OORRRRRRRROO",
  ".OOREEREROO.",
  "..ORRRRRRO..",
  "..OORCCROO..",
  "...OOOOOO...",
];
const IMP_GRID_2 = [
  "............",
  "....OOOO....",
  "..OORRRROO..",
  ".OOREEREROO.",
  "OORRRRRRRROO",
  "O..ORCCRO..O",
  "....OOOO....",
];

const KNIGHT_GRID_1 = [
  "...OOOOOO...",
  "..OKKKKKKO..",
  ".OKKEEEKKKO.",
  ".OKKKKKKKKO.",
  "OOKKKCCKKKOO",
  "OKKKKKKKKKKO",
  "OKKKKKKKKKKO",
  ".OO.KKKK.OO.",
  "....OOOO....",
  "...OO..OO...",
];
const KNIGHT_GRID_2 = [
  "...OOOOOO...",
  "..OKKKKKKO..",
  ".OKKEEEKKKO.",
  ".OKKKKKKKKO.",
  "OOKKKCCKKKOO",
  "OKKKKKKKKKKO",
  "OKKKKKKKKKKO",
  ".OO.KKKK.OO.",
  "....OOOO....",
  "..OO....OO..",
];

const DRAGON_GRID_1 = [
  "C............C",
  "CC..OOOOOO..CC",
  "CCORRRRRRRRROO",
  ".ORRRREERERRRO",
  "OORRRRRRRRRRRO",
  "ORRRCCCCCCRRRO",
  "ORRRRRRRRRRRRO",
  ".OORRRRRRRROO.",
  "...OO....OO...",
  "..OOO....OOO..",
];
const DRAGON_GRID_2 = [
  "..............",
  "C...OOOOOO...C",
  "CCORRRRRRRRROO",
  ".ORRRREERERRRO",
  "OORRRRRRRRRRRO",
  "ORRRCCCCCCRRRO",
  "ORRRRRRRRRRRRO",
  ".OORRRRRRRROO.",
  "..OO......OO..",
  ".OOO......OOO.",
];

const LAVA_ROCK_GRID = [
  "...OOOOOO...",
  "..ORRRRRRO..",
  ".ORRLLRRRRO.",
  "ORRLLRRRRRRO",
  "ORRRRRLLRRRO",
  "ORRRRLLRRRRO",
  "OOOOOOOOOOOO",
];

SPRITES.fire_imp = [
  createPixelSprite(IMP_GRID_1, { O: "#4a0e0e", R: "#fa5252", E: "#ffd43b", C: "#ff922b" }, 3),
  createPixelSprite(IMP_GRID_2, { O: "#4a0e0e", R: "#fa5252", E: "#ffd43b", C: "#ff922b" }, 3),
];
SPRITES.obsidian_knight = [
  createPixelSprite(KNIGHT_GRID_1, { O: "#14151a", K: "#343a40", E: "#ff6b6b", C: "#f03e3e" }, 3.4),
  createPixelSprite(KNIGHT_GRID_2, { O: "#14151a", K: "#343a40", E: "#ff6b6b", C: "#f03e3e" }, 3.4),
];
SPRITES.lava_dragon = [
  createPixelSprite(DRAGON_GRID_1, { C: "#ffd43b", O: "#3d0808", R: "#c92a2a", E: "#ffe066" }, 4.4),
  createPixelSprite(DRAGON_GRID_2, { C: "#ffd43b", O: "#3d0808", R: "#e03131", E: "#fff3bf" }, 4.4),
];
SPRITES.obstacles.lava_rock = createPixelSprite(LAVA_ROCK_GRID, { O: "#212529", R: "#495057", L: "#ff6b6b" }, 4);

SPRITES.npcs.job_master = createPixelSprite(
  NPC_GRID,
  { H: "#74c0fc", S: "#ffdbac", E: "#1a1c23", T: "#1c7ed6", D: "#ffd43b", B: "#1864ab" },
  3
);