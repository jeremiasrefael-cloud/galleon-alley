# Galleon Alley

A live board game for two to six phones. One person hosts a table and sends a link. Everyone else opens it and plays on their own screen. The board, the dice, and the money stay in step.

Galleons are the currency. The deeds are wizarding places: Privet Drive, Diagon Alley, the Hogwarts houses, the Ministry, and the rest. Routes are the Hogwarts Express, the Knight Bus, the Floo Network, and the Portkey Dock. The works are Potionworks and Broomworks. Owl Post and Gringotts are the two card decks. Azkaban is the holding cell. The Room of Requirement pays out the pot in the middle of the board.

This is an unofficial game. It is not affiliated with Warner Bros. or the creators of the books. The pictures are original drawings.

## Play

1. Open the site on your phone.
2. Type your name, pick a token, and tap **Host a table**.
3. Tap **Add a computer** to play on your own. You can add more than one. Or tap **Send** or **Copy link** and give that link to a friend. Up to five others can sit down, six seats in all. A friend can also type the six-letter code.
4. When at least one other seat is filled, tap **Begin the match**. A computer buys, bids, builds, mortgages, and answers trades by itself, with a short pause between moves so you can follow.
5. Only the phone whose turn it is can roll, buy, or build. The other phones show the same board and wait.
6. Close the page whenever you like. Open the same link on the same phone and you are back in your seat, as long as the server is still running.

Tokens are a wand, an owl, a broomstick, a snitch, a sorting hat, and a cauldron. Each token can be used once at a table.

## What the match does

- 40 spaces, two dice, and a second roll when the dice match. Three matches in a row send you to Azkaban. You do not move and you do not collect anything for that roll.
- Each player starts with 1,480 Galleons.
- Passing Platform 9¾ pays 200 Galleons. Landing directly on Platform 9¾ pays 500 Galleons in all, not 200 and then 500. A card that says to advance there lands on it and pays 500.
- Double ones (1 and 1) pay 500 Galleons at once. The roll is still a double: you roll again, unless it is your third double in a row, which sends you to Azkaban. You keep the 500.
- An unclaimed deed can be bought for the printed price. If you refuse, it is auctioned.
- Rent is the printed rent. A full color set with no buildings and no mortgage charges double the bare rent. If the owner is in Azkaban, landing on any of their streets, routes, or works charges nothing, including when a card sends you there.
- Houses must stay even across a color set, never more than one step apart. The vault holds 32 houses and 12 hotels. A hotel is the fifth building and returns four houses to the vault. You cannot break a hotel unless the vault has four houses to give back.
- One route charges 25, two charge 50, three charge 100, and four charge 200. A mortgaged route pays nothing, but it still counts.
- One works charges 4 times the dice. Both charge 10 times the dice.
- Owl Post and Gringotts use the familiar 16-card decks, written in original wording: journeys, repairs, a fine, a gift, a pardon, and a trip to Azkaban. A card that sends you to the nearest works charges 10 times a fresh roll when that works is owned. A card that sends you to the nearest route charges double fare when that route is owned.
- The Ministry levy is 200 Galleons, or 10% of what you are worth, your choice. Worth is your cash, the printed price of every deed you hold (mortgaged or not), and the cost of your houses and hotels. A wand permit is 75. Both of those tax payments go into the pot in the middle of the board. Land on the Room of Requirement and you collect whatever is in the pot. The pot then returns to zero. Other payments still go to the vault or to another player.
- In Azkaban you pay 50, spend a pardon, or roll doubles. On the third miss you pay 50 and move that roll. A double that frees you does not earn another turn. You may still buy buildings and trade while you wait. Your deeds collect no rent until you leave.
- Mortgage a deed for half its printed price. Lift the mortgage for that sum plus 10%, rounded to the nearest Galleon. The only price this rounding changes is Hogwarts Castle: half is 175, the interest is 18, and lifting it costs 193. Sell every house on a color set before mortgaging one of its streets.
- Players can trade deeds, Galleons, and pardons. A street in a color set cannot be traded while any building stands on that set. A mortgaged deed can be traded. The new holder immediately pays the vault 10% interest.
- If you cannot pay, sell buildings or mortgage, then pay. If you still cannot, you are ruined. Buildings are sold to the vault for half price and that money goes with the estate. The player you owe receives your Galleons, deeds, and pardons. If you owe the vault, the deeds return to it, unmortgaged. The last player left wins.
- The host can start the same table again after a win.

## Choices that differ from a shouted table

- The auction goes in turn order, starting with the player who refused the deed. The high bidder is skipped until someone bids higher. If everyone passes and nobody has bid, the deed stays in the vault. A bid is binding and is not limited to the cash in your hand. If the winner cannot pay, they must raise the money or go bankrupt to the vault, and they do not receive the deed if they are ruined first.
- A trade is one offer. The other player accepts or declines, or you withdraw it. There is no chain of counter-offers. While an offer is open, nobody else can roll, build, or bid.
- While a debt is unpaid, a mortgaged deed cannot change hands.
- If one roll makes you owe several players and you are ruined, they are considered in turn order. The player you cannot pay in full receives the estate. Later players are unpaid.
- A pardon goes back to the bottom of its own deck when you use it.
- Going bankrupt sells every building at half price in one step. A hotel is sold as a hotel even if the vault has fewer than four houses. Choosing to sell a hotel on your own turn still needs four houses in the vault.
- You may resign. If you owe someone, they receive the estate. Otherwise the deeds return to the vault. You cannot resign during an auction, during an open trade, or while someone else is settling a debt.
- Only the player to move may build, mortgage, or offer a trade. During a debt, the player who owes may raise money but may not build or lift a mortgage. During an auction, anyone may mortgage, sell buildings, or offer a trade, and nobody may build.
- The middle pot collects only the Ministry levy and the wand permit. There is no third die.

## Run it on a computer

You need Node.js 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:8787 . `npm test` checks the rules. `npm run test:e2e` plays a short match in two phone-sized browsers. The second command downloads Playwright's Chromium the first time.

Tables are saved under `data/rooms/` and forgotten after seven days of quiet. That folder stays on the machine. A new deploy with an empty disk starts with no tables.

## Put it on a public address

The game is one Node process. Browsers talk to it with ordinary web requests and a WebSocket, so a host has to keep that process running. A static file host is not enough.

### Render (a free account)

1. Create a free account at [render.com](https://render.com).
2. Put this project in a Git repository Render can see. GitHub is the usual choice.
3. In the Render dashboard choose **New**, then **Blueprint**, and select that repository. The `render.yaml` file in this project tells Render the build and the start command.
4. If you would rather set it by hand: **New Web Service**, runtime Node, build command `npm ci --omit=dev`, start command `npm start`, health check path `/health`.
5. Open the `onrender.com` address Render gives you. Host a table and send the link.

On the free plan the site sleeps when nobody is using it. The first visit after a sleep can take about half a minute. The page keeps asking until the host answers, then sits you back down. Sleeping or redeploying drops tables that were only in memory, and the phone says so instead of spinning. While the site is awake, a refresh keeps your seat.

### Fly.io (an account, and they ask for a card)

1. Create an account at [fly.io](https://fly.io) and install their `flyctl` tool.
2. Run `fly auth login`.
3. In this folder, change the `app` name in `fly.toml` if `galleon-alley` is already taken.
4. Run `fly deploy`.
5. Open the `fly.dev` address Fly prints.

`fly.toml` keeps one small machine awake so a phone does not have to wait for a cold start. If that is more than the free allowance, Fly will say so before it charges.

### Docker

```bash
docker build -t galleon-alley .
docker run --rm -p 8787:8787 galleon-alley
```

The image listens on port 8787.
