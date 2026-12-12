# Mafia Night

A narrated Mafia party game. One device is the narrator: it talks, plays the music and night sounds, and keeps time. Every player uses their own phone for their secret role, night actions and votes, so nobody has to get up or pass anything around.

**Play:** https://mafia-night-lyart.vercel.app/ (also on GitHub Pages: https://myers909.github.io/mafia-night/)

**Install it as an app:** open the link, then on iPhone tap Share → Add to Home Screen; on Android tap the menu → Install app (or Add to Home screen).

## Starting a game

1. Open the link on the narrator device (a tablet, laptop or spare phone works best). Turn the volume up and set it in the middle of the circle.
2. Keep **Everyone on their own phone** selected. A QR code and a four-letter room code appear.
3. Each player scans the code (or opens the link and types the code), enters their name and keeps the page open.
4. Once at least six people have joined, tap **Begin the night**.

Everyone joins on their own phone. If the narrator device is someone's own phone, turn on **I am playing on this device too** and enter your name: your private screens (role, night picks, votes) appear on a cover that only opens when you are called. Keep that device in your hands or lap rather than in the middle. Player phones stay silent.

**Pass one phone around** is still there for when you only have one device.

## Editions

- **Clues and bluffs** (default): besides the Mafia, a random few of these roles are dealt each game, never all of them: the **Doctor**, the **Sheriff**, the **Bartender** (learns one name that is not Mafia every night), the **Gossip** (every other night, two names, one of them Mafia) and the **Mayor** (once a game, pardons someone the town voted out, which reveals them). The narrator calls every role at night whether it was dealt or not, and each Mafia member is told one or two **safe lies**: roles nobody in town has.
- **Classic**: Mafia, Doctor and Sheriff, plus the Jester if you like.

Every player picks a **look** (hat, accessory, colour) when they join. Each morning brings **the town Gazette**: a front page on the narrator screen, the TV and every phone. Roles are revealed by **flashlight**: drag a finger to light up your card in the dark. The TV shows **the living town**, one house per player whose window goes dark when they die, with a spotlight on the accused. Votes start with a synced heartbeat on every phone, banishments get a wanted poster, and the game ends with a case-closed file. Vinnie leans in, slams the desk, smirks and gasps along with the story.

In every mode the dead get **one ghost vote** to spend once, and the end screen makes a **story card**: one picture with the winner, who was who, the headlines and the awards, ready to share to the group chat.

## Play apart over days

For friends who can't get together. On the setup screen pick **Play apart over days**, set when night ends each morning and when voting closes each evening, and tap **Create the game**. Share the invite link; everyone joins on their own phone and plays whenever suits them.

- Each night the Mafia pick alone (they must all pick the same person), the Doctor protects, the Sheriff investigates, and everyone can mark a secret suspect.
- Each morning Vinnie posts the news (tap **Hear it from Vinnie** to have it read aloud). The town argues in the **Town square** chat.
- **Trials:** nobody can be voted out unless someone accuses them and someone else seconds it. Votes go only to people on trial, are public, and can be changed until the evening deadline.
- **Whispers:** send a private message to anyone. Everyone sees that you whispered; only the two of you (and the dead) can read it.
- **Claims board:** post the role you claim and what you learned. Claims stay up, so lies can be caught. A Mayor who pardons is shown as proven.
- **Drop-offs:** anyone who doesn't open the game for two full days or nights in a row leaves town on business, and the game goes on. A Doctor who never chose protects someone at random. If the host disappears, the keys pass to the most active player.
- The dead get a **Ghosts** tab: everyone's role, the night's picks as they happen, and a ghost-only chat.
- **Turn on alerts** to get a buzz for news and a reminder if you haven't acted. On iPhone, add the app to the home screen first.
- The game ends with the truth, the awards and the case file.

Behind it: Vercel functions in `api/` with an Upstash Redis database (connected from the Vercel dashboard), web push alerts with keys the server makes itself, and a GitHub Actions clock (`.github/workflows/clock.yml`) every 10 minutes. `dev/server.mjs` runs everything locally with an in-memory database.

## TV mode

On the narrator screen, under **Show it on a TV**, there's a second link ending in `?tv=CODE`. Open it on a smart TV's browser, or on a laptop or tablet plugged into the TV, and press **Press here to turn on the sound** (with the remote's OK button on a TV).

- The TV shows the big picture: the town scene changing from night to day to the red vote, giant titles, subtitles of everything the narrator says, the suspects list, the discussion clock, the vote count, and the final roles and awards. In the lobby it shows the join QR code so everyone can scan it from the couch.
- The TV never receives anyone's role or private screen, so it's safe even when the narrator device's owner is playing.
- With **Narrator voice and sounds on the TV** turned on, the voice, music and effects play through the TV speakers. If the TV drops, sound goes back to the narrator device automatically.

## How the phones work

- Roles are sent only to the phone they belong to. No phone ever receives anyone else's role.
- At night every phone goes dark. Only the phone of the role the narrator calls lights up with choices.
- Each night everyone secretly marks a suspect (optional), revealed in the case file at the end.
- Voting: everyone points on the count of three, then locks in their vote on their phone. Most votes leaves town; a tie gets one revote; a second tie means nobody leaves.
- **Ghosts see everything.** Once you die, your phone shows every role and a live feed of the night: each Mafia pick, the Doctor's save, the Sheriff's check, and every vote as it locks in.
- **Personal death stories.** When joining, each player answers one silly question (signature dish, secret talent, karaoke song…). The narrator works the answer into their death or banishment.
- **Every phone reacts together** at the big moments, never at night: the screen cracks with the victim's name, a 3-2-1 countdown and POINT! flash before the vote, a BANISHED stamp, decrees, and the final result. Android phones also buzz.
- **Awards at the end** on every phone: Best Liar, Sherlock, Most Paranoid, Most Wanted, Guardian Angel or Worst Doctor, Eagle Eye, Shortest Career and Worst Communication.
- If a phone locks or drops, reopening the link puts that player back where they were. If a phone stops working, the narrator screen has a fallback so that player can choose on the narrator device.

## Under the hood

A single `index.html`. Phones connect directly to the narrator device with [PeerJS](https://peerjs.com) (WebRTC), using PeerJS's free public server only to find each other. There are no accounts and no game server. Everyone on the same Wi-Fi is most reliable.

Libraries are vendored in `lib/`: PeerJS 1.5.4 and qrcode-generator 1.4.4 (both MIT).
