/** Board, cards, and constants for Galleon Alley. */

export const START_MONEY = 1480
export const SALARY = 200
export const GO_LANDING = 500
export const DOUBLE_ONES = 500
export const JAIL_FINE = 50
export const MAX_HOUSES = 32
export const MAX_HOTELS = 12
export const INCOME_FLAT = 200
export const LUXURY_TAX = 75

export const PLAYER_COLORS = [
  '#9b2335',
  '#1f7a4d',
  '#1d4e89',
  '#6d28d9',
  '#b45309',
  '#0f766e',
]

export const TOKENS = [
  { id: 'wand', label: 'Wand' },
  { id: 'owl', label: 'Owl' },
  { id: 'broom', label: 'Broomstick' },
  { id: 'snitch', label: 'Snitch' },
  { id: 'hat', label: 'Sorting Hat' },
  { id: 'cauldron', label: 'Cauldron' },
]

export const GROUP_STYLE = {
  brown: { color: '#8b4b2a', ink: '#fff8ea', label: 'Brown' },
  lightblue: { color: '#b7e3fb', ink: '#163246', label: 'Light blue' },
  pink: { color: '#d946a6', ink: '#fff8ea', label: 'Pink' },
  orange: { color: '#f39a2e', ink: '#2b2118', label: 'Orange' },
  red: { color: '#e23b32', ink: '#fff8ea', label: 'Red' },
  yellow: { color: '#ffe14a', ink: '#2b2118', label: 'Yellow' },
  green: { color: '#2fad5b', ink: '#06210f', label: 'Green' },
  blue: { color: '#1a6fb5', ink: '#fff8ea', label: 'Dark blue' },
  rail: { color: '#4e342e', ink: '#fff8ea', label: 'Route' },
  util: { color: '#d9d0c1', ink: '#2b2118', label: 'Works' },
}

export const GROUPS = {
  brown: [1, 3],
  lightblue: [6, 8, 9],
  pink: [11, 13, 14],
  orange: [16, 18, 19],
  red: [21, 23, 24],
  yellow: [26, 27, 29],
  green: [31, 32, 34],
  blue: [37, 39],
  rail: [5, 15, 25, 35],
  util: [12, 28],
}

const street = (index, group, name, short, price, rent, house, mortgage) => ({
  index,
  kind: 'property',
  group,
  name,
  short,
  price,
  rent,
  house,
  mortgage,
})

const rail = (index, name, short) => ({
  index,
  kind: 'railroad',
  group: 'rail',
  name,
  short,
  price: 200,
  mortgage: 100,
})

const util = (index, name, short) => ({
  index,
  kind: 'utility',
  group: 'util',
  name,
  short,
  price: 150,
  mortgage: 75,
})

export const SPACES = [
  { index: 0, kind: 'go', name: 'Platform 9¾', short: 'GO' },
  street(1, 'brown', 'Privet Drive', 'Privet', 60, [2, 10, 30, 90, 160, 250], 50, 30),
  { index: 2, kind: 'chest', name: 'Gringotts', short: 'Gringotts' },
  street(3, 'brown', 'Little Whinging', 'Whinging', 60, [4, 20, 60, 180, 320, 450], 50, 30),
  { index: 4, kind: 'tax', tax: 'income', name: 'Ministry Levy', short: 'Levy', amount: INCOME_FLAT },
  rail(5, 'Hogwarts Express', 'Express'),
  street(6, 'lightblue', 'The Leaky Cauldron', 'Leaky', 100, [6, 30, 90, 270, 400, 550], 50, 50),
  { index: 7, kind: 'chance', name: 'Owl Post', short: 'Owl Post' },
  street(8, 'lightblue', 'Flourish & Blotts', 'Flourish', 100, [6, 30, 90, 270, 400, 550], 50, 50),
  street(9, 'lightblue', 'Ollivanders', 'Ollivander', 120, [8, 40, 100, 300, 450, 600], 50, 60),
  { index: 10, kind: 'jail', name: 'Azkaban', short: 'Azkaban' },
  street(11, 'pink', 'Hogsmeade', 'Hogsmeade', 140, [10, 50, 150, 450, 625, 750], 100, 70),
  util(12, 'Potionworks', 'Potions'),
  street(13, 'pink', 'The Three Broomsticks', '3 Brooms', 140, [10, 50, 150, 450, 625, 750], 100, 70),
  street(14, 'pink', 'Honeydukes', 'Honeydukes', 160, [12, 60, 180, 500, 700, 900], 100, 80),
  rail(15, 'Knight Bus', 'Knight Bus'),
  street(16, 'orange', 'Gryffindor Tower', 'Gryffindor', 180, [14, 70, 200, 550, 750, 950], 100, 90),
  { index: 17, kind: 'chest', name: 'Gringotts', short: 'Gringotts' },
  street(18, 'orange', 'Ravenclaw Tower', 'Ravenclaw', 180, [14, 70, 200, 550, 750, 950], 100, 90),
  street(19, 'orange', 'Hufflepuff Hall', 'Hufflepuff', 200, [16, 80, 220, 600, 800, 1000], 100, 100),
  { index: 20, kind: 'free', name: 'Room of Requirement', short: 'Room' },
  street(21, 'red', 'Slytherin Dungeon', 'Slyth', 220, [18, 90, 250, 700, 875, 1050], 150, 110),
  { index: 22, kind: 'chance', name: 'Owl Post', short: 'Owl Post' },
  street(23, 'red', 'Quidditch Pitch', 'Quidditch', 220, [18, 90, 250, 700, 875, 1050], 150, 110),
  street(24, 'red', 'The Burrow', 'Burrow', 240, [20, 100, 300, 750, 925, 1100], 150, 120),
  rail(25, 'Floo Network', 'Floo'),
  street(26, 'yellow', 'Diagon Alley', 'Diagon', 260, [22, 110, 330, 800, 975, 1150], 150, 130),
  street(27, 'yellow', 'Knockturn Alley', 'Knockturn', 260, [22, 110, 330, 800, 975, 1150], 150, 130),
  util(28, 'Broomworks', 'Brooms'),
  street(29, 'yellow', "Weasleys' Wizard Wheezes", 'Wheezes', 280, [24, 120, 360, 850, 1025, 1200], 150, 140),
  { index: 30, kind: 'gotojail', name: "Dementor's Gate", short: 'To Azkaban' },
  street(31, 'green', 'Ministry Atrium', 'Ministry', 300, [26, 130, 390, 900, 1100, 1275], 200, 150),
  street(32, 'green', "St Mungo's", "Mungo's", 300, [26, 130, 390, 900, 1100, 1275], 200, 150),
  { index: 33, kind: 'chest', name: 'Gringotts', short: 'Gringotts' },
  street(34, 'green', 'Grimmauld Place', 'Grimmauld', 320, [28, 150, 450, 1000, 1200, 1400], 200, 160),
  rail(35, 'Portkey Dock', 'Portkey'),
  { index: 36, kind: 'chance', name: 'Owl Post', short: 'Owl Post' },
  street(37, 'blue', 'Hogwarts Castle', 'Hogwarts', 350, [35, 175, 500, 1100, 1300, 1500], 200, 175),
  { index: 38, kind: 'tax', tax: 'luxury', name: 'Wand Permit', short: 'Permit', amount: LUXURY_TAX },
  street(39, 'blue', 'Forbidden Forest', 'Forbidden', 400, [50, 200, 600, 1400, 1700, 2000], 200, 200),
]

export function isOwnable(space) {
  return space.kind === 'property' || space.kind === 'railroad' || space.kind === 'utility'
}

export function interestOn(mortgage) {
  return Math.round(mortgage / 10)
}

/** Owl Post — the unexpected-news deck. Effects match the familiar 16-card set. */
export const CHANCE = [
  { id: 'op-go', text: 'Advance to Platform 9¾. Collect 500 Galleons.', effect: { type: 'advance', to: 0 } },
  { id: 'op-forest', text: 'Advance to the Forbidden Forest.', effect: { type: 'advance', to: 39 } },
  { id: 'op-burrow', text: 'The Burrow needs you. Advance to The Burrow. If you pass Platform 9¾, collect 200 Galleons.', effect: { type: 'advance', to: 24 } },
  { id: 'op-hogsmeade', text: 'Advance to Hogsmeade. If you pass Platform 9¾, collect 200 Galleons.', effect: { type: 'advance', to: 11 } },
  { id: 'op-express', text: 'Board the Hogwarts Express. If you pass Platform 9¾, collect 200 Galleons.', effect: { type: 'advance', to: 5 } },
  { id: 'op-rail-a', text: 'Advance to the nearest magical route. If it is owned, pay twice the usual fare. If it is unowned, you may buy it.', effect: { type: 'nearest', group: 'rail', rentMultiplier: 2 } },
  { id: 'op-rail-b', text: 'A carriage is waiting. Advance to the nearest magical route. If it is owned, pay twice the usual fare. If it is unowned, you may buy it.', effect: { type: 'nearest', group: 'rail', rentMultiplier: 2 } },
  { id: 'op-util', text: 'Supplies are low. Advance to the nearest works. If owned, roll the dice and pay the owner ten times the roll. If unowned, you may buy it.', effect: { type: 'nearest', group: 'util', utilityMode: 'card10x' } },
  { id: 'op-dividend', text: 'Gringotts pays a dividend of 50 Galleons.', effect: { type: 'money', amount: 50 } },
  { id: 'op-jailcard', text: 'Get Out of Azkaban Free. Keep this owl until you use it or trade it.', effect: { type: 'jailcard' } },
  { id: 'op-back', text: 'Go back 3 spaces.', effect: { type: 'back', spaces: 3 } },
  { id: 'op-jail', text: 'A dementor finds you. Go directly to Azkaban. Do not pass Platform 9¾. Do not collect 200 Galleons.', effect: { type: 'gotojail' } },
  { id: 'op-repairs', text: 'Your wards are fraying. Pay 25 Galleons for each house and 100 for each hotel.', effect: { type: 'repairs', house: 25, hotel: 100 } },
  { id: 'op-fine', text: 'Fined 15 Galleons for racing a broom through the Ministry.', effect: { type: 'money', amount: -15 } },
  { id: 'op-chair', text: 'You host the Yule Ball. Pay each other player 50 Galleons.', effect: { type: 'pay_each', amount: 50 } },
  { id: 'op-loan', text: 'Your vault investment matures. Collect 150 Galleons.', effect: { type: 'money', amount: 150 } },
]

/** Gringotts notices — the windfall-and-bill deck. */
export const CHEST = [
  { id: 'gg-go', text: 'Advance to Platform 9¾. Collect 500 Galleons.', effect: { type: 'advance', to: 0 } },
  { id: 'gg-error', text: 'Bank error in your favour. Collect 200 Galleons.', effect: { type: 'money', amount: 200 } },
  { id: 'gg-healer', text: "Healer's fee. Pay 50 Galleons.", effect: { type: 'money', amount: -50 } },
  { id: 'gg-stock', text: 'From the sale of potion stock you receive 50 Galleons.', effect: { type: 'money', amount: 50 } },
  { id: 'gg-jailcard', text: 'Get Out of Azkaban Free. Keep this slip until you use it or trade it.', effect: { type: 'jailcard' } },
  { id: 'gg-jail', text: 'Go directly to Azkaban. Do not pass Platform 9¾. Do not collect 200 Galleons.', effect: { type: 'gotojail' } },
  { id: 'gg-holiday', text: 'Holiday fund matures. Collect 100 Galleons.', effect: { type: 'money', amount: 100 } },
  { id: 'gg-refund', text: 'Ministry tax refund. Collect 20 Galleons.', effect: { type: 'money', amount: 20 } },
  { id: 'gg-birthday', text: 'It is your birthday. Collect 10 Galleons from each player.', effect: { type: 'collect_each', amount: 10 } },
  { id: 'gg-inherit', text: 'You inherit 100 Galleons.', effect: { type: 'money', amount: 100 } },
  { id: 'gg-hospital', text: "St Mungo's fees. Pay 100 Galleons.", effect: { type: 'money', amount: -100 } },
  { id: 'gg-school', text: 'Hogwarts school fees. Pay 50 Galleons.', effect: { type: 'money', amount: -50 } },
  { id: 'gg-consult', text: 'Consultancy fee. Collect 25 Galleons.', effect: { type: 'money', amount: 25 } },
  { id: 'gg-repairs', text: 'You are assessed for street repairs. Pay 40 Galleons per house and 115 per hotel.', effect: { type: 'repairs', house: 40, hotel: 115 } },
  { id: 'gg-prize', text: 'Second prize in a duelling contest. Collect 10 Galleons.', effect: { type: 'money', amount: 10 } },
  { id: 'gg-life', text: 'Life insurance matures. Collect 100 Galleons.', effect: { type: 'money', amount: 100 } },
]
